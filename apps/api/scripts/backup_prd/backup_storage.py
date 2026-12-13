#!/usr/bin/env python3
"""Descarga todos los archivos de Supabase Storage de PRODUCCIÓN (solo lectura).

Baja los buckets `flyers`, `banners` y `covers` respetando la estructura de
carpetas, y deja un manifest.csv con cada archivo (tamaño y fecha). Si se corta,
se puede volver a correr con --resume sobre la misma carpeta: saltea los
archivos que ya bajó con el mismo tamaño.

Con --events-csv (el CSV que genera backup_db.py) además informa las carpetas
de `flyers` cuyo event_id no existe en la tabla events de producción: archivos
huérfanos, por ejemplo los que subió staging mientras apuntaba al bucket de
producción.

Uso (desde apps/api, donde está instalado supabase-py):
    uv run python scripts/backup_prd/backup_storage.py
    uv run python scripts/backup_prd/backup_storage.py \\
        --events-csv ~/sesale_backups/db_<ts>/events_<ts>.csv

Variables leídas del .env.prd: SUPABASE_URL y SUPABASE_SERVICE_KEY.
"""
from __future__ import annotations

import argparse
import csv
import sys
from collections.abc import Iterator
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _common import (  # noqa: E402
    PRD_PROJECT_REF,
    confirm_production,
    human_size,
    load_env_file,
    make_private_dir,
    make_private_tree,
    require,
    timestamp,
)

DEFAULT_BUCKETS = ["flyers", "banners", "covers"]
PAGE = 1000
PLACEHOLDER = ".emptyFolderPlaceholder"


def walk(bucket_api, prefix: str = "") -> Iterator[tuple[str, dict]]:
    """Recorre el bucket recursivamente, paginando de a PAGE elementos."""
    offset = 0
    while True:
        items = bucket_api.list(prefix, {"limit": PAGE, "offset": offset,
                                         "sortBy": {"column": "name", "order": "asc"}})
        for item in items:
            name = item["name"]
            path = f"{prefix}/{name}" if prefix else name
            if item.get("id") is None:  # carpeta
                yield from walk(bucket_api, path)
            elif name != PLACEHOLDER:
                yield path, item
        if len(items) < PAGE:
            return
        offset += PAGE


def load_event_ids(csv_path: Path) -> set[str]:
    with csv_path.expanduser().open(newline="", encoding="utf-8") as fh:
        return {row["id"] for row in csv.DictReader(fh)}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--env-file", default=".env.prd", type=Path)
    ap.add_argument("--out", default="~/sesale_backups", type=Path,
                    help="carpeta base de salida (default: ~/sesale_backups)")
    ap.add_argument("--buckets", nargs="+", default=DEFAULT_BUCKETS)
    ap.add_argument("--resume", type=Path,
                    help="carpeta storage_<ts> de una corrida anterior para continuarla")
    ap.add_argument("--events-csv", type=Path,
                    help="events_<ts>.csv de backup_db.py, para detectar flyers huérfanos")
    ap.add_argument("--yes", action="store_true", help="no pedir confirmación")
    args = ap.parse_args()

    env = load_env_file(args.env_file)
    url = require(env, "SUPABASE_URL")
    key = require(env, "SUPABASE_SERVICE_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_KEY")

    confirm_production(f"Storage {url} — buckets: {', '.join(args.buckets)}",
                       looks_like_prd=PRD_PROJECT_REF in url, assume_yes=args.yes)

    try:
        from supabase import create_client
    except ImportError:
        sys.exit("ERROR: falta supabase-py. Corré el script con `uv run` desde apps/api.")
    client = create_client(url, key)

    ts = timestamp()
    out_dir = make_private_dir(args.resume or args.out / f"storage_{ts}")
    manifest_rows: list[list[str]] = []
    failures: list[str] = []
    total_bytes = 0

    for bucket in args.buckets:
        api = client.storage.from_(bucket)
        downloaded = skipped = 0
        print(f"\n== {bucket}")
        try:
            files = list(walk(api))
        except Exception as exc:  # bucket inexistente, permisos, red
            failures.append(f"{bucket}: no se pudo listar ({exc})")
            print(f"   ERROR listando: {exc}")
            continue
        for path, item in files:
            meta = item.get("metadata") or {}
            size = int(meta.get("size") or 0)
            dest = out_dir / bucket / path
            manifest_rows.append([bucket, path, str(size), item.get("updated_at") or ""])
            if dest.exists() and size and dest.stat().st_size == size:
                skipped += 1
                continue
            try:
                data = api.download(path)
            except Exception as exc:
                failures.append(f"{bucket}/{path}: {exc}")
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
            total_bytes += len(data)
            downloaded += 1
            if downloaded % 25 == 0:
                print(f"   … {downloaded} descargados")
        print(f"   {len(files)} archivos: {downloaded} descargados, {skipped} ya estaban")

    with (out_dir / "manifest.csv").open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["bucket", "path", "size", "updated_at"])
        writer.writerows(manifest_rows)

    if args.events_csv and "flyers" in args.buckets:
        event_ids = load_event_ids(args.events_csv)
        folders = {row[1].split("/", 1)[0] for row in manifest_rows
                   if row[0] == "flyers" and "/" in row[1]}
        orphans = sorted(folders - event_ids)
        report = out_dir / "flyers_huerfanos.txt"
        report.write_text(
            "Carpetas de flyers cuyo event_id NO existe en events de producción\n"
            "(revisar antes de borrar nada a mano):\n\n"
            + ("\n".join(orphans) if orphans else "(ninguna)") + "\n",
            encoding="utf-8")
        print(f"\nFlyers huérfanos: {len(orphans)} carpeta(s) → {report.name}")

    make_private_tree(out_dir)

    print(f"\nListo: {len(manifest_rows)} archivos en manifest, "
          f"{human_size(total_bytes)} descargados en esta corrida → {out_dir}")
    if failures:
        print(f"\n{len(failures)} error(es):")
        for f in failures:
            print(f"  - {f}")
        print("Volvé a correr con --resume para reintentar solo lo que falta.")
        sys.exit(1)


if __name__ == "__main__":
    main()
