""""Tuve un problema, avisanos" para un pago de MercadoPago pendiente.

Fix post-producción (ver a_revisar.md): /checkout y /transfer ahora
bloquean cualquier plan de EVENTO (ver test_subscriptions_router.py y
test_subscriptions_transfer.py), así que las suscripciones pending_payment
que necesita este archivo se crean directo en la DB con `make_subscription`
en vez de pasar por esos endpoints.
"""

from datetime import date, time, timedelta
from uuid import uuid4

from httpx import AsyncClient
from sqlmodel import Session

from app.models.city import City
from app.models.event import Event, EventStatus
from app.models.location import Location
from app.models.plan import Plan
from app.models.subscription import SubscriptionStatus
from app.models.user import User
from tests.conftest import make_subscription


def _make_event(session: Session, *, city: City, organizer: User, location: Location) -> Event:
    event = Event(
        city_id=city.id,
        organizer_id=organizer.id,
        location_id=location.id,
        title="Show en vivo",
        date=date.today() + timedelta(days=5),
        time=time(21, 0),
        time_end=time(23, 0),
        status=EventStatus.approved,
        is_active=True,
    )
    session.add(event)
    session.commit()
    session.refresh(event)
    return event


async def test_payment_problem_notifies_admin_and_records_note(
    client: AsyncClient,
    session: Session,
    plan_dest: Plan,
    plan_price_dest,
    city: City,
    organizer: User,
    location: Location,
    user_token_headers: dict[str, str],
    monkeypatch,
):
    sent = []
    monkeypatch.setattr(
        "app.routers.subscriptions.send_payment_problem_notification_to_admin", lambda **kw: sent.append(kw)
    )
    event = _make_event(session, city=city, organizer=organizer, location=location)
    pending = make_subscription(session, user=organizer, plan=plan_dest, plan_price=plan_price_dest, event_id=event.id)

    response = await client.post(
        f"/api/subscriptions/{pending.id}/payment-problem",
        json={"note": "Me rechazó la tarjeta dos veces"},
        headers=user_token_headers,
    )

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "pending_payment"
    assert body["problem_note"] == "Me rechazó la tarjeta dos veces"
    assert body["problem_reported_at"] is not None
    assert len(sent) == 1
    assert sent[0]["plan_name"] == "Destacado"
    assert sent[0]["event_title"] == "Show en vivo"
    assert sent[0]["problem_note"] == "Me rechazó la tarjeta dos veces"


async def test_payment_problem_without_note_is_accepted(
    client: AsyncClient,
    session: Session,
    plan_dest: Plan,
    plan_price_dest,
    city: City,
    organizer: User,
    location: Location,
    user_token_headers: dict[str, str],
    monkeypatch,
):
    monkeypatch.setattr("app.routers.subscriptions.send_payment_problem_notification_to_admin", _noop_send)
    event = _make_event(session, city=city, organizer=organizer, location=location)
    pending = make_subscription(session, user=organizer, plan=plan_dest, plan_price=plan_price_dest, event_id=event.id)

    response = await client.post(
        f"/api/subscriptions/{pending.id}/payment-problem", json={}, headers=user_token_headers
    )

    assert response.status_code == 200
    assert response.json()["problem_note"] is None


async def test_payment_problem_without_token_returns_401(client: AsyncClient):
    response = await client.post(f"/api/subscriptions/{uuid4()}/payment-problem", json={})

    assert response.status_code == 401


async def test_payment_problem_unknown_subscription_returns_404(
    client: AsyncClient, user_token_headers: dict[str, str]
):
    response = await client.post(
        f"/api/subscriptions/{uuid4()}/payment-problem", json={}, headers=user_token_headers
    )

    assert response.status_code == 404


async def test_payment_problem_on_someone_elses_subscription_returns_404(
    client: AsyncClient,
    session: Session,
    plan_dest: Plan,
    plan_price_dest,
    city: City,
    location: Location,
    user_token_headers: dict[str, str],
):
    other = User(
        email="otro-problema@sesale.com.ar", hashed_password="x", full_name="Otro", public_name="Otro", city_id=city.id
    )
    session.add(other)
    session.commit()
    event = _make_event(session, city=city, organizer=other, location=location)
    subscription = make_subscription(session, user=other, plan=plan_dest, plan_price=plan_price_dest, event_id=event.id)

    response = await client.post(
        f"/api/subscriptions/{subscription.id}/payment-problem", json={}, headers=user_token_headers
    )

    assert response.status_code == 404


async def test_payment_problem_on_transfer_subscription_returns_400(
    client: AsyncClient,
    session: Session,
    plan_dest: Plan,
    plan_price_dest,
    city: City,
    organizer: User,
    location: Location,
    user_token_headers: dict[str, str],
):
    event = _make_event(session, city=city, organizer=organizer, location=location)
    transfer = make_subscription(
        session,
        user=organizer,
        plan=plan_dest,
        plan_price=plan_price_dest,
        event_id=event.id,
        status=SubscriptionStatus.pending_approval,
        payment_method="transfer",
        mp_payment_id=None,
    )

    response = await client.post(
        f"/api/subscriptions/{transfer.id}/payment-problem", json={}, headers=user_token_headers
    )

    assert response.status_code == 400


async def test_payment_problem_note_too_long_returns_422(client: AsyncClient, user_token_headers: dict[str, str]):
    response = await client.post(
        f"/api/subscriptions/{uuid4()}/payment-problem", json={"note": "x" * 1001}, headers=user_token_headers
    )

    assert response.status_code == 422


def _noop_send(**kwargs) -> None:
    return None
