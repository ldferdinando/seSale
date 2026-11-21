"""a_revisar.md — Seguridad: alembic/env.py imprimía la connection string
completa (con password) en cada `alembic upgrade`, incluidos los logs de
deploy de Railway. Este test (estático, lee el archivo como texto) falla
si vuelve a aparecer una línea que loguee `database_url` sin pasar por
`sqlalchemy.engine.make_url(...).render_as_string(hide_password=True)`.
"""
from pathlib import Path

_ENV_PY = Path(__file__).resolve().parents[2] / "alembic" / "env.py"
_LOG_MARKERS = ("print(", "logger.", "logging.")
_REDACTION_MARKERS = ("render_as_string", "hide_password")


def test_env_py_never_logs_raw_database_url() -> None:
    lines = _ENV_PY.read_text(encoding="utf-8").splitlines()
    offending = [
        line
        for line in lines
        if "database_url" in line
        and any(marker in line for marker in _LOG_MARKERS)
        and not any(marker in line for marker in _REDACTION_MARKERS)
    ]
    assert not offending, (
        "alembic/env.py loguea settings.database_url sin redactar la password "
        f"(líneas: {offending}). Usar "
        "sqlalchemy.engine.make_url(url).render_as_string(hide_password=True)."
    )
