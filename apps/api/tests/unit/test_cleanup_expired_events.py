"""Tests de scripts/cleanup_expired_events.py.

El módulo se importa por path (no es un paquete `app.*`, vive en
`scripts/`) — ver `_import_script()`. Los imports de `app.*` dentro del
script están todos dentro de `main()` a propósito (ver su docstring), así
que importar el módulo acá no toca `Settings()`.
"""
from __future__ import annotations

import importlib.util
import sys
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from uuid import uuid4

import pytest
from sqlmodel import Session, SQLModel, create_engine, select

from app.models import (
    Event,
    EventCategory,
    EventMoment,
    EventStatus,
    Report,
    Subscription,
    SubscriptionStatus,
    TicketType,
)

_SCRIPT_PATH = Path(__file__).resolve().parents[2] / "scripts" / "cleanup_expired_events.py"


def _import_script():
    spec = importlib.util.spec_from_file_location("cleanup_expired_events", _SCRIPT_PATH)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


cleanup = _import_script()


# ---------------------------------------------------------------------------
# Helpers puros (parseo de env, normalización de URL, guarda de consistencia)
# ---------------------------------------------------------------------------

def test_load_env_file_parses_comments_export_and_quotes(tmp_path: Path) -> None:
    env_file = tmp_path / ".env.test"
    env_file.write_text(
        "# comentario\n"
        "\n"
        "DATABASE_URL=postgresql://u:p@localhost:5433/sesale\n"
        "export SUPABASE_URL=\n"
        "SUPABASE_SERVICE_KEY=\"\"\n"
        "SOME_KEY='quoted value'\n"
    )
    values = cleanup._load_env_file(env_file)
    assert values["DATABASE_URL"] == "postgresql://u:p@localhost:5433/sesale"
    assert values["SUPABASE_URL"] == ""
    assert values["SUPABASE_SERVICE_KEY"] == ""
    assert values["SOME_KEY"] == "quoted value"


def test_load_env_file_missing_file_exits(tmp_path: Path) -> None:
    with pytest.raises(SystemExit):
        cleanup._load_env_file(tmp_path / "nope.env")


def test_apply_env_overrides_forces_blank_supabase_in_local_mode(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SUPABASE_URL", "https://leftover-from-shell.supabase.co")
    monkeypatch.setenv("SUPABASE_SERVICE_KEY", "leftover-key")
    cleanup._apply_env_overrides(
        {"SUPABASE_URL": "https://from-file.supabase.co", "SUPABASE_SERVICE_KEY": "from-file-key"},
        storage_mode="local",
    )
    import os
    assert os.environ["SUPABASE_URL"] == ""
    assert os.environ["SUPABASE_SERVICE_KEY"] == ""


def test_apply_env_overrides_keeps_supabase_values_in_supabase_mode(monkeypatch: pytest.MonkeyPatch) -> None:
    cleanup._apply_env_overrides(
        {"SUPABASE_URL": "https://real.supabase.co", "SUPABASE_SERVICE_KEY": "real-key"},
        storage_mode="supabase",
    )
    import os
    assert os.environ["SUPABASE_URL"] == "https://real.supabase.co"
    assert os.environ["SUPABASE_SERVICE_KEY"] == "real-key"


def test_normalize_database_url_adds_psycopg_driver() -> None:
    assert cleanup._normalize_database_url("postgresql://u:p@host:5432/db") == (
        "postgresql+psycopg://u:p@host:5432/db"
    )


def test_normalize_database_url_leaves_other_urls_untouched() -> None:
    assert cleanup._normalize_database_url("sqlite:///x.db") == "sqlite:///x.db"


@pytest.mark.parametrize(
    ("storage_mode", "database_url"),
    [
        ("local", "postgresql+psycopg://u:p@prod.supabase.co:5432/db"),
        ("supabase", "postgresql+psycopg://u:p@localhost:5433/sesale"),
    ],
)
def test_check_consistency_aborts_on_mismatched_combination(storage_mode: str, database_url: str) -> None:
    with pytest.raises(SystemExit):
        cleanup._check_consistency(database_url, storage_mode)


@pytest.mark.parametrize(
    ("storage_mode", "database_url"),
    [
        ("local", "postgresql+psycopg://u:p@localhost:5433/sesale"),
        ("supabase", "postgresql+psycopg://u:p@prod.supabase.co:5432/db"),
    ],
)
def test_check_consistency_allows_matching_combination(storage_mode: str, database_url: str) -> None:
    cleanup._check_consistency(database_url, storage_mode)  # no debe abortar


# ---------------------------------------------------------------------------
# Integración: main() contra una DB sqlite de archivo + carpetas locales
# ---------------------------------------------------------------------------

UTC = timezone.utc
_PAST_CUTOFF = date(2026, 12, 13)  # "hoy ART" fijo para los tests de integración


@pytest.fixture(name="db_file")
def db_file_fixture(tmp_path: Path):
    db_path = tmp_path / "cleanup_test.db"
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)
    yield db_path, engine


