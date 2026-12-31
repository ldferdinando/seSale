#!/usr/bin/env python3
"""Limpieza de eventos vencidos: borra físicamente los eventos cuya fecha de
fin pasó hace más de `--days` días (default 3), junto con sus archivos en el
storage de flyers (carpeta `{event_id}/` completa).

Ver a_revisar.md, sección "Limpieza de eventos vencidos", para el detalle de
las decisiones (borrado físico, protección de suscripciones
`pending_approval`, etc.) y el procedimiento completo para correrlo contra
producción.

SEGURIDAD — por qué este script NO usa `app.core.deps`/`app.main` ni importa
nada de `app.*` antes de leer `--env-file`:

`app.core.config.Settings` tiene `env_file=".env"` hardcodeado. Cualquier
módulo de la app que importe `app.core.config` (directa o indirectamente,
como `app.core.storage` o `app.core.deps`) dispara `Settings()` una sola vez,
en el momento del import — y esa carga lee el `.env` real de `apps/api/`
(el de desarrollo, con credenciales reales) si existe, sin importar qué
`--env-file` haya pasado este script en la línea de comandos.

pydantic-settings resuelve esto con esta prioridad (de mayor a menor):
variables de entorno del proceso > `.env` (dotenv) > valores por defecto.
Por eso, ANTES de importar cualquier cosa de `app.*`, este script vuelca
TODO el contenido de `--env-file` a `os.environ` (pisando lo que hubiera) —
así, cuando se importe `app.core.config` más adelante, sus valores ganan
sobre los del `.env` real, sin tocar ese archivo ni el proceso padre.

Además, en `--storage local` el script fuerza `SUPABASE_URL`/
`SUPABASE_SERVICE_KEY` a "" en el entorno sin importar qué traiga el
`--env-file`: en modo local nunca hace falta ni se permite hablar con
Supabase real, y así una copia de `.env.restore` mal armada (con esas
variables completas) no alcanza para que el script toque un bucket real.

Por este mismo motivo, todos los imports de `app.*` están DENTRO de
`main()` (después de estos pasos), nunca a nivel de módulo.

Uso (desde apps/api):
    uv run python scripts/cleanup_expired_events.py \\
        --env-file .env.restore --storage local \\
        --local-root ~/sesale_backups/storage_test/flyers

    uv run python scripts/cleanup_expired_events.py \\
        --env-file .env.restore --storage local \\
        --local-root ~/sesale_backups/storage_test/flyers --execute
"""
from __future__ import annotations

import argparse
import csv
import os
import sys
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID

DEFAULT_DAYS = 3
DEFAULT_BATCH_SIZE = 50
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def _load_env_file(path: Path) -> dict[str, str]:
    """Lee un archivo KEY=VALUE a mano (soporta comentarios, `export` y
    comillas) — no depende de python-dotenv ni toca el entorno por sí sola."""
    if not path.is_file():
        sys.exit(f"ERROR: no existe el archivo de entorno {path}")
    values: dict[str, str] = {}
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[len("export "):].lstrip()
        key, _, value = line.partition("=")
        key, value = key.strip(), value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        values[key] = value
    return values


def _apply_env_overrides(env_values: dict[str, str], storage_mode: str) -> None:
    """Vuelca `env_values` a `os.environ` (pisando lo existente) y, en modo
    local, fuerza las variables de Supabase a vacío sin importar qué traiga
    el archivo. Ver el docstring del módulo para el porqué."""
    for key, value in env_values.items():
        os.environ[key] = value
    if storage_mode == "local":
        os.environ["SUPABASE_URL"] = ""
        os.environ["SUPABASE_SERVICE_KEY"] = ""


def _normalize_database_url(url: str) -> str:
    if url.startswith("postgresql://"):
        return url.replace("postgresql://", "postgresql+psycopg://", 1)
    return url


