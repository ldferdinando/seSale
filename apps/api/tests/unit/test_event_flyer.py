"""Etapa 8b/12b/"Diseño v3"/"publicación libre + moderación de flyers" —
POST/DELETE /api/events/{id}/flyer y moderación admin
(/api/admin/events/flyers/pending, /flyer/approve, /flyer/reject).

Reglas de permiso vigentes (ver a_revisar.md):
- Organizador dueño: puede subir CUALQUIER evento, sin importar el plan —
  queda pendiente de aprobación (flyer_pending_url), flyer_url (el
  aprobado y público) no se toca hasta que el admin resuelva.
- Admin: sube directo a flyer_url, ya aprobado, sin pasar por moderación.
- Cualquier otro: 403.
"""

import io
import uuid
from datetime import date, time
from unittest.mock import patch

import pytest
from httpx import AsyncClient
from PIL import Image
from sqlmodel import Session

from app.core.security import create_access_token, hash_password
from app.models import City, Event, EventCategory, EventStatus, FlyerStatus, Location, PlanType, User


def _tiny_png() -> bytes:
    # PNG real generado con Pillow: desde P0-4 storage.py decodifica la
    # imagen completa antes de guardarla, así que tiene que ser válida.
    buf = io.BytesIO()
    Image.new("RGB", (4, 5), "red").save(buf, format="PNG")
    return buf.getvalue()


TINY_PNG = _tiny_png()


def _make_event(session: Session, *, city: City, organizer: User, location: Location, **kwargs) -> Event:
    defaults = dict(
        title="Show con flyer",
        date=date(2026, 6, 1),
        time=time(21, 0),
        time_end=time(23, 0),
        status=EventStatus.approved,
        is_active=True,
        plan=PlanType.gratis,
    )
    defaults.update(kwargs)
    event = Event(city_id=city.id, organizer_id=organizer.id, location_id=location.id, **defaults)
    session.add(event)
    session.commit()
    session.refresh(event)
    session.add(EventCategory(event_id=event.id, category="musica"))
    session.commit()
    return event


def _png_file(name: str = "flyer.png"):
    return {"file": (name, TINY_PNG, "image/png")}


# --- Subida por el organizador dueño: siempre pending, cualquier plan ---


@pytest.mark.parametrize("plan", [PlanType.gratis, PlanType.dest, PlanType.pro])
async def test_upload_flyer_by_organizer_goes_pending_with_any_plan(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, user_token_headers, tmp_path, plan
):
    event = _make_event(session, city=city, organizer=organizer, location=location, plan=plan)

    with patch("app.core.storage._UPLOADS_DIR", tmp_path):
        response = await client.post(
            f"/api/events/{event.id}/flyer", files=_png_file(), headers=user_token_headers
        )

    assert response.status_code == 200
    body = response.json()
    assert body["flyer_url"] is None
    assert body["flyer_pending_url"]
    assert body["flyer_status"] == "pending"

    session.refresh(event)
    assert event.flyer_url is None
    assert event.flyer_pending_url == body["flyer_pending_url"]
    assert event.flyer_status == FlyerStatus.pending


async def test_upload_flyer_by_organizer_keeps_showing_previous_approved_flyer(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, user_token_headers, tmp_path
):
    """Decisión 5 del plan: reemplazar un flyer ya aprobado no lo saca de
    circulación — sigue público hasta que el nuevo se apruebe o rechace."""
    event = _make_event(
        session, city=city, organizer=organizer, location=location, flyer_url="https://cdn.example/old.jpg"
    )

    with patch("app.core.storage._UPLOADS_DIR", tmp_path):
        response = await client.post(
            f"/api/events/{event.id}/flyer", files=_png_file(), headers=user_token_headers
        )

    assert response.status_code == 200
    body = response.json()
    assert body["flyer_url"] == "https://cdn.example/old.jpg"
    assert body["flyer_pending_url"]
    assert body["flyer_status"] == "pending"


async def test_upload_flyer_by_organizer_clears_previous_rejection_reason(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, user_token_headers, tmp_path
):
    event = _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        flyer_status=FlyerStatus.rejected,
        flyer_rejection_reason="Imagen borrosa",
    )

    with patch("app.core.storage._UPLOADS_DIR", tmp_path):
        response = await client.post(
            f"/api/events/{event.id}/flyer", files=_png_file(), headers=user_token_headers
        )

    assert response.status_code == 200
    assert response.json()["flyer_rejection_reason"] is None


