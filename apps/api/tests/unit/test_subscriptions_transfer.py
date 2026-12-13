from datetime import date, time, timedelta
from uuid import uuid4

from httpx import AsyncClient
from sqlmodel import Session

from app.models.city import City
from app.models.event import Event, EventStatus
from app.models.location import Location
from app.models.plan import Plan
from app.models.user import User
from app.services.payment_service import EVENT_PLAN_PAYMENTS_DISABLED_MESSAGE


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


# ── Fix post-producción: /transfer rechaza cualquier aviso de transferencia
# para un plan de EVENTO — ya no da ningún beneficio, así que no tiene
# sentido avisar que se transfirió. Ver payment_service.py.


async def test_transfer_without_token_returns_401(client: AsyncClient, plan_dest: Plan):
    response = await client.post(
        "/api/subscriptions/transfer", json={"plan_id": str(plan_dest.id), "event_id": str(uuid4())}
    )

    assert response.status_code == 401


async def test_transfer_with_dest_plan_is_blocked(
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

    response = await client.post(
        "/api/subscriptions/transfer",
        json={
            "plan_id": str(plan_dest.id),
            "event_id": str(event.id),
            "note": "Ya transferí, mando el comprobante por WhatsApp",
        },
        headers=user_token_headers,
    )

    assert response.status_code == 400
    assert response.json()["detail"] == EVENT_PLAN_PAYMENTS_DISABLED_MESSAGE


async def test_transfer_with_unknown_plan_is_also_blocked(client: AsyncClient, user_token_headers: dict[str, str]):
    # La función bloquea antes de validar el plan: cualquier /transfer con
    # event_id (siempre lo tiene, es obligatorio en el payload) se rechaza.
    response = await client.post(
        "/api/subscriptions/transfer",
        json={"plan_id": str(uuid4()), "event_id": str(uuid4())},
        headers=user_token_headers,
    )

    assert response.status_code == 400