def _is_local_host(url: str) -> bool:
    parsed = urlsplit(url)
    if parsed.scheme.startswith("sqlite"):
        # sqlite no tiene host — es siempre "local" por definición (un
        # archivo); solo las URL de Postgres entran en el chequeo real de
        # producción-vs-prueba.
        return True
    return (parsed.hostname or "") in _LOCAL_HOSTS


def _check_consistency(database_url: str, storage_mode: str) -> None:
    """Aborta si la combinación base/storage es inconsistente: una base que
    no parece local/de prueba con storage local, o una base local con
    storage Supabase (que solo tiene sentido en producción)."""
    local_db = _is_local_host(database_url)
    if storage_mode == "local" and not local_db:
        sys.exit(
            "ERROR: --storage local pero DATABASE_URL no es localhost "
            f"({database_url!r}). No se puede usar storage de prueba contra "
            "una base que no es local — parece producción."
        )
    if storage_mode == "supabase" and local_db:
        sys.exit(
            "ERROR: --storage supabase pero DATABASE_URL es localhost "
            f"({database_url!r}). No tiene sentido apuntar a Supabase real "
            "desde una base local/de prueba."
        )


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--env-file", required=True, type=Path)
    parser.add_argument("--storage", required=True, choices=["local", "supabase"])
    parser.add_argument("--local-root", type=Path, default=None)
    parser.add_argument("--days", type=int, default=DEFAULT_DAYS)
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE)
    parser.add_argument("--log-dir", type=Path, default=Path.home() / "sesale_cleanup_logs")
    parser.add_argument("--execute", action="store_true", help="Sin esto, solo dry-run.")
    parser.add_argument("--yes", action="store_true", help="No pedir confirmación escrita.")
    args = parser.parse_args(argv)
    if args.storage == "local" and args.local_root is None:
        parser.error("--storage local requiere --local-root")
    return args


@dataclass
class EventFinding:
    id: UUID
    title: str
    date_end: date
    deleted_at: datetime | None
    protected_reason: str | None = None
    subscriptions: list[tuple[UUID, str]] = field(default_factory=list)
    report_count: int = 0
    files: list[str] = field(default_factory=list)
    error: str | None = None


