#!/usr/bin/env python3
"""Backup de la base de datos de PRODUCCIÓN de seSALE (solo lectura).

Genera, en una carpeta nueva con fecha y hora (fuera del repo por defecto):
  sesale_prd_<ts>.dump  pg_dump formato custom del schema `public`
                        (restaurable con pg_restore)
  events_<ts>.csv       tabla `events` completa, para abrir en una planilla
  baseline_<ts>.txt     conteos de referencia para comparar después del deploy

Necesita pg_dump/psql 17 instalados o Docker (usa la imagen postgres:17-alpine).
La password nunca va en la línea de comandos: viaja por la variable PGPASSWORD
del proceso hijo.

Uso (desde apps/api):
    uv run python scripts/backup_prd/backup_db.py
    uv run python scripts/backup_prd/backup_db.py --env-file .env.prd --out ~/sesale_backups

Variables leídas del .env.prd:
    PG_DUMP_URL   (opcional) cadena de conexión a usar para el dump
    DATABASE_URL  si no hay PG_DUMP_URL. Si apunta al pooler de Supabase en
                  modo Transaction (puerto 6543) se cambia solo al 5432
                  (modo Session), que es el que soporta pg_dump.
"""
from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _common import (  # noqa: E402
    PRD_PROJECT_REF,
    confirm_production,
    human_size,
    load_env_file,
    make_private_dir,
    make_private_tree,
    timestamp,
)

PG_MAJOR = 17
DOCKER_IMAGE = f"postgres:{PG_MAJOR}-alpine"

BASELINE_QUERIES: dict[str, str] = {
    "Eventos por plan y status (sin borrados)":
        "SELECT plan, status, count(*) FROM events WHERE deleted_at IS NULL "
        "GROUP BY 1, 2 ORDER BY 1, 2;",
    "Eventos totales (incluye borrados lógicos)":
        "SELECT count(*) AS total, count(deleted_at) AS borrados FROM events;",
    "Eventos con flyer, por plan":
        "SELECT plan, count(*) FROM events WHERE deleted_at IS NULL "
        "AND flyer_url IS NOT NULL GROUP BY 1 ORDER BY 1;",
    "Suscripciones de eventos por status":
        "SELECT status, count(*) FROM subscriptions WHERE event_id IS NOT NULL "
        "GROUP BY 1 ORDER BY 1;",
    "Pagos en curso":
        "SELECT status, count(*) FROM subscriptions WHERE event_id IS NOT NULL "
        "AND status IN ('pending_payment', 'pending_approval') GROUP BY 1;",
    "Filas por tabla principal":
        "SELECT 'events' AS tabla, count(*) FROM events UNION ALL "
        "SELECT 'users', count(*) FROM users UNION ALL "
        "SELECT 'locations', count(*) FROM locations UNION ALL "
        "SELECT 'subscriptions', count(*) FROM subscriptions UNION ALL "
        "SELECT 'ad_items', count(*) FROM ad_items UNION ALL "
        "SELECT 'cities', count(*) FROM cities;",
    "Extensiones instaladas":
        "SELECT e.extname, n.nspname AS schema, e.extversion FROM pg_extension e "
        "JOIN pg_namespace n ON n.oid = e.extnamespace ORDER BY 1;",
    "Versión de migración (alembic)":
        "SELECT version_num FROM alembic_version;",
}


# ---------------------------------------------------------------- conexión

def parse_database_url(url: str) -> dict[str, str]:
    parts = urlsplit(url)
    scheme = parts.scheme.split("+", 1)[0]  # postgresql+psycopg -> postgresql
    if scheme not in ("postgresql", "postgres"):
        sys.exit(f"ERROR: la URL no es de Postgres (esquema '{parts.scheme}')")
    if not (parts.hostname and parts.username and parts.password):
        sys.exit("ERROR: a la URL le falta host, usuario o password")
    port = parts.port or 5432
    note = ""
    if port == 6543 and parts.hostname.endswith("pooler.supabase.com"):
        port = 5432
        note = " (6543 → 5432: pooler en modo Session, el que soporta pg_dump)"
    return {
        "host": parts.hostname,
        "port": str(port),
        "user": unquote(parts.username),
        "password": unquote(parts.password),
        "dbname": parts.path.lstrip("/") or "postgres",
        "note": note,
    }


def conninfo(c: dict[str, str]) -> str:
    """Cadena libpq SIN password."""
    sslmode = "disable" if c["host"] in ("localhost", "127.0.0.1") else "require"
    return (f"host={c['host']} port={c['port']} dbname={c['dbname']} "
            f"user={c['user']} sslmode={sslmode} connect_timeout=15")


# ---------------------------------------------------------------- ejecución

def local_pg_major() -> int | None:
    exe = shutil.which("pg_dump")
    if not exe:
        return None
    out = subprocess.run([exe, "--version"], capture_output=True, text=True).stdout
    m = re.search(r"(\d+)(?:\.\d+)?", out)
    return int(m.group(1)) if m else None