def _make_event(
    session: Session,
    *,
    title: str,
    date_end: date,
    time_end: time | None = None,
    deleted_at: datetime | None = None,
    is_active: bool = True,
) -> Event:
    from app.models import City, Location, User

    city = session.exec(select(City)).first()
    if city is None:
        city = City(name="General Roca", province="Río Negro")
        session.add(city)
        session.commit()
        session.refresh(city)

    organizer = session.exec(select(User)).first()
    if organizer is None:
        organizer = User(
            email="organizador@example.com", hashed_password="x",
            full_name="Organizador", public_name="Organizador",
        )
        session.add(organizer)
        session.commit()
        session.refresh(organizer)

    location = Location(city_id=city.id, name=f"Lugar {uuid4().hex[:6]}", address="Calle 1")
    session.add(location)
    session.commit()
    session.refresh(location)

    event = Event(
        city_id=city.id, organizer_id=organizer.id, location_id=location.id,
        title=title, date=date_end, date_end=date_end, time=time(20, 0), time_end=time_end,
        status=EventStatus.approved, ticket_type=TicketType.gratis,
        deleted_at=deleted_at, is_active=is_active,
    )
    session.add(event)
    session.commit()
    session.refresh(event)
    return event


def _make_subscription(session: Session, *, event: Event, status: SubscriptionStatus) -> Subscription:
    from app.models import Plan, PlanPrice
    from app.models.plan import PlanType, PricingType

    plan = Plan(name="Destacado", plan_type=PlanType.dest, pricing_type=PricingType.fixed)
    session.add(plan)
    session.commit()
    session.refresh(plan)
    price = PlanPrice(plan_id=plan.id, amount=1000, currency="ARS", valid_from=date(2026, 1, 1))
    session.add(price)
    session.commit()
    session.refresh(price)

    sub = Subscription(
        user_id=event.organizer_id, plan_id=plan.id, plan_price_id=price.id,
        status=status,
        starts_at=datetime.now(UTC), expires_at=datetime.now(UTC) + timedelta(days=30),
        amount_paid=1000, event_id=event.id,
    )
    session.add(sub)
    session.commit()
    session.refresh(sub)
    return sub


def _run(tmp_path: Path, db_path: Path, *, local_root: Path, execute: bool, days: int = 3) -> int:
    env_file = tmp_path / ".env.cleanup_test"
    env_file.write_text(f"DATABASE_URL=sqlite:///{db_path}\nSUPABASE_URL=\nSUPABASE_SERVICE_KEY=\n")
    argv = [
        "--env-file", str(env_file),
        "--storage", "local",
        "--local-root", str(local_root),
        "--days", str(days),
        "--log-dir", str(tmp_path / "logs"),
        "--yes",
    ]
    if execute:
        argv.append("--execute")
    # _check_consistency exige host "local" — sqlite no tiene host, se salta
    # ese chequeo (ver main(): solo aplica a postgres). Forzamos vía
    # monkeypatch del today de argentina para que el corte sea determinístico.
    return cleanup.main(argv)