# --- Subida por el admin: directo a aprobado ---


@pytest.mark.parametrize("plan", [PlanType.gratis, PlanType.dest, PlanType.pro])
async def test_upload_flyer_by_admin_goes_approved_with_any_plan(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, admin_token_headers, tmp_path, plan
):
    event = _make_event(session, city=city, organizer=organizer, location=location, plan=plan)

    with patch("app.core.storage._UPLOADS_DIR", tmp_path):
        response = await client.post(
            f"/api/events/{event.id}/flyer", files=_png_file(), headers=admin_token_headers
        )

    assert response.status_code == 200
    body = response.json()
    assert body["flyer_url"]
    assert body["flyer_pending_url"] is None
    assert body["flyer_status"] == "approved"


async def test_upload_flyer_by_admin_discards_existing_pending_candidate(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, admin_token_headers, tmp_path
):
    event = _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        flyer_pending_url="https://cdn.example/pending.jpg",
        flyer_status=FlyerStatus.pending,
    )

    with patch("app.core.storage._UPLOADS_DIR", tmp_path):
        response = await client.post(
            f"/api/events/{event.id}/flyer", files=_png_file(), headers=admin_token_headers
        )

    assert response.status_code == 200
    body = response.json()
    assert body["flyer_pending_url"] is None
    assert body["flyer_status"] == "approved"


# --- Validaciones comunes ---


async def test_upload_flyer_invalid_format_returns_422(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, user_token_headers
):
    event = _make_event(session, city=city, organizer=organizer, location=location)

    response = await client.post(
        f"/api/events/{event.id}/flyer",
        files={"file": ("flyer.pdf", b"%PDF-1.4 fake", "application/pdf")},
        headers=user_token_headers,
    )

    assert response.status_code == 422


async def test_upload_flyer_too_large_returns_422(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, user_token_headers
):
    event = _make_event(session, city=city, organizer=organizer, location=location)
    too_big = b"0" * (5 * 1024 * 1024 + 1)

    response = await client.post(
        f"/api/events/{event.id}/flyer",
        files={"file": ("flyer.png", too_big, "image/png")},
        headers=user_token_headers,
    )

    assert response.status_code == 422


async def test_upload_flyer_by_non_organizer_returns_403(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location
):
    other = User(
        email="otro@sesale.com.ar",
        hashed_password=hash_password("Password123!"),
        full_name="Otro Usuario",
        public_name="Otro",
        city_id=city.id,
    )
    session.add(other)
    session.commit()
    session.refresh(other)
    other_token = {"Authorization": f"Bearer {create_access_token(other.id, other.role)}"}

    event = _make_event(session, city=city, organizer=organizer, location=location)

    response = await client.post(f"/api/events/{event.id}/flyer", files=_png_file(), headers=other_token)

    assert response.status_code == 403


async def test_upload_flyer_event_not_found_returns_404(client: AsyncClient, user_token_headers):
    response = await client.post(f"/api/events/{uuid.uuid4()}/flyer", files=_png_file(), headers=user_token_headers)

    assert response.status_code == 404


async def test_upload_flyer_replaces_previous_pending_file(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, user_token_headers, tmp_path
):
    event = _make_event(session, city=city, organizer=organizer, location=location)

    with patch("app.core.storage._UPLOADS_DIR", tmp_path):
        first = await client.post(
            f"/api/events/{event.id}/flyer", files=_png_file("primero.png"), headers=user_token_headers
        )
        assert first.status_code == 200
        event_dir = tmp_path / str(event.id)
        assert len(list(event_dir.iterdir())) == 1

        second = await client.post(
            f"/api/events/{event.id}/flyer", files=_png_file("segundo.png"), headers=user_token_headers
        )
        assert second.status_code == 200
        assert len(list(event_dir.iterdir())) == 1


async def test_delete_flyer_clears_approved_url_only(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, user_token_headers, tmp_path
):
    """DELETE borra el flyer APROBADO (flyer_url) — un candidato pendiente
    (flyer_pending_url) no se cancela desde este endpoint (decisión del
    plan: el dueño puede simplemente subir otro)."""
    event = _make_event(session, city=city, organizer=organizer, location=location, flyer_url="https://cdn.example/old.jpg")

    with patch("app.core.storage._UPLOADS_DIR", tmp_path):
        await client.post(f"/api/events/{event.id}/flyer", files=_png_file(), headers=user_token_headers)
        response = await client.delete(f"/api/events/{event.id}/flyer", headers=user_token_headers)

    assert response.status_code == 200
    body = response.json()
    assert body["flyer_url"] is None
    assert body["flyer_pending_url"]

    session.refresh(event)
    assert event.flyer_url is None
    assert event.flyer_pending_url is not None


