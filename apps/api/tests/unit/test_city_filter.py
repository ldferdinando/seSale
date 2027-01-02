"""Varias ciudades en los endpoints públicos: `city_ids` (repetido o separado
por comas), el `city_id` viejo, "Todas" (sin parámetro, solo activas) y los
ids que se ignoran o se rechazan."""

from datetime import date, time, timedelta
from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlmodel import Session

from app.core.deps import MAX_CITY_IDS
from app.core.timezone import argentina_today
from app.models import AdItem, AdSlot, City, Event, EventCategory, EventStatus, Location, LocationGastroType, User

TOMORROW = argentina_today() + timedelta(days=1)


def _city(session: Session, name: str, *, sort_order: int, is_active: bool = True) -> City:
    city = City(name=name, province="Río Negro", sort_order=sort_order, is_active=is_active)
    session.add(city)
    session.commit()
    session.refresh(city)
    return city


@pytest.fixture
def cities(session: Session) -> dict[str, City]:
    return {
        "roca": _city(session, "General Roca", sort_order=1),
        "cipo": _city(session, "Cipolletti", sort_order=2),
        "nqn": _city(session, "Neuquén", sort_order=3),
        "off": _city(session, "Inactiva", sort_order=4, is_active=False),
    }


def _event(session: Session, city: City, organizer: User, title: str, *, day: date = TOMORROW, category: str = "musica"):
    event = Event(
        city_id=city.id,
        organizer_id=organizer.id,
        title=title,
        date=day,
        time=time(21, 0),
        location_text="Centro",
        status=EventStatus.approved,
    )
    session.add(event)
    session.commit()
    session.add(EventCategory(event_id=event.id, category=category))
    session.commit()


@pytest.fixture
def events(session: Session, cities: dict[str, City], organizer: User) -> None:
    for key in ("roca", "cipo", "nqn", "off"):
        _event(session, cities[key], organizer, key)


async def _titles(client: AsyncClient, params) -> list[str]:
    response = await client.get("/api/events", params=params)
    assert response.status_code == 200, response.text
    return sorted(e["title"] for e in response.json())


async def test_single_city_old_and_new_parameter(client, cities, events):
    roca = str(cities["roca"].id)

    assert await _titles(client, {"city_id": roca}) == ["roca"]
    assert await _titles(client, {"city_ids": roca}) == ["roca"]


async def test_several_cities_repeated_or_comma_separated(client, cities, events):
    roca, nqn = str(cities["roca"].id), str(cities["nqn"].id)

    assert await _titles(client, [("city_ids", roca), ("city_ids", nqn)]) == ["nqn", "roca"]
    assert await _titles(client, {"city_ids": f"{roca},{nqn}"}) == ["nqn", "roca"]
    # Los dos parámetros juntos se suman.
    assert await _titles(client, {"city_id": roca, "city_ids": nqn}) == ["nqn", "roca"]


async def test_no_city_means_every_active_city(client, events):
    assert await _titles(client, {}) == ["cipo", "nqn", "roca"]


async def test_unknown_and_inactive_ids_are_ignored(client, cities, events):
    cipo, off, unknown = str(cities["cipo"].id), str(cities["off"].id), str(uuid4())

    assert await _titles(client, {"city_ids": f"{cipo},{off},{unknown}"}) == ["cipo"]
    # Si no queda ninguna ciudad válida no hay resultados: nunca cae en "Todas".
    assert await _titles(client, {"city_ids": f"{off},{unknown}"}) == []
    assert await _titles(client, {"city_id": off}) == []


@pytest.mark.parametrize("path", ["/api/events", "/api/ads?section=eventos", "/api/gastro", "/api/categories/counts", "/api/locations"])
async def test_invalid_id_is_rejected(client, path):
    url, _, query = path.partition("?")
    params = dict([query.split("=")]) if query else {}

    response = await client.get(url, params={**params, "city_ids": "roca"})

    assert response.status_code == 422


async def test_too_long_list_is_rejected(client, cities):
    too_many = ",".join(str(uuid4()) for _ in range(MAX_CITY_IDS + 1))

    response = await client.get("/api/events", params={"city_ids": too_many})

    assert response.status_code == 422
    assert "máximo" in response.json()["detail"]