@pytest.fixture(autouse=True)
def _fixed_today(monkeypatch: pytest.MonkeyPatch):
    import app.core.timezone as tz_module

    monkeypatch.setattr(tz_module, "argentina_today", lambda: _PAST_CUTOFF)
    # El script importa argentina_today dentro de main() desde app.core.timezone
    # en el momento en que corre, así que parchear el módulo alcanza.
    yield


def test_dry_run_deletes_nothing(db_file, tmp_path: Path) -> None:
    db_path, engine = db_file
    with Session(engine) as session:
        expired = _make_event(session, title="Vencido", date_end=date(2026, 12, 1))
        session.add(EventCategory(event_id=expired.id, category="musica"))
        session.commit()
        expired_id = expired.id

    local_root = tmp_path / "flyers"
    (local_root / str(expired_id)).mkdir(parents=True)
    (local_root / str(expired_id) / "flyer.webp").write_bytes(b"x")

    rc = _run(tmp_path, db_path, local_root=local_root, execute=False)
    assert rc == 0

    with Session(engine) as session:
        assert session.get(Event, expired_id) is not None
    assert (local_root / str(expired_id)).exists()


def test_execute_deletes_expired_event_categories_and_files(db_file, tmp_path: Path) -> None:
    db_path, engine = db_file
    with Session(engine) as session:
        expired = _make_event(session, title="Vencido", date_end=date(2026, 12, 1))
        session.add(EventCategory(event_id=expired.id, category="musica"))
        session.add(EventMoment(event_id=expired.id, moment="nocturno"))
        session.add(Report(event_id=expired.id, text="problema", contact_phone="123"))
        session.commit()
        expired_id = expired.id

        kept = _make_event(session, title="Vigente", date_end=date(2026, 12, 20))
        kept_id = kept.id

    local_root = tmp_path / "flyers"
    (local_root / str(expired_id)).mkdir(parents=True)
    (local_root / str(expired_id) / "flyer.webp").write_bytes(b"x")
    (local_root / str(kept_id)).mkdir(parents=True)
    (local_root / str(kept_id) / "flyer.webp").write_bytes(b"x")

    rc = _run(tmp_path, db_path, local_root=local_root, execute=True)
    assert rc == 0

    with Session(engine) as session:
        assert session.get(Event, expired_id) is None
        assert session.get(Event, kept_id) is not None
        assert session.exec(select(EventCategory).where(EventCategory.event_id == expired_id)).all() == []
        assert session.exec(select(EventMoment).where(EventMoment.event_id == expired_id)).all() == []
        assert session.exec(select(Report).where(Report.event_id == expired_id)).all() == []

    assert not (local_root / str(expired_id)).exists()
    assert (local_root / str(kept_id)).exists()


def test_execute_never_touches_event_with_pending_approval_subscription(db_file, tmp_path: Path) -> None:
    db_path, engine = db_file
    with Session(engine) as session:
        expired = _make_event(session, title="Vencido con transferencia", date_end=date(2026, 12, 1))
        expired_id = expired.id
        sub = _make_subscription(
            session, event=expired, status=SubscriptionStatus.pending_approval,
        )

    local_root = tmp_path / "flyers"

    rc = _run(tmp_path, db_path, local_root=local_root, execute=True)
    assert rc == 0

    with Session(engine) as session:
        assert session.get(Event, expired_id) is not None
        subs = session.exec(select(Subscription).where(Subscription.event_id == expired_id)).all()
        assert len(subs) == 1
        assert subs[0].status == SubscriptionStatus.pending_approval
        assert subs[0].event_id == expired_id  # nunca se pisa a NULL


def test_execute_deletes_non_pending_subscriptions_of_expired_event(db_file, tmp_path: Path) -> None:
    db_path, engine = db_file
    with Session(engine) as session:
        expired = _make_event(session, title="Vencido con sub vieja", date_end=date(2026, 12, 1))
        expired_id = expired.id
        _make_subscription(session, event=expired, status=SubscriptionStatus.expired)

    rc = _run(tmp_path, db_path, local_root=tmp_path / "flyers", execute=True)
    assert rc == 0

    with Session(engine) as session:
        assert session.get(Event, expired_id) is None
        assert session.exec(select(Subscription).where(Subscription.event_id == expired_id)).all() == []