async def test_upload_flyer_invalid_replacement_keeps_existing_pending_candidate(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, user_token_headers, tmp_path
):
    event = _make_event(session, city=city, organizer=organizer, location=location)

    with patch("app.core.storage._UPLOADS_DIR", tmp_path):
        ok = await client.post(f"/api/events/{event.id}/flyer", files=_png_file(), headers=user_token_headers)
        assert ok.status_code == 200
        previous_pending_url = ok.json()["flyer_pending_url"]

        bad = await client.post(
            f"/api/events/{event.id}/flyer",
            files={"file": ("f.jpg", b"\xff\xd8\xff" + b"0" * 100, "image/jpeg")},
            headers=user_token_headers,
        )

    assert bad.status_code == 422
    session.refresh(event)
    assert event.flyer_pending_url == previous_pending_url


async def test_delete_flyer_by_non_organizer_returns_403(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location
):
    other = User(
        email="otro2@sesale.com.ar",
        hashed_password=hash_password("Password123!"),
        full_name="Otro Usuario",
        public_name="Otro",
        city_id=city.id,
    )
    session.add(other)
    session.commit()
    session.refresh(other)
    other_token = {"Authorization": f"Bearer {create_access_token(other.id, other.role)}"}

    event = _make_event(session, city=city, organizer=organizer, location=location)

    response = await client.delete(f"/api/events/{event.id}/flyer", headers=other_token)

    assert response.status_code == 403


# --- Seguridad: un flyer pendiente nunca sale en una respuesta pública ---


async def test_event_detail_public_never_exposes_pending_flyer(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location
):
    event = _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        flyer_pending_url="https://cdn.example/pending.jpg",
        flyer_status=FlyerStatus.pending,
    )

    response = await client.get(f"/api/events/{event.id}")

    assert response.status_code == 200
    body = response.json()
    assert "flyer_pending_url" not in body or body["flyer_pending_url"] is None
    assert body.get("flyer_status") is None


async def test_event_list_public_never_exposes_pending_flyer_field(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location
):
    _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        date=date(2099, 1, 1),
        flyer_pending_url="https://cdn.example/pending.jpg",
        flyer_status=FlyerStatus.pending,
    )

    response = await client.get("/api/events")

    assert response.status_code == 200
    assert "flyer_pending_url" not in response.json()[0]


async def test_event_detail_owner_sees_pending_flyer(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, user_token_headers
):
    event = _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        flyer_pending_url="https://cdn.example/pending.jpg",
        flyer_status=FlyerStatus.pending,
    )

    response = await client.get(f"/api/events/{event.id}", headers=user_token_headers)

    assert response.status_code == 200
    body = response.json()
    assert body["flyer_pending_url"] == "https://cdn.example/pending.jpg"
    assert body["flyer_status"] == "pending"


async def test_event_detail_admin_sees_pending_flyer(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, admin_token_headers
):
    event = _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        flyer_pending_url="https://cdn.example/pending.jpg",
        flyer_status=FlyerStatus.pending,
    )

    response = await client.get(f"/api/events/{event.id}", headers=admin_token_headers)

    assert response.status_code == 200
    assert response.json()["flyer_pending_url"] == "https://cdn.example/pending.jpg"


async def test_event_detail_includes_approved_flyer_url(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location
):
    event = _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        flyer_url="https://cdn.example/flyer.jpg",
    )

    response = await client.get(f"/api/events/{event.id}")

    assert response.status_code == 200
    body = response.json()
    assert body["flyer_url"] == "https://cdn.example/flyer.jpg"


# --- Moderación admin: listar/aprobar/rechazar ---


async def test_admin_lists_pending_flyers(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, admin_token_headers
):
    pending = _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        title="Con flyer pendiente",
        flyer_pending_url="https://cdn.example/pending.jpg",
        flyer_status=FlyerStatus.pending,
    )
    _make_event(session, city=city, organizer=organizer, location=location, title="Sin flyer")

    response = await client.get("/api/admin/events/flyers/pending", headers=admin_token_headers)

    assert response.status_code == 200
    body = response.json()
    assert [e["id"] for e in body] == [str(pending.id)]


