import hashlib
import hmac
from datetime import date, time, timedelta

from httpx import AsyncClient
from sqlmodel import Session, select

from app.core.config import settings
from app.models.event import Event, EventStatus
from app.models.location import Location
from app.models.plan import Plan
from app.models.subscription import Subscription, SubscriptionStatus
from app.models.city import City
from app.models.user import User
from tests.conftest import make_subscription

WEBHOOK_SECRET = "test-webhook-secret"


def _signature(notification_id: str, request_id: str, ts: str = "1700000000") -> str:
    manifest = f"id:{notification_id};request-id:{request_id};ts:{ts};"
    v1 = hmac.new(WEBHOOK_SECRET.encode(), manifest.encode(), hashlib.sha256).hexdigest()
    return f"ts={ts},v1={v1}"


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


def _external_reference(*, user: User, plan: Plan, plan_price, event: Event) -> str:
    """Mismo formato que arma create_checkout_preference (ya bloqueada —
    fix post-producción, ver payment_service.py) y que parsea
    _parse_external_reference: "user_id:plan_id:plan_price_id:event_id"."""
    return f"{user.id}:{plan.id}:{plan_price.id}:{event.id}"


async def test_webhook_without_signature_returns_400(monkeypatch, client: AsyncClient):
    monkeypatch.setattr(settings, "mercadopago_webhook_secret", WEBHOOK_SECRET)

    response = await client.post("/api/webhooks/mercadopago?type=payment&id=1")

    assert response.status_code == 400


async def test_webhook_with_invalid_signature_returns_400(monkeypatch, client: AsyncClient):
    monkeypatch.setattr(settings, "mercadopago_webhook_secret", WEBHOOK_SECRET)

    response = await client.post(
        "/api/webhooks/mercadopago?type=payment&id=1",
        headers={"x-signature": "ts=1700000000,v1=deadbeef", "x-request-id": "req-1"},
    )

    assert response.status_code == 400


async def test_webhook_approved_activates_subscription_and_updates_events(
    monkeypatch,
    client: AsyncClient,
    session: Session,
    organizer: User,
    location: Location,
    city: City,
    plan_dest: Plan,
    plan_price_dest,
):
    monkeypatch.setattr(settings, "mercadopago_webhook_secret", WEBHOOK_SECRET)

    event = _make_event(session, city=city, organizer=organizer, location=location)
    make_subscription(
        session, user=organizer, plan=plan_dest, plan_price=plan_price_dest, event_id=event.id, mp_payment_id="pref-123"
    )
    external_reference = _external_reference(user=organizer, plan=plan_dest, plan_price=plan_price_dest, event=event)

    fake_mp_sdk_payment_response = {
        "id": 555,
        "status": "approved",
        "external_reference": external_reference,
        "transaction_amount": 3500,
    }
    monkeypatch.setattr(
        "app.routers.webhooks.fetch_payment_from_mp", lambda _payment_id: fake_mp_sdk_payment_response
    )

    signature = _signature("555", "req-1")
    response = await client.post(
        "/api/webhooks/mercadopago?type=payment&id=555",
        headers={"x-signature": signature, "x-request-id": "req-1"},
    )

    assert response.status_code == 200

    subscription = session.exec(
        select(Subscription).where(Subscription.mp_payment_id == "555")
    ).first()
    assert subscription is not None
    assert subscription.status == SubscriptionStatus.active
    assert subscription.event_id == event.id

    session.refresh(event)
    assert event.plan.value == "dest"
    assert event.featured_until is not None


async def test_webhook_approved_is_idempotent(
    monkeypatch,
    client: AsyncClient,
    session: Session,
    organizer: User,
    location: Location,
    city: City,
    plan_dest: Plan,
    plan_price_dest,
):
    monkeypatch.setattr(settings, "mercadopago_webhook_secret", WEBHOOK_SECRET)
    event = _make_event(session, city=city, organizer=organizer, location=location)
    make_subscription(
        session, user=organizer, plan=plan_dest, plan_price=plan_price_dest, event_id=event.id, mp_payment_id="pref-456"
    )
    external_reference = _external_reference(user=organizer, plan=plan_dest, plan_price=plan_price_dest, event=event)

    fake_mp_sdk_payment_response = {
        "id": 777,
        "status": "approved",
        "external_reference": external_reference,
        "transaction_amount": 3500,
    }
    monkeypatch.setattr(
        "app.routers.webhooks.fetch_payment_from_mp", lambda _payment_id: fake_mp_sdk_payment_response
    )
    signature = _signature("777", "req-1")

    first = await client.post(
        "/api/webhooks/mercadopago?type=payment&id=777",
        headers={"x-signature": signature, "x-request-id": "req-1"},
    )
    second = await client.post(
        "/api/webhooks/mercadopago?type=payment&id=777",
        headers={"x-signature": signature, "x-request-id": "req-1"},
    )

    assert first.status_code == 200
    assert second.status_code == 200

    subscriptions = session.exec(
        select(Subscription).where(Subscription.user_id == organizer.id)
    ).all()
    assert len(subscriptions) == 1
    assert subscriptions[0].status == SubscriptionStatus.active


