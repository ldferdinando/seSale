from datetime import date, time, timedelta

from httpx import AsyncClient
from sqlmodel import Session

from app.models.city import City
from app.models.event import Event, EventStatus
from app.models.location import Location
from app.models.plan import Plan
from app.models.user import User
from app.services.payment_service import EVENT_PLAN_PAYMENTS_DISABLED_MESSAGE
from tests.conftest import FakeMPSDK, make_subscription


def _make_event(session: Session, *, city: City, organizer: User, location: Location, **kwargs) -> Event:
    defaults = dict(
        title="Show en vivo",
        date=date.today() + timedelta(days=5),
        time=time(21, 0),
        time_end=time(23, 0),
        status=EventStatus.approved,
        is_active=True,
    )
    defaults.update(kwargs)
    event = Event(city_id=city.id, organizer_id=organizer.id, location_id=location.id, **defaults)
    session.add(event)
    session.commit()
    session.refresh(event)
    return event


# ── Fix post-producción: los planes de evento ya no dan ningún beneficio, así
# que /checkout y /transfer rechazan cualquier intento, sin importar el plan,
# el evento o si el organizador es el dueño — ver payment_service.py.


async def test_checkout_without_token_returns_401(
    client: AsyncClient, session: Session, plan_dest: Plan, city: City, organizer: User, location: Location
):
    event = _make_event(session, city=city, organizer=organizer, location=location)
    response = await client.post(
        "/api/subscriptions/checkout", json={"plan_id": str(plan_dest.id), "event_id": str(event.id)}
    )

    assert response.status_code == 401


async def test_checkout_with_dest_plan_is_blocked(
    client: AsyncClient,
    session: Session,
    plan_dest: Plan,
    plan_price_dest,
    city: City,
    organizer: User,
    location: Location,
    user_token_headers: dict[str, str],
    fake_mp_sdk: FakeMPSDK,
):
    event = _make_event(session, city=city, organizer=organizer, location=location)
    response = await client.post(
        "/api/subscriptions/checkout",
        json={"plan_id": str(plan_dest.id), "event_id": str(event.id)},
        headers=user_token_headers,
    )

    assert response.status_code == 400
    assert response.json()["detail"] == EVENT_PLAN_PAYMENTS_DISABLED_MESSAGE
    assert fake_mp_sdk.last_preference_data is None


async def test_checkout_with_banner_plan_is_blocked(
    client: AsyncClient,
    session: Session,
    plan_banner: Plan,
    city: City,
    organizer: User,
    location: Location,
    user_token_headers: dict[str, str],
    fake_mp_sdk: FakeMPSDK,
):
    # El plan Banner tampoco pasa por /checkout (se activa a mano desde el
    # admin), pero si se lo llamara igual con un event_id, se bloquea igual.
    event = _make_event(session, city=city, organizer=organizer, location=location)
    response = await client.post(
        "/api/subscriptions/checkout",
        json={"plan_id": str(plan_banner.id), "event_id": str(event.id)},
        headers=user_token_headers,
    )

    assert response.status_code == 400


async def test_get_my_subscriptions_returns_only_own(
    client: AsyncClient,
    session: Session,
    organizer: User,
    plan_dest: Plan,
    plan_price_dest,
    city: City,
    location: Location,
    user_token_headers: dict[str, str],
):
    event = _make_event(session, city=city, organizer=organizer, location=location)
    make_subscription(session, user=organizer, plan=plan_dest, plan_price=plan_price_dest, event_id=event.id)

    response = await client.get("/api/subscriptions/me", headers=user_token_headers)

    assert response.status_code == 200
    body = response.json()
    assert len(body) == 1
    assert body[0]["plan_name"] == "Destacado"
    assert body[0]["status"] == "pending_payment"
    assert body[0]["event_id"] == str(event.id)
    assert body[0]["event_title"] == event.title


async def test_get_my_subscriptions_without_token_returns_401(client: AsyncClient):
    response = await client.get("/api/subscriptions/me")

    assert response.status_code == 401