async def test_admin_lists_pending_flyers_requires_admin(
    client: AsyncClient, user_token_headers
):
    response = await client.get("/api/admin/events/flyers/pending", headers=user_token_headers)

    assert response.status_code == 403


async def test_admin_approves_pending_flyer(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, admin_token_headers
):
    event = _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        flyer_pending_url="https://cdn.example/pending.jpg",
        flyer_status=FlyerStatus.pending,
    )

    response = await client.post(f"/api/admin/events/{event.id}/flyer/approve", headers=admin_token_headers)

    assert response.status_code == 200
    body = response.json()
    assert body["flyer_url"] == "https://cdn.example/pending.jpg"
    assert body["flyer_pending_url"] is None
    assert body["flyer_status"] == "approved"


async def test_admin_approve_requires_admin(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, user_token_headers
):
    event = _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        flyer_pending_url="https://cdn.example/pending.jpg",
        flyer_status=FlyerStatus.pending,
    )

    response = await client.post(f"/api/admin/events/{event.id}/flyer/approve", headers=user_token_headers)

    assert response.status_code == 403


async def test_admin_approve_without_pending_flyer_returns_422(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, admin_token_headers
):
    event = _make_event(session, city=city, organizer=organizer, location=location)

    response = await client.post(f"/api/admin/events/{event.id}/flyer/approve", headers=admin_token_headers)

    assert response.status_code == 422


async def test_admin_approve_unknown_event_returns_404(client: AsyncClient, admin_token_headers):
    response = await client.post(f"/api/admin/events/{uuid.uuid4()}/flyer/approve", headers=admin_token_headers)

    assert response.status_code == 404


async def test_admin_rejects_pending_flyer_with_reason(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, admin_token_headers
):
    event = _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        flyer_pending_url="https://cdn.example/pending.jpg",
        flyer_status=FlyerStatus.pending,
    )

    response = await client.post(
        f"/api/admin/events/{event.id}/flyer/reject",
        json={"reason": "Imagen borrosa"},
        headers=admin_token_headers,
    )

    assert response.status_code == 200
    body = response.json()
    assert body["flyer_pending_url"] is None
    assert body["flyer_status"] == "rejected"
    assert body["flyer_rejection_reason"] == "Imagen borrosa"


async def test_admin_rejects_pending_flyer_without_reason(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, admin_token_headers
):
    event = _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        flyer_pending_url="https://cdn.example/pending.jpg",
        flyer_status=FlyerStatus.pending,
    )

    response = await client.post(
        f"/api/admin/events/{event.id}/flyer/reject", json={}, headers=admin_token_headers
    )

    assert response.status_code == 200
    assert response.json()["flyer_rejection_reason"] is None


async def test_admin_reject_requires_admin(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, user_token_headers
):
    event = _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        flyer_pending_url="https://cdn.example/pending.jpg",
        flyer_status=FlyerStatus.pending,
    )

    response = await client.post(
        f"/api/admin/events/{event.id}/flyer/reject", json={}, headers=user_token_headers
    )

    assert response.status_code == 403


async def test_admin_reject_without_pending_flyer_returns_422(
    client: AsyncClient, session: Session, city: City, organizer: User, location: Location, admin_token_headers
):
    event = _make_event(session, city=city, organizer=organizer, location=location)

    response = await client.post(
        f"/api/admin/events/{event.id}/flyer/reject", json={}, headers=admin_token_headers
    )

    assert response.status_code == 422


# --- Resiliencia: un fallo de Resend no rompe la subida ---


async def test_upload_flyer_succeeds_even_if_admin_notification_email_fails(
    client: AsyncClient,
    session: Session,
    city: City,
    organizer: User,
    location: Location,
    user_token_headers,
    tmp_path,
    monkeypatch,
):
    from app.core import email as email_module
    from app.core.config import settings

    monkeypatch.setattr(settings, "resend_api_key", "re_test_key")

    def boom(payload):
        raise RuntimeError("Resend caído")

    monkeypatch.setattr(email_module.resend.Emails, "send", boom)

    event = _make_event(session, city=city, organizer=organizer, location=location)

    with patch("app.core.storage._UPLOADS_DIR", tmp_path):
        response = await client.post(
            f"/api/events/{event.id}/flyer", files=_png_file(), headers=user_token_headers
        )

    assert response.status_code == 200
    assert response.json()["flyer_status"] == "pending"