async def test_webhook_rejected_cancels_subscription(
    monkeypatch,
    client: AsyncClient,
    session: Session,
    organizer: User,
    location: Location,
    city: City,
    plan_dest: Plan,
    plan_price_dest,
):
    monkeypatch.setattr(settings, "mercadopago_webhook_secret", WEBHOOK_SECRET)
    event = _make_event(session, city=city, organizer=organizer, location=location)
    make_subscription(
        session, user=organizer, plan=plan_dest, plan_price=plan_price_dest, event_id=event.id, mp_payment_id="pref-888"
    )
    external_reference = _external_reference(user=organizer, plan=plan_dest, plan_price=plan_price_dest, event=event)

    fake_mp_sdk_payment_response = {
        "id": 888,
        "status": "rejected",
        "external_reference": external_reference,
    }
    monkeypatch.setattr(
        "app.routers.webhooks.fetch_payment_from_mp", lambda _payment_id: fake_mp_sdk_payment_response
    )
    signature = _signature("888", "req-1")

    response = await client.post(
        "/api/webhooks/mercadopago?type=payment&id=888",
        headers={"x-signature": signature, "x-request-id": "req-1"},
    )

    assert response.status_code == 200

    subscription = session.exec(select(Subscription)).first()
    assert subscription.status == SubscriptionStatus.cancelled


async def test_webhook_approved_for_cancelled_event_subscription_does_not_reactivate(
    monkeypatch,
    client: AsyncClient,
    session: Session,
    organizer: User,
    location: Location,
    city: City,
    plan_dest: Plan,
    plan_price_dest,
    caplog,
):
    """Fix post-producción (ver a_revisar.md): un plan de evento que ya
    cancelamos (porque no da ningún beneficio) no se reactiva si llega un
    pago aprobado después — se loguea para que el admin lo vea y gestione
    una posible devolución, pero no se crea una Subscription nueva ni se
    reaplica el plan al evento."""
    monkeypatch.setattr(settings, "mercadopago_webhook_secret", WEBHOOK_SECRET)
    event = _make_event(session, city=city, organizer=organizer, location=location)
    cancelled = make_subscription(
        session,
        user=organizer,
        plan=plan_dest,
        plan_price=plan_price_dest,
        event_id=event.id,
        status=SubscriptionStatus.cancelled,
        mp_payment_id="pref-999",
    )
    external_reference = _external_reference(user=organizer, plan=plan_dest, plan_price=plan_price_dest, event=event)

    fake_mp_sdk_payment_response = {
        "id": 999,
        "status": "approved",
        "external_reference": external_reference,
        "transaction_amount": 3500,
    }
    monkeypatch.setattr(
        "app.routers.webhooks.fetch_payment_from_mp", lambda _payment_id: fake_mp_sdk_payment_response
    )
    signature = _signature("999", "req-1")

    import logging

    with caplog.at_level(logging.WARNING, logger="app.services.payment_service"):
        response = await client.post(
            "/api/webhooks/mercadopago?type=payment&id=999",
            headers={"x-signature": signature, "x-request-id": "req-1"},
        )

    assert response.status_code == 200
    assert any(str(cancelled.id) in record.message for record in caplog.records)

    subscriptions = session.exec(select(Subscription).where(Subscription.user_id == organizer.id)).all()
    assert len(subscriptions) == 1
    assert subscriptions[0].id == cancelled.id
    assert subscriptions[0].status == SubscriptionStatus.cancelled
    assert subscriptions[0].mp_payment_id == "999"
    assert subscriptions[0].notes and "revisar" in subscriptions[0].notes.lower()

    session.refresh(event)
    assert event.plan.value == "gratis"
    assert event.featured_until is None


async def test_webhook_unknown_topic_returns_200_without_processing(monkeypatch, client: AsyncClient):
    monkeypatch.setattr(settings, "mercadopago_webhook_secret", WEBHOOK_SECRET)
    signature = _signature("1", "req-1")

    response = await client.post(
        "/api/webhooks/mercadopago?type=merchant_order&id=1",
        headers={"x-signature": signature, "x-request-id": "req-1"},
    )

    assert response.status_code == 200


async def test_webhook_with_empty_secret_rejects_hmac_computed_with_empty_key(client: AsyncClient, monkeypatch):
    # Etapa 9c — si MERCADOPAGO_WEBHOOK_SECRET no está configurada (""), no
    # hay que aceptar una firma calculada con esa misma clave vacía (que
    # cualquiera puede reproducir).
    monkeypatch.setattr(settings, "mercadopago_webhook_secret", "")
    manifest = "id:1;request-id:req-1;ts:1700000000;"
    v1_with_empty_secret = hmac.new(b"", manifest.encode(), hashlib.sha256).hexdigest()

    response = await client.post(
        "/api/webhooks/mercadopago?type=payment&id=1",
        headers={"x-signature": f"ts=1700000000,v1={v1_with_empty_secret}", "x-request-id": "req-1"},
    )

    assert response.status_code == 400


async def test_webhook_rate_limited_after_30_requests_per_minute(monkeypatch, client: AsyncClient):
    # Etapa 9c — rate limiting en el webhook de MercadoPago.
    monkeypatch.setattr(settings, "mercadopago_webhook_secret", WEBHOOK_SECRET)

    for _ in range(30):
        response = await client.post("/api/webhooks/mercadopago?type=payment&id=1")
        assert response.status_code == 400  # sin firma, pero no rate-limited todavía

    response = await client.post("/api/webhooks/mercadopago?type=payment&id=1")

    assert response.status_code == 429