async def test_combines_with_category_and_date(client, session, cities, organizer):
    later = TOMORROW + timedelta(days=5)
    _event(session, cities["roca"], organizer, "milonga-roca", category="tango")
    _event(session, cities["cipo"], organizer, "milonga-cipo", category="tango")
    _event(session, cities["nqn"], organizer, "milonga-nqn-later", category="tango", day=later)
    _event(session, cities["nqn"], organizer, "rock-nqn", category="musica")
    ids = ",".join(str(cities[k].id) for k in ("roca", "nqn"))

    assert await _titles(client, {"city_ids": ids, "category": "tango"}) == ["milonga-nqn-later", "milonga-roca"]
    assert await _titles(
        client,
        {"city_ids": ids, "category": "tango", "date_from": str(TOMORROW), "date_to": str(TOMORROW)},
    ) == ["milonga-roca"]


async def test_category_counts_add_up_the_selected_cities(client, cities, events):
    ids = f"{cities['roca'].id},{cities['cipo'].id},{cities['off'].id}"

    selected = await client.get("/api/categories/counts", params={"city_ids": ids})
    everything = await client.get("/api/categories/counts")

    assert selected.json()["musica"] == 2
    assert everything.json()["musica"] == 3


@pytest.mark.parametrize("path", ["/api/gastro", "/api/locations"])
async def test_places_of_several_cities(client, session, cities, path):
    for key in ("roca", "nqn", "off"):
        place = Location(name=f"bar-{key}", address="x", city_id=cities[key].id, is_gastro=True, is_public=True)
        session.add(place)
        session.commit()
        session.add(LocationGastroType(location_id=place.id, gastro_type="bar"))
        session.commit()

    one = await client.get(path, params={"city_id": str(cities["nqn"].id)})
    two = await client.get(path, params={"city_ids": f"{cities['roca'].id},{cities['nqn'].id}"})
    everything = await client.get(path)

    assert [p["name"] for p in one.json()] == ["bar-nqn"]
    assert sorted(p["name"] for p in two.json()) == ["bar-nqn", "bar-roca"]
    assert sorted(p["name"] for p in everything.json()) == ["bar-nqn", "bar-roca"]


def _slot(session: Session, city: City, position: int, images: list[str], user: User, **kwargs) -> AdSlot:
    slot = AdSlot(city_id=city.id, section="eventos", slot_position=position, **kwargs)
    session.add(slot)
    session.commit()
    for order, image in enumerate(images):
        session.add(
            AdItem(
                slot_id=slot.id,
                user_id=user.id,
                created_by=user.id,
                img_url=f"https://example.com/{image}.jpg",
                display_order=order,
                starts_at=date(2020, 1, 1),
            )
        )
    session.commit()
    return slot


def _images(slots: list[dict]) -> list[list[str]]:
    return [[item["img_url"].rsplit("/", 1)[1][:-4] for item in slot["items"]] for slot in slots]


async def test_ads_of_several_cities_are_merged_by_position(client, session, cities, admin):
    _slot(session, cities["roca"], 0, ["r1", "r2", "r3"], admin)
    _slot(session, cities["nqn"], 0, ["n1"], admin, rotation_interval_seconds=9)
    _slot(session, cities["roca"], 1, [], admin)
    _slot(session, cities["nqn"], 1, ["n2"], admin, rotation_interval_seconds=7)
    _slot(session, cities["cipo"], 0, ["c1"], admin)
    _slot(session, cities["off"], 0, ["off"], admin)
    ids = f"{cities['nqn'].id},{cities['roca'].id}"

    response = await client.get("/api/ads", params={"city_ids": ids, "section": "eventos"})

    slots = response.json()
    assert [s["slot_position"] for s in slots] == [0, 1]
    # Intercaladas, empezando por la ciudad con menor `sort_order`.
    assert _images(slots) == [["r1", "n1", "r2", "r3"], ["n2"]]
    # Rotación del primer slot que tiene piezas.
    assert slots[1]["rotation_interval_seconds"] == 7

    one = await client.get("/api/ads", params={"city_id": str(cities["roca"].id), "section": "eventos"})
    assert _images(one.json()) == [["r1", "r2", "r3"], []]

    everything = await client.get("/api/ads", params={"section": "eventos"})
    assert _images(everything.json())[0] == ["r1", "c1", "n1", "r2", "r3"]
