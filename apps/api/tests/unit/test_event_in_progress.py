"""Parte C — eventos que cruzan la medianoche, en curso y de varios días.

El intervalo real de un evento es [inicio, fin): ver
`app.core.timezone.event_end_datetime`. "Ahora" se inyecta en cada caso.
"""

from datetime import date, datetime, time, timezone
from unittest.mock import patch

import pytest
from httpx import AsyncClient
from sqlmodel import Session

from app.core.timezone import ARGENTINA_TZ, event_end_datetime, event_last_day
from app.models import City, Event, EventCategory, EventStatus, Location, User
from app.services.category_catalog_service import count_future_events_by_category
from app.services.event_service import list_public_events
from app.services.location_service import _gastro_event_counts

FRIDAY = date(2027, 1, 1)
SATURDAY = date(2027, 1, 2)
SUNDAY = date(2027, 1, 3)
MONDAY = date(2027, 1, 4)


def _art(day: date, hour: int, minute: int = 0) -> datetime:
    return datetime.combine(day, time(hour, minute), tzinfo=ARGENTINA_TZ)


def _utc(local_hour: int, minute: int = 0) -> time:
    """Hora guardada en la DB (UTC) para una hora local argentina."""
    return time((local_hour + 3) % 24, minute)


@pytest.fixture
def make_event(session: Session, city: City, organizer: User, location: Location):
    def _make(title: str, *, day: date = SATURDAY, start: int = 22, end: int | None = 3, date_end: date | None = None):
        event = Event(
            city_id=city.id,
            organizer_id=organizer.id,
            location_id=location.id,
            title=title,
            date=day,
            time=_utc(start),
            date_end=date_end,
            time_end=None if end is None else _utc(end),
            status=EventStatus.approved,
        )
        session.add(event)
        session.commit()
        session.add(EventCategory(event_id=event.id, category="musica"))
        session.commit()
        session.refresh(event)
        return event

    return _make


def _titles(session: Session, now: datetime, day: date | None = None) -> list[str]:
    return [e.title for e in list_public_events(session, now=now, date_from=day, date_to=day)]


def test_end_time_before_start_without_date_end_is_next_day():
    assert event_end_datetime(SATURDAY, _utc(22), None, _utc(3)) == _art(SUNDAY, 3)
    # Fecha de fin igual a la de inicio: mismo caso.
    assert event_end_datetime(SATURDAY, _utc(22), SATURDAY, _utc(3)) == _art(SUNDAY, 3)
    assert event_end_datetime(SATURDAY, _utc(22), SUNDAY, _utc(3)) == _art(SUNDAY, 3)
    assert event_end_datetime(SATURDAY, _utc(20), None, _utc(23)) == _art(SATURDAY, 23)


@pytest.mark.parametrize(
    ("ends_at", "expected"),
    [(_art(SUNDAY, 0), SATURDAY), (_art(SUNDAY, 7), SATURDAY), (_art(SUNDAY, 7, 1), SUNDAY)],
)
def test_last_day_ignores_the_tail_of_the_night(ends_at, expected):
    assert event_last_day(SATURDAY, ends_at) == expected


@pytest.mark.parametrize("date_end", [None, SUNDAY])
def test_night_event_is_listed_until_it_ends(session, make_event, date_end):
    make_event("noche", date_end=date_end)

    assert _titles(session, _art(SATURDAY, 23)) == ["noche"]
    assert _titles(session, _art(SUNDAY, 1)) == ["noche"]
    assert _titles(session, _art(SUNDAY, 3)) == []  # el fin es exclusivo
    assert _titles(session, _art(SUNDAY, 3, 30)) == []


def test_night_event_belongs_to_saturday_not_to_sunday(session, make_event):
    make_event("noche")

    assert _titles(session, _art(SATURDAY, 12), SATURDAY) == ["noche"]
    # "Mañana" visto el sábado, incluso con el evento ya en curso.
    assert _titles(session, _art(SATURDAY, 12), SUNDAY) == []
    assert _titles(session, _art(SATURDAY, 23), SUNDAY) == []


def test_ongoing_night_event_counts_for_today_after_midnight(session, make_event):
    make_event("del domingo", day=SUNDAY, start=12, end=14)
    make_event("noche")

    # "Hoy" a la 01:00 del domingo: lo que sigue en curso va primero.
    assert _titles(session, _art(SUNDAY, 1), SUNDAY) == ["noche", "del domingo"]
    assert _titles(session, _art(SUNDAY, 1), MONDAY) == []
    assert _titles(session, _art(SUNDAY, 4), SUNDAY) == ["del domingo"]


def test_event_without_time_end_ends_at_midnight(session, make_event):
    make_event("sin fin", start=23, end=None)

    assert _titles(session, _art(SATURDAY, 23, 59)) == ["sin fin"]
    assert _titles(session, _art(SUNDAY, 0)) == []


@pytest.mark.parametrize("end", [23, None])
def test_multiday_event_is_listed_on_every_day_it_spans(session, make_event, end):
    make_event("festival", day=FRIDAY, date_end=SUNDAY, start=18, end=end)
    now = _art(FRIDAY, 10)

    for day in (FRIDAY, SATURDAY, SUNDAY):
        assert _titles(session, now, day) == ["festival"], day
    assert _titles(session, now, MONDAY) == []
    assert _titles(session, _art(MONDAY, 0)) == []


def test_multiday_event_range_that_starts_after_it_began(session, make_event):
    make_event("festival", day=FRIDAY, date_end=SUNDAY, start=18, end=23)

    result = list_public_events(session, now=_art(FRIDAY, 10), date_from=SATURDAY, date_to=MONDAY)

    assert [e.title for e in result] == ["festival"]


def test_regular_evening_event_is_unchanged(session, make_event):
    make_event("normal", start=20, end=23)

    assert _titles(session, _art(SATURDAY, 12), SATURDAY) == ["normal"]
    assert _titles(session, _art(SATURDAY, 12), SUNDAY) == []
    assert _titles(session, _art(SATURDAY, 22, 59)) == ["normal"]
    assert _titles(session, _art(SATURDAY, 23)) == []


def test_search_limit_is_applied_after_dropping_finished_events(session, make_event):
    make_event("show terminado", start=10, end=11)
    make_event("show vigente", start=20, end=23)

    with patch("app.services.event_service.SEARCH_RESULT_LIMIT", 1):
        result = list_public_events(session, search="show", now=_art(SATURDAY, 15))

    assert [e.title for e in result] == ["show vigente"]


async def test_api_exposes_the_real_interval(client: AsyncClient, make_event):
    make_event("noche")

    now = _art(SUNDAY, 1).astimezone(timezone.utc)
    with patch("app.services.event_service._current_utc_now", return_value=now):
        response = await client.get("/api/events")

    [event] = response.json()
    assert event["starts_at"] == "2027-01-02T22:00:00-03:00"
    assert event["ends_at"] == "2027-01-03T03:00:00-03:00"
    assert event["last_day"] == "2027-01-02"
    # Guardado sin fecha de fin: la respuesta dice el día en que termina.
    assert event["date_end"] == "2027-01-03"


def test_category_and_place_counts_include_ongoing_events(session, city, location, make_event):
    make_event("noche")

    for now, expected in [(_art(SUNDAY, 1), 1), (_art(SUNDAY, 3), 0)]:
        with patch("app.services.category_catalog_service.argentina_now", return_value=now):
            assert count_future_events_by_category(session, [city.id]).get("musica", 0) == expected
        with patch("app.services.location_service.argentina_now", return_value=now):
            assert _gastro_event_counts(session, [location.id]).get(location.id, 0) == expected
