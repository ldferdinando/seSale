"""Utilidades compartidas por los scripts de backup de producción.

Sin dependencias externas: el .env se parsea a mano para no depender de
python-dotenv y para no cargar nunca las variables en el entorno global.
"""
from __future__ import annotations

import datetime as _dt
import os
import stat
import sys
from pathlib import Path

PRD_PROJECT_REF = "typhuguzhvfupdlimwgs"  # proyecto Supabase de producción


def load_env_file(path: Path) -> dict[str, str]:
    """Lee un archivo KEY=VALUE (soporta comentarios, `export` y comillas)."""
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
        elif " #" in value:  # comentario al final de la línea, sin comillas
            value = value.split(" #", 1)[0].rstrip()
        values[key] = value
    return values


def require(env: dict[str, str], *names: str) -> str:
    """Devuelve el primer nombre de variable presente y no vacío."""
    for name in names:
        if env.get(name):
            return env[name]
    sys.exit(f"ERROR: falta {' o '.join(names)} en el archivo de entorno")


def timestamp() -> str:
    return _dt.datetime.now().strftime("%Y-%m-%d_%H%M")


def make_private_dir(path: Path) -> Path:
    path = path.expanduser().resolve()
    path.mkdir(parents=True, exist_ok=True)
    if os.name != "nt":
        path.chmod(stat.S_IRWXU)  # 700: el backup tiene datos personales
    return path


def make_private_tree(root: Path) -> None:
    """Deja carpetas en 700 y archivos en 600 (no-op en Windows)."""
    if os.name == "nt":
        return
    for p in [root, *root.rglob("*")]:
        p.chmod(stat.S_IRWXU if p.is_dir() else stat.S_IRUSR | stat.S_IWUSR)


def confirm_production(target_desc: str, looks_like_prd: bool, assume_yes: bool) -> None:
    print(f"\nDestino: {target_desc}")
    if not looks_like_prd:
        print(f"ATENCIÓN: no parece el proyecto de producción ({PRD_PROJECT_REF}).")
    if assume_yes:
        return
    answer = input("Escribí PRD para continuar: ").strip()
    if answer != "PRD":
        sys.exit("Cancelado.")


def human_size(n: int) -> str:
    size = float(n)
    for unit in ("B", "KB", "MB", "GB"):
        if size < 1024:
            return f"{size:.1f} {unit}"
        size /= 1024
    return f"{size:.1f} TB"