def _write_csv(findings: list[EventFinding], log_dir: Path, mode: str) -> Path:
    log_dir.mkdir(parents=True, exist_ok=True)
    out_path = log_dir / f"cleanup_expired_events_{mode}_{datetime.now():%Y%m%d_%H%M%S}.csv"
    with out_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(
            ["event_id", "title", "date_end", "deleted_at", "protected_reason",
             "subscriptions", "report_count", "files_deleted", "error"]
        )
        for f in findings:
            writer.writerow([
                str(f.id), f.title, f.date_end.isoformat(),
                f.deleted_at.isoformat() if f.deleted_at else "",
                f.protected_reason or "",
                ";".join(f"{sid}:{status}" for sid, status in f.subscriptions),
                f.report_count, len(f.files), f.error or "",
            ])
    return out_path


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    env_values = _load_env_file(args.env_file)
    _apply_env_overrides(env_values, args.storage)

    database_url = _normalize_database_url(
        env_values.get("DATABASE_URL") or os.environ.get("DATABASE_URL", "")
    )
    if not database_url:
        sys.exit(f"ERROR: {args.env_file} no define DATABASE_URL")
    _check_consistency(database_url, args.storage)

    # Imports diferidos a propósito — ver docstring del módulo.
    from sqlalchemy import create_engine, delete as sa_delete
    from sqlmodel import Session, select

    from app.core.storage import delete_event_folder, list_event_folder_files
    from app.core.timezone import argentina_today, event_end_datetime
    from app.models import Event, Report, Subscription, SubscriptionStatus

    if args.storage == "local" and (os.environ.get("SUPABASE_URL") or os.environ.get("SUPABASE_SERVICE_KEY")):
        sys.exit(
            "ERROR interno: --storage local pero SUPABASE_URL/SUPABASE_SERVICE_KEY "
            "no están vacías en el entorno del proceso. Abortando antes de tocar nada."
        )

    cutoff = argentina_today() - timedelta(days=args.days)

    engine = create_engine(database_url)

    print(f"Base de datos: {urlsplit(database_url).hostname}:{urlsplit(database_url).port}"
          f"{urlsplit(database_url).path}")
    print(f"Storage: {args.storage}" + (f" (local_root={args.local_root})" if args.storage == "local" else ""))
    print(f"Corte: eventos con fin < {cutoff.isoformat()} (hoy ART - {args.days}d)")
    print(f"Modo: {'EXECUTE (borra de verdad)' if args.execute else 'DRY-RUN (no borra nada)'}")

    with Session(engine) as session:
        events = session.exec(select(Event)).all()
        expired = [e for e in events if event_end_datetime(e.date, e.time, e.date_end, e.time_end).date() < cutoff]

        findings: list[EventFinding] = []
        for event in expired:
            subs = session.exec(
                select(Subscription).where(Subscription.event_id == event.id)
            ).all()
            finding = EventFinding(
                id=event.id, title=event.title, date_end=event.date_end or event.date,
                deleted_at=event.deleted_at,
                subscriptions=[(s.id, s.status.value) for s in subs],
            )
            if any(s.status == SubscriptionStatus.pending_approval for s in subs):
                finding.protected_reason = "suscripción pending_approval"
                findings.append(finding)
                continue
            finding.report_count = len(
                session.exec(select(Report).where(Report.event_id == event.id)).all()
            )
            local_root = args.local_root if args.storage == "local" else None
            finding.files = list_event_folder_files(event.id, local_root=local_root)
            findings.append(finding)

        protected = [f for f in findings if f.protected_reason]
        eligible = [f for f in findings if not f.protected_reason]

        print(f"\nTotal vencidos: {len(findings)}")
        print(f"  Protegidos (no se tocan): {len(protected)}")
        print(f"  Elegibles para borrar: {len(eligible)}")
        print(f"  Archivos que se borrarían: {sum(len(f.files) for f in eligible)}")

        csv_path = _write_csv(findings, args.log_dir, "dry-run" if not args.execute else "execute")
        print(f"\nRegistro CSV: {csv_path}")

        if not args.execute:
            return 0

        if not args.yes:
            answer = input("\nEscribí BORRAR para confirmar el borrado físico: ").strip()
            if answer != "BORRAR":
                sys.exit("Cancelado.")

        deleted_events = 0
        deleted_files = 0
        errors: list[str] = []

        for batch_start in range(0, len(eligible), args.batch_size):
            batch = eligible[batch_start:batch_start + args.batch_size]
            for finding in batch:
                event = session.get(Event, finding.id)
                if event is None:
                    continue
                try:
                    session.exec(sa_delete(Report).where(Report.event_id == event.id))
                    session.exec(sa_delete(Subscription).where(Subscription.event_id == event.id))
                    session.delete(event)
                    session.commit()
                except Exception as exc:  # noqa: BLE001 — se loguea y se sigue con el resto
                    session.rollback()
                    finding.error = f"DB: {exc}"
                    errors.append(f"{finding.id}: {finding.error}")
                    continue

                deleted_events += 1
                local_root = args.local_root if args.storage == "local" else None
                try:
                    removed = delete_event_folder(event.id, local_root=local_root)
                    deleted_files += len(removed)
                except Exception as exc:  # noqa: BLE001 — el commit de DB ya pasó, no se revierte
                    finding.error = f"storage: {exc}"
                    errors.append(f"{finding.id}: {finding.error}")

        print(f"\nEventos borrados: {deleted_events}")
        print(f"Archivos borrados: {deleted_files}")
        print(f"Errores: {len(errors)}")
        for err in errors:
            print(f"  - {err}")

        _write_csv(findings, args.log_dir, "execute-result")

    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