class Runner:
    """Corre pg_dump/psql/pg_restore local o dentro de Docker."""

    def __init__(self, out_dir: Path, password: str, force_docker: bool):
        self.out_dir = out_dir
        self.env = {**os.environ, "PGPASSWORD": password, "PGAPPNAME": "sesale-backup"}
        major = None if force_docker else local_pg_major()
        self.use_docker = major is None or major < PG_MAJOR
        if self.use_docker:
            if not shutil.which("docker"):
                sys.exit(f"ERROR: hace falta pg_dump {PG_MAJOR}+ o Docker. "
                         f"pg_dump local: {major or 'no instalado'}.")
            print(f"Usando Docker ({DOCKER_IMAGE}); pg_dump local: {major or 'no instalado'}.")
        else:
            print(f"Usando pg_dump local (versión {major}).")

    def path(self, name: str) -> str:
        return f"/backup/{name}" if self.use_docker else str(self.out_dir / name)

    def run(self, tool: str, args: list[str], capture: bool = False) -> str:
        if self.use_docker:
            cmd = ["docker", "run", "--rm", "-e", "PGPASSWORD", "-e", "PGAPPNAME",
                   "-e", "HOME=/tmp", "-v", f"{self.out_dir}:/backup"]
            if hasattr(os, "getuid"):  # que los archivos queden a nombre tuyo
                cmd += ["--user", f"{os.getuid()}:{os.getgid()}"]
            cmd += [DOCKER_IMAGE, tool, *args]
        else:
            cmd = [tool, *args]
        result = subprocess.run(cmd, env=self.env, text=True,
                                capture_output=capture)
        if result.returncode != 0:
            if capture and result.stderr:
                print(result.stderr.strip(), file=sys.stderr)
            sys.exit(f"ERROR: falló {tool} (código {result.returncode}).")
        return result.stdout if capture else ""


# ---------------------------------------------------------------- main

def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--env-file", default=".env.prd", type=Path)
    ap.add_argument("--out", default="~/sesale_backups", type=Path,
                    help="carpeta base de salida (default: ~/sesale_backups)")
    ap.add_argument("--docker", action="store_true",
                    help="forzar Docker aunque haya pg_dump local")
    ap.add_argument("--yes", action="store_true",
                    help="no pedir confirmación (uso no interactivo)")
    args = ap.parse_args()

    env = load_env_file(args.env_file)
    url = env.get("PG_DUMP_URL") or env.get("DATABASE_URL")
    if not url:
        sys.exit("ERROR: falta PG_DUMP_URL o DATABASE_URL en el archivo de entorno")
    conn = parse_database_url(url)
    cinfo = conninfo(conn)

    confirm_production(
        f"{conn['user']}@{conn['host']}:{conn['port']}/{conn['dbname']}{conn['note']}",
        looks_like_prd=PRD_PROJECT_REF in conn["user"] + conn["host"],
        assume_yes=args.yes,
    )

    ts = timestamp()
    out_dir = make_private_dir(args.out / f"db_{ts}")
    runner = Runner(out_dir, conn["password"], args.docker)

    # 1) Conexión y versión del servidor
    print("\n[1/5] Probando conexión…")
    version = runner.run("psql", [cinfo, "-X", "-A", "-t", "-c", "SHOW server_version;"],
                         capture=True).strip()
    print(f"      Servidor Postgres {version}")
    server_major = int(version.split(".")[0])
    if server_major > PG_MAJOR:
        sys.exit(f"ERROR: el servidor es {server_major} y el cliente {PG_MAJOR}. "
                 f"Actualizá PG_MAJOR en este script.")

    # Extensiones instaladas en el schema public (por ejemplo pg_trgm, que usan
    # los índices de búsqueda). Con --schema=public pg_dump NO las incluye solo:
    # sin ellas, el restore falla al crear esos índices.
    exts = runner.run("psql", [cinfo, "-X", "-A", "-t", "-c",
                               "SELECT e.extname FROM pg_extension e "
                               "JOIN pg_namespace n ON n.oid = e.extnamespace "
                               "WHERE n.nspname = 'public' ORDER BY 1;"],
                      capture=True).split()
    print(f"      Extensiones en public: {', '.join(exts) or '(ninguna)'}")

    # 2) Dump
    dump_name = f"sesale_prd_{ts}.dump"
    print(f"[2/5] pg_dump del schema public → {dump_name}")
    runner.run("pg_dump", [cinfo, "--format=custom", "--schema=public",
                           *[f"--extension={e}" for e in exts],
                           "--no-owner", "--no-privileges",
                           f"--file={runner.path(dump_name)}"])

    # 3) Verificación del archivo
    print("[3/5] Verificando el dump con pg_restore --list…")
    listing = runner.run("pg_restore", ["--list", runner.path(dump_name)], capture=True)
    tables = sorted(set(re.findall(r" TABLE DATA public (\S+)", listing)))
    print(f"      {len(tables)} tablas con datos: {', '.join(tables)}")
    if "events" not in tables:
        sys.exit("ERROR: el dump no contiene la tabla events.")

    # 4) CSV de eventos
    csv_name = f"events_{ts}.csv"
    print(f"[4/5] Exportando events → {csv_name}")
    runner.run("psql", [cinfo, "-X", "-v", "ON_ERROR_STOP=1", "-c",
                        f"\\copy (SELECT * FROM events ORDER BY created_at) "
                        f"TO '{runner.path(csv_name)}' WITH (FORMAT csv, HEADER)"])

    # 5) Conteos de referencia
    baseline_name = f"baseline_{ts}.txt"
    print(f"[5/5] Conteos de referencia → {baseline_name}")
    sections = [f"Baseline de producción — {ts}\nServidor: Postgres {version}\n"]
    for title, sql in BASELINE_QUERIES.items():
        out = runner.run("psql", [cinfo, "-X", "-v", "ON_ERROR_STOP=1",
                                  "-P", "footer=on", "-c", sql], capture=True)
        sections.append(f"## {title}\n{out.rstrip()}\n")
    (out_dir / baseline_name).write_text("\n".join(sections), encoding="utf-8")

    make_private_tree(out_dir)

    print(f"\nListo. Archivos en {out_dir}:")
    for f in sorted(out_dir.iterdir()):
        print(f"  {f.name:40} {human_size(f.stat().st_size)}")
    print("\nPróximo paso recomendado: probar el restore en un contenedor descartable "
          "(ver instrucciones en el chat) y guardar esta carpeta en un lugar cifrado.")


if __name__ == "__main__":
    main()