def test_already_soft_deleted_expired_event_is_also_physically_deleted(db_file, tmp_path: Path) -> None:
    db_path, engine = db_file
    with Session(engine) as session:
        expired = _make_event(
            session, title="Ya borrado lógico", date_end=date(2026, 12, 1),
            deleted_at=datetime.now(UTC), is_active=False,
        )
        expired_id = expired.id

    rc = _run(tmp_path, db_path, local_root=tmp_path / "flyers", execute=True)
    assert rc == 0

    with Session(engine) as session:
        assert session.get(Event, expired_id) is None


def test_execute_is_idempotent_on_second_run(db_file, tmp_path: Path) -> None:
    db_path, engine = db_file
    with Session(engine) as session:
        expired = _make_event(session, title="Vencido", date_end=date(2026, 12, 1))
        expired_id = expired.id

    local_root = tmp_path / "flyers"
    (local_root / str(expired_id)).mkdir(parents=True)
    (local_root / str(expired_id) / "flyer.webp").write_bytes(b"x")

    first_rc = _run(tmp_path, db_path, local_root=local_root, execute=True)
    second_rc = _run(tmp_path, db_path, local_root=local_root, execute=True)
    assert first_rc == 0
    assert second_rc == 0

    with Session(engine) as session:
        assert session.get(Event, expired_id) is None


@pytest.mark.parametrize(
    ("date_end", "time_end", "days", "should_be_expired"),
    [
        # Corte: hoy (2026-12-13) - 3 días = 2026-12-10. Sin time_end, el fin
        # real es 00:00 ART del día siguiente a date_end (event_end_datetime):
        # date_end=12-10 -> fin 12-11 00:00, NO vencido (no es < 12-10).
        # date_end=12-09 -> fin 12-10 00:00, tampoco vencido (el borde exacto).
        # date_end=12-08 -> fin 12-09 00:00, sí vencido.
        (date(2026, 12, 10), None, 3, False),
        (date(2026, 12, 9), None, 3, False),
        # Evento de varios días: el corte usa date_end, no date.
        (date(2026, 12, 8), None, 3, True),
        # Evento nocturno: time_end=01:00 UTC (22:00 ART del mismo date_end,
        # ver event_end_datetime) no cambia a qué día de negocio pertenece.
        (date(2026, 12, 9), time(1, 0), 3, True),
        (date(2026, 12, 10), time(1, 0), 3, False),
    ],
)
def test_expiry_cutoff_boundary(
    db_file, tmp_path: Path, date_end: date, time_end, days: int, should_be_expired: bool
) -> None:
    db_path, engine = db_file
    with Session(engine) as session:
        event = _make_event(session, title="Borde", date_end=date_end, time_end=time_end)
        event_id = event.id

    rc = _run(tmp_path, db_path, local_root=tmp_path / "flyers", execute=True, days=days)
    assert rc == 0

    with Session(engine) as session:
        still_exists = session.get(Event, event_id) is not None
    assert still_exists == (not should_be_expired)


def test_night_event_without_date_end_expires_one_day_later(db_file, tmp_path: Path) -> None:
    """22:00 -> 03:00 sin date_end termina al día siguiente: el 09/12 queda
    como fin 10/12 (el borde del corte), antes contaba como 09/12."""
    db_path, engine = db_file
    with Session(engine) as session:
        event = _make_event(session, title="Trasnoche", date_end=date(2026, 12, 9), time_end=time(6, 0))
        event.time = time(1, 0)  # 22:00 ART
        event.date_end = None
        session.add(event)
        session.commit()
        event_id = event.id

    assert _run(tmp_path, db_path, local_root=tmp_path / "flyers", execute=True) == 0

    with Session(engine) as session:
        assert session.get(Event, event_id) is not None
