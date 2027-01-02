from datetime import date, datetime, time, timedelta, timezone
from uuid import uuid4

import pytest
from sqlmodel import Session, select

from app.core.security import hash_password
from app.models import City, Event, EventCategory, EventMoment, EventStatus, Location, PlanType, TicketType, User
from app.schemas.event import EventUpdate
from app.schemas.location import LocationCreate
from app.services.event_service import (
    create_event,
    delete_event,
    get_event_detail,
    get_events_for_organizer,
    is_event_currently_visible,
    list_admin_events,
    list_public_events,
    update_event,
    update_event_status,
)

TODAY = date(2026, 1, 15)


def _make_event(
    session: Session,
    *,
    city: City,
    organizer: User,
    location: Location,
    title: str,
    plan: PlanType = PlanType.gratis,
    status: EventStatus = EventStatus.approved,
    is_active: bool = True,
    is_featured: bool = False,
    category: str = "musica",
    event_date: date = TODAY,
    event_date_end: date | None = None,
    created_at: datetime | None = None,
    event_time: time = time(21, 0),
    event_time_end: time = time(23, 0),
) -> Event:
    event = Event(
        city_id=city.id,
        organizer_id=organizer.id,
        location_id=location.id,
        title=title,
        date=event_date,
        time=event_time,
        time_end=event_time_end,
        date_end=event_date_end,
        status=status,
        plan=plan,
        is_active=is_active,
        is_featured=is_featured,
        created_at=created_at or datetime.now(timezone.utc),
    )
    session.add(event)
    session.commit()
    session.refresh(event)
    session.add(EventCategory(event_id=event.id, category=category))
    session.commit()
    session.refresh(event)
    return event


def test_plan_no_longer_affects_order(session, city, organizer, location):
    """Etapa "publicación libre" saca la jerarquía por plan que existía en
    la Etapa 11c — el orden público es solo por fecha/hora. Un evento
    gratis más temprano va antes que uno pro más tarde, aunque antes el
    plan hubiera invertido ese orden."""
    _make_event(
        session, city=city, organizer=organizer, location=location, title="gratis-temprano",
        plan=PlanType.gratis, event_time=time(18, 0),
    )
    _make_event(
        session, city=city, organizer=organizer, location=location, title="pro-tarde",
        plan=PlanType.pro, event_time=time(22, 0),
    )
    _make_event(
        session, city=city, organizer=organizer, location=location, title="dest-media",
        plan=PlanType.dest, event_time=time(20, 0),
    )

    result = list_public_events(session, today=TODAY)

    assert [e.title for e in result] == ["gratis-temprano", "dest-media", "pro-tarde"]


def test_is_featured_does_not_affect_order(session, city, organizer, location):
    """Etapa 11c: is_featured ya no afecta el orden del listado público —
    un evento con is_featured=True no salta al frente, sigue ordenado solo
    por fecha/hora como cualquier otro."""
    _make_event(
        session, city=city, organizer=organizer, location=location, title="temprano-no-featured",
        is_featured=False, event_date=TODAY,
    )
    _make_event(
        session, city=city, organizer=organizer, location=location, title="medio-featured",
        is_featured=True, event_date=TODAY + timedelta(days=1),
    )
    _make_event(
        session, city=city, organizer=organizer, location=location, title="tarde-not-featured",
        is_featured=False, event_date=TODAY + timedelta(days=5),
    )

    result = list_public_events(session, today=TODAY)

    assert [e.title for e in result] == ["temprano-no-featured", "medio-featured", "tarde-not-featured"]


def test_orders_by_date_asc_then_time_asc(session, city, organizer, location):
    """date ASC (más próximo primero) y, a igual fecha, time ASC (más
    temprano primero) — único criterio de orden desde "publicación libre"
    (antes "dentro del mismo plan", Etapa 11c)."""
    _make_event(
        session, city=city, organizer=organizer, location=location, title="mas-lejano",
        plan=PlanType.dest, event_date=TODAY + timedelta(days=10), event_time=time(20, 0),
    )
    _make_event(
        session, city=city, organizer=organizer, location=location, title="hoy-tarde",
        plan=PlanType.dest, event_date=TODAY, event_time=time(22, 0),
    )
    _make_event(
        session, city=city, organizer=organizer, location=location, title="hoy-temprano",
        plan=PlanType.dest, event_date=TODAY, event_time=time(18, 0),
    )

    result = list_public_events(session, today=TODAY)

    assert [e.title for e in result] == ["hoy-temprano", "hoy-tarde", "mas-lejano"]


def test_orders_nocturnal_event_after_earlier_event_same_business_day(session, city, organizer, location):
    """Un evento de las 22:00 ART (01:00 UTC) tiene que ordenarse DESPUÉS
    de uno de las 20:00 ART (23:00 UTC) del mismo día de negocio — sin
    `_LOCAL_TIME_RANK`, comparar `Event.time` (UTC) crudo pondría el de
    22:00 primero (01:00 < 23:00). Ver event_service._LOCAL_TIME_RANK."""
    _make_event(
        session, city=city, organizer=organizer, location=location, title="22hs-art",
        event_date=TODAY, event_time=time(1, 0),  # 22:00 ART == 01:00 UTC
    )
    _make_event(
        session, city=city, organizer=organizer, location=location, title="20hs-art",
        event_date=TODAY, event_time=time(23, 0),  # 20:00 ART == 23:00 UTC
    )

    result = list_public_events(session, today=TODAY)

    assert [e.title for e in result] == ["20hs-art", "22hs-art"]


def test_ordering_is_kept_when_filters_are_active(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="early", event_time=time(18, 0), category="musica")
    _make_event(session, city=city, organizer=organizer, location=location, title="late", event_time=time(22, 0), category="musica")
    _make_event(session, city=city, organizer=organizer, location=location, title="mid", event_time=time(20, 0), category="musica")
    _make_event(session, city=city, organizer=organizer, location=location, title="other-category", category="teatro")

    result = list_public_events(session, today=TODAY, categories=["musica"])

    assert [e.title for e in result] == ["early", "mid", "late"]


def test_excludes_non_approved_events(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="pending", status=EventStatus.pending)
    _make_event(session, city=city, organizer=organizer, location=location, title="rejected", status=EventStatus.rejected)
    _make_event(session, city=city, organizer=organizer, location=location, title="approved", status=EventStatus.approved)

    result = list_public_events(session, today=TODAY)

    assert [e.title for e in result] == ["approved"]


def test_excludes_inactive_events(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="inactive", is_active=False)
    _make_event(session, city=city, organizer=organizer, location=location, title="active", is_active=True)

    result = list_public_events(session, today=TODAY)

    assert [e.title for e in result] == ["active"]


def test_excludes_past_events(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="past", event_date=TODAY - timedelta(days=1))
    _make_event(session, city=city, organizer=organizer, location=location, title="today", event_date=TODAY)
    _make_event(session, city=city, organizer=organizer, location=location, title="future", event_date=TODAY + timedelta(days=5))

    result = list_public_events(session, today=TODAY)

    assert {e.title for e in result} == {"today", "future"}


def test_filters_by_city_id(session, organizer, location):
    city_a = City(name="General Roca", province="Río Negro", is_active=True)
    city_b = City(name="Cipolletti", province="Río Negro", is_active=True)
    session.add(city_a)
    session.add(city_b)
    session.commit()
    session.refresh(city_a)
    session.refresh(city_b)

    _make_event(session, city=city_a, organizer=organizer, location=location, title="roca-event")
    _make_event(session, city=city_b, organizer=organizer, location=location, title="cipo-event")

    result = list_public_events(session, city_ids=[city_b.id], today=TODAY)

    assert [e.title for e in result] == ["cipo-event"]


def test_filters_by_category(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="musica-event", category="musica")
    _make_event(session, city=city, organizer=organizer, location=location, title="teatro-event", category="teatro")

    result = list_public_events(session, categories=["teatro"], today=TODAY)

    assert [e.title for e in result] == ["teatro-event"]


def test_filters_by_multiple_categories_is_or(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="musica-event", category="musica")
    _make_event(session, city=city, organizer=organizer, location=location, title="teatro-event", category="teatro")
    _make_event(session, city=city, organizer=organizer, location=location, title="feria-event", category="feria")

    result = list_public_events(session, categories=["musica", "teatro"], today=TODAY)

    assert {e.title for e in result} == {"musica-event", "teatro-event"}


def _add_moments(session: Session, event: Event, moments: list[str]) -> None:
    for moment in moments:
        session.add(EventMoment(event_id=event.id, moment=moment))
    session.commit()


def test_filters_by_moment_diurno_excludes_only_nocturno(session, city, organizer, location):
    diurno_event = _make_event(session, city=city, organizer=organizer, location=location, title="diurno-event")
    nocturno_event = _make_event(session, city=city, organizer=organizer, location=location, title="nocturno-event")
    _add_moments(session, diurno_event, ["diurno"])
    _add_moments(session, nocturno_event, ["nocturno"])

    result = list_public_events(session, moment="diurno", today=TODAY)

    assert [e.title for e in result] == ["diurno-event"]


def test_filters_by_moment_nocturno_includes_dual_events(session, city, organizer, location):
    dual_event = _make_event(session, city=city, organizer=organizer, location=location, title="dual-event")
    diurno_event = _make_event(session, city=city, organizer=organizer, location=location, title="diurno-event")
    _add_moments(session, dual_event, ["diurno", "nocturno"])
    _add_moments(session, diurno_event, ["diurno"])

    result = list_public_events(session, moment="nocturno", today=TODAY)

    assert [e.title for e in result] == ["dual-event"]


def test_filters_by_date_range(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="near", event_date=TODAY + timedelta(days=1))
    _make_event(session, city=city, organizer=organizer, location=location, title="far", event_date=TODAY + timedelta(days=30))

    result = list_public_events(
        session,
        date_from=TODAY,
        date_to=TODAY + timedelta(days=5),
        today=TODAY,
    )

    assert [e.title for e in result] == ["near"]


def test_filters_by_search(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="Noche de Rock")
    _make_event(session, city=city, organizer=organizer, location=location, title="Feria de Artesanos")

    result = list_public_events(session, search="rock", today=TODAY)

    assert [e.title for e in result] == ["Noche de Rock"]


def test_returns_empty_list_when_no_matches(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="musica-event", category="musica")

    result = list_public_events(session, categories=["teatro"], today=TODAY)

    assert result == []


def _create_event_kwargs(*, city: City | None, **overrides) -> dict:
    defaults = dict(
        title="Show en el bar",
        description="Un show",
        event_date=date.today() + timedelta(days=10),
        event_time=time(21, 0),
        time_end=time(23, 0),
        categories=["musica"],
    )
    if city is not None:
        defaults["location_data"] = LocationCreate(
            name="El Tinglado Bar", address="Av. Roca 1240", city_id=city.id
        )
    defaults.update(overrides)
    return defaults


def test_create_event_sets_status_approved_and_derives_city(session, city, organizer):
    """Etapa "publicación libre": el evento se publica de inmediato, sin
    pasar por pending (ver a_revisar.md)."""
    event = create_event(session, user_id=organizer.id, **_create_event_kwargs(city=city))

    assert event.status == EventStatus.approved
    assert event.organizer_id == organizer.id
    assert event.city_id == city.id
    assert event.location.name == "El Tinglado Bar"
    assert event.location.is_public is False


def test_create_event_with_existing_location_id(session, city, organizer, location):
    event = create_event(
        session,
        user_id=organizer.id,
        **_create_event_kwargs(city=city, location_data=None, location_id=location.id),
    )

    assert event.location_id == location.id


def test_create_event_raises_when_no_location_given(session, organizer):
    with pytest.raises(ValueError):
        create_event(
            session,
            user_id=organizer.id,
            **_create_event_kwargs(city=None, location_data=None, location_id=None),
        )


def test_create_event_computes_moment_from_argentina_time_not_utc(session, city, organizer):
    """`time` se guarda en UTC. 23:00 UTC == 20:00 ART (nocturno) — si el
    cálculo de momento no convirtiera a hora Argentina, clasificaría este
    evento como diurno por error."""
    event = create_event(
        session,
        user_id=organizer.id,
        **_create_event_kwargs(city=city, event_time=time(23, 0), time_end=time(23, 30)),
    )

    moments = session.exec(select(EventMoment).where(EventMoment.event_id == event.id)).all()
    assert [m.moment for m in moments] == ["nocturno"]


def test_create_event_raises_for_unknown_organizer(session):
    with pytest.raises(LookupError):
        create_event(session, user_id=uuid4(), **_create_event_kwargs(city=None))


def test_create_event_raises_when_organizer_has_no_city(session):
    organizer = User(
        email="sin-ciudad@sesale.com.ar",
        hashed_password=hash_password("Password123!"),
        full_name="Sin Ciudad",
        public_name="Sin Ciudad",
    )
    session.add(organizer)
    session.commit()
    session.refresh(organizer)

    with pytest.raises(ValueError, match="Elegí la ciudad del evento"):
        create_event(session, user_id=organizer.id, **_create_event_kwargs(city=None))


def test_create_event_uses_explicit_city_when_organizer_has_no_city(session, city):
    """Fix "El organizador no tiene ciudad asignada": la ciudad del evento
    viene del formulario — la del organizador es solo el fallback."""
    organizer = User(
        email="sin-ciudad@sesale.com.ar",
        hashed_password=hash_password("Password123!"),
        full_name="Sin Ciudad",
        public_name="Sin Ciudad",
    )
    session.add(organizer)
    session.commit()
    session.refresh(organizer)

    event = create_event(session, user_id=organizer.id, city_id=city.id, **_create_event_kwargs(city=city))

    assert event.city_id == city.id
    assert event.organizer_id == organizer.id


def test_get_events_for_organizer_groups_by_status(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="p", status=EventStatus.pending)
    _make_event(session, city=city, organizer=organizer, location=location, title="a", status=EventStatus.approved)
    _make_event(session, city=city, organizer=organizer, location=location, title="r", status=EventStatus.rejected)

    other_organizer = User(
        email="otro@sesale.com.ar",
        hashed_password=hash_password("Password123!"),
        full_name="Otro",
        public_name="Otro",
        city_id=city.id,
    )
    session.add(other_organizer)
    session.commit()
    session.refresh(other_organizer)
    _make_event(session, city=city, organizer=other_organizer, location=location, title="ajeno")

    grouped = get_events_for_organizer(session, organizer.id)

    assert [e.title for e in grouped[EventStatus.pending]] == ["p"]
    assert [e.title for e in grouped[EventStatus.approved]] == ["a"]
    assert [e.title for e in grouped[EventStatus.rejected]] == ["r"]


def test_get_events_for_organizer_approved_orders_by_date_asc(session, city, organizer, location):
    """Etapa 11c: dentro de approved, date ASC (más próximo primero) —
    pending/rejected siguen ordenados por created_at DESC (sin cambios)."""
    _make_event(
        session, city=city, organizer=organizer, location=location, title="approved-lejano",
        status=EventStatus.approved, event_date=TODAY + timedelta(days=10),
    )
    _make_event(
        session, city=city, organizer=organizer, location=location, title="approved-proximo",
        status=EventStatus.approved, event_date=TODAY,
    )
    older = datetime(2026, 1, 1, tzinfo=timezone.utc)
    newer = datetime(2026, 1, 10, tzinfo=timezone.utc)
    _make_event(
        session, city=city, organizer=organizer, location=location, title="pending-viejo",
        status=EventStatus.pending, created_at=older,
    )
    _make_event(
        session, city=city, organizer=organizer, location=location, title="pending-nuevo",
        status=EventStatus.pending, created_at=newer,
    )

    grouped = get_events_for_organizer(session, organizer.id)

    assert [e.title for e in grouped[EventStatus.approved]] == ["approved-proximo", "approved-lejano"]
    assert [e.title for e in grouped[EventStatus.pending]] == ["pending-nuevo", "pending-viejo"]


def test_get_events_for_organizer_empty_groups_when_no_events(session, organizer):
    grouped = get_events_for_organizer(session, organizer.id)

    assert grouped[EventStatus.pending] == []
    assert grouped[EventStatus.approved] == []
    assert grouped[EventStatus.rejected] == []


def test_update_event_status_approves_event(session, city, organizer, location):
    event = _make_event(session, city=city, organizer=organizer, location=location, title="p", status=EventStatus.pending)

    updated = update_event_status(session, event.id, EventStatus.approved)

    assert updated.status == EventStatus.approved


def test_update_event_status_raises_for_unknown_event(session):
    with pytest.raises(LookupError):
        update_event_status(session, uuid4(), EventStatus.approved)


def test_get_event_detail_returns_approved_event_for_anonymous(session, city, organizer, location):
    event = _make_event(session, city=city, organizer=organizer, location=location, title="p", status=EventStatus.approved)

    result = get_event_detail(session, event.id, None)

    assert result.id == event.id
    assert result.organizer.public_name == organizer.public_name
    assert result.city.name == city.name


def test_get_event_detail_raises_for_pending_and_anonymous(session, city, organizer, location):
    event = _make_event(session, city=city, organizer=organizer, location=location, title="p", status=EventStatus.pending)

    with pytest.raises(LookupError):
        get_event_detail(session, event.id, None)


def test_get_event_detail_allows_owner_to_see_pending(session, city, organizer, location):
    event = _make_event(session, city=city, organizer=organizer, location=location, title="p", status=EventStatus.pending)

    result = get_event_detail(session, event.id, organizer)

    assert result.id == event.id


def test_get_event_detail_raises_for_other_user_on_pending(session, city, organizer, location):
    event = _make_event(session, city=city, organizer=organizer, location=location, title="p", status=EventStatus.pending)
    other = User(
        email="otro@sesale.com.ar",
        hashed_password=hash_password("Password123!"),
        full_name="Otro",
        public_name="Otro",
        city_id=city.id,
    )
    session.add(other)
    session.commit()
    session.refresh(other)

    with pytest.raises(LookupError):
        get_event_detail(session, event.id, other)


def test_get_event_detail_raises_for_unknown_event(session):
    with pytest.raises(LookupError):
        get_event_detail(session, uuid4(), None)


def test_update_event_by_owner_keeps_status_approved(session, city, organizer, location):
    """Etapa "publicación libre" (decisión 4, ver a_revisar.md): editar ya
    no resetea el evento a pending — antes (Etapa 10b-2) sí lo hacía para
    cualquier campo salvo un PUT que solo trajera is_active."""
    event = _make_event(session, city=city, organizer=organizer, location=location, title="p", status=EventStatus.approved)

    updated = update_event(session, event.id, organizer, EventUpdate(title="Nuevo título"))

    assert updated.title == "Nuevo título"
    assert updated.status == EventStatus.approved


def test_update_event_by_admin_keeps_status(session, city, organizer, location):
    event = _make_event(session, city=city, organizer=organizer, location=location, title="p", status=EventStatus.approved)
    admin = User(
        email="admin@sesale.com.ar",
        hashed_password=hash_password("AdminPass123!"),
        role="admin",
        full_name="Admin",
        public_name="Admin",
        city_id=city.id,
    )
    session.add(admin)
    session.commit()
    session.refresh(admin)

    updated = update_event(session, event.id, admin, EventUpdate(title="Editado admin"))

    assert updated.title == "Editado admin"
    assert updated.status == EventStatus.approved


def test_update_event_by_other_user_raises_permission_error(session, city, organizer, location):
    event = _make_event(session, city=city, organizer=organizer, location=location, title="p")
    other = User(
        email="otro@sesale.com.ar",
        hashed_password=hash_password("Password123!"),
        full_name="Otro",
        public_name="Otro",
        city_id=city.id,
    )
    session.add(other)
    session.commit()
    session.refresh(other)

    with pytest.raises(PermissionError):
        update_event(session, event.id, other, EventUpdate(title="Hackeado"))


def test_update_event_raises_for_unknown_event(session, organizer):
    with pytest.raises(LookupError):
        update_event(session, uuid4(), organizer, EventUpdate(title="X"))


def test_create_event_with_organizer_id_by_admin_uses_that_organizer(session, city, organizer, admin):
    event = create_event(
        session,
        user_id=admin.id,
        title="Cargado por admin",
        description=None,
        event_date=TODAY + timedelta(days=10),
        event_time=time(21, 0),
        time_end=time(23, 0),
        categories=["musica"],
        location_data=LocationCreate(name="Nuevo lugar", address="Calle Falsa 123", city_id=city.id),
        organizer_id=organizer.id,
        is_admin=True,
    )

    assert event.organizer_id == organizer.id


def test_create_event_ignores_organizer_id_for_non_admin(session, city, organizer, admin):
    event = create_event(
        session,
        user_id=organizer.id,
        title="Evento propio",
        description=None,
        event_date=TODAY + timedelta(days=10),
        event_time=time(21, 0),
        time_end=time(23, 0),
        categories=["musica"],
        location_data=LocationCreate(name="Nuevo lugar", address="Calle Falsa 123", city_id=city.id),
        organizer_id=admin.id,
        is_admin=False,
    )

    assert event.organizer_id == organizer.id


def test_delete_event_by_owner_soft_deletes(session, city, organizer, location):
    event = _make_event(session, city=city, organizer=organizer, location=location, title="a-borrar")

    deleted = delete_event(session, event.id, organizer)

    assert deleted.is_active is False


def test_delete_event_by_admin_soft_deletes(session, city, organizer, location, admin):
    event = _make_event(session, city=city, organizer=organizer, location=location, title="a-borrar")

    deleted = delete_event(session, event.id, admin)

    assert deleted.is_active is False


def test_delete_event_by_other_user_raises_permission_error(session, city, organizer, location):
    other = User(
        email="otro-delete@sesale.com.ar",
        hashed_password=hash_password("Password123!"),
        full_name="Otro",
        public_name="Otro",
        city_id=city.id,
    )
    session.add(other)
    session.commit()
    session.refresh(other)

    event = _make_event(session, city=city, organizer=organizer, location=location, title="a-borrar")

    with pytest.raises(PermissionError):
        delete_event(session, event.id, other)


def test_delete_event_raises_for_unknown_event(session, organizer):
    with pytest.raises(LookupError):
        delete_event(session, uuid4(), organizer)


def test_list_admin_events_returns_all_statuses(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="p", status=EventStatus.pending)
    _make_event(session, city=city, organizer=organizer, location=location, title="a", status=EventStatus.approved)
    _make_event(session, city=city, organizer=organizer, location=location, title="r", status=EventStatus.rejected)

    events = list_admin_events(session)

    assert {e.title for e in events} == {"p", "a", "r"}


def test_list_admin_events_orders_pending_first(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="approved-1", status=EventStatus.approved)
    _make_event(session, city=city, organizer=organizer, location=location, title="pending-1", status=EventStatus.pending)

    events = list_admin_events(session)

    assert events[0].title == "pending-1"


def test_list_admin_events_filters_by_status(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="p", status=EventStatus.pending)
    _make_event(session, city=city, organizer=organizer, location=location, title="a", status=EventStatus.approved)

    events = list_admin_events(session, status=EventStatus.pending)

    assert {e.title for e in events} == {"p"}


def test_list_admin_events_includes_inactive(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="inactivo", is_active=False)

    events = list_admin_events(session)

    assert any(e.title == "inactivo" for e in events)


# Etapa 10b — is_event_currently_visible() (usa date_end) y su uso en list_public_events


NOW = datetime(2026, 3, 15, 12, 0, tzinfo=timezone.utc)


def test_is_event_currently_visible_future_event_is_true():
    assert is_event_currently_visible(date(2026, 3, 20), time(3, 0), date(2026, 3, 20), time(21, 0), NOW) is True


def test_is_event_currently_visible_today_not_ended_yet_is_true():
    assert is_event_currently_visible(date(2026, 3, 15), time(3, 0), date(2026, 3, 15), time(23, 0), NOW) is True


def test_is_event_currently_visible_today_already_ended_is_false():
    """Cambio de comportamiento real respecto a la Etapa 10a (ver
    a_revisar.md): antes cualquier evento de HOY quedaba visible todo el
    día sin importar la hora; ahora desaparece del listado apenas termina,
    sea hoy o cualquier otro día."""
    assert is_event_currently_visible(date(2026, 3, 15), time(3, 0), date(2026, 3, 15), time(10, 0), NOW) is False


def test_is_event_currently_visible_crossmidnight_still_ongoing_is_true():
    """Empezó ayer (14/03) y termina hoy (15/03) a las 13:00 UTC — son las
    12:00 UTC, todavía en curso."""
    assert is_event_currently_visible(date(2026, 3, 14), time(3, 0), date(2026, 3, 15), time(13, 0), NOW) is True


def test_is_event_currently_visible_crossmidnight_already_ended_is_false():
    later = datetime(2026, 3, 15, 13, 1, tzinfo=timezone.utc)
    assert is_event_currently_visible(date(2026, 3, 14), time(3, 0), date(2026, 3, 15), time(13, 0), later) is False


def test_is_event_currently_visible_multiday_event_stays_visible_days_after_it_started():
    """Un evento de varios días (ej. un festival) sigue visible mientras no
    llegue a su date_end, sin importar cuánto empezó en el pasado."""
    assert is_event_currently_visible(date(2026, 3, 1), time(3, 0), date(2026, 3, 20), time(23, 0), NOW) is True


def test_is_event_currently_visible_multiday_event_ends_after_date_end_time_end():
    later = datetime(2026, 3, 20, 23, 1, tzinfo=timezone.utc)
    assert is_event_currently_visible(date(2026, 3, 1), time(3, 0), date(2026, 3, 20), time(23, 0), later) is False


def test_is_event_currently_visible_null_date_end_falls_back_to_event_date():
    """date_end=None (filas de antes de la Etapa 10b) se trata como el
    mismo día que event_date."""
    assert is_event_currently_visible(date(2026, 3, 15), time(3, 0), None, time(23, 0), NOW) is True
    assert is_event_currently_visible(date(2026, 3, 15), time(3, 0), None, time(10, 0), NOW) is False


def test_list_public_events_includes_crossmidnight_event_still_ongoing(session, city, organizer, location):
    _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        title="fiesta-de-anoche",
        event_date=date(2026, 3, 14),
        event_date_end=date(2026, 3, 15),
        event_time=time(22, 0),
        event_time_end=time(13, 0),
    )

    result = list_public_events(session, now=NOW)

    assert [e.title for e in result] == ["fiesta-de-anoche"]


def test_list_public_events_excludes_crossmidnight_event_once_ended(session, city, organizer, location):
    _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        title="fiesta-de-anoche",
        event_date=date(2026, 3, 14),
        event_date_end=date(2026, 3, 15),
        event_time=time(22, 0),
        event_time_end=time(13, 0),
    )

    later = datetime(2026, 3, 15, 13, 1, tzinfo=timezone.utc)
    result = list_public_events(session, now=later)

    assert result == []


def test_list_public_events_includes_multiday_event_started_days_ago(session, city, organizer, location):
    """Etapa 10b: un evento de varios días (date_end bien posterior a date)
    sigue visible aunque haya empezado hace más de un día — el filtro SQL
    de list_public_events compara contra date_end, no contra date."""
    _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        title="festival-de-varios-dias",
        event_date=date(2026, 3, 1),
        event_date_end=date(2026, 3, 20),
        event_time=time(10, 0),
        event_time_end=time(23, 0),
    )

    result = list_public_events(session, now=NOW)

    assert [e.title for e in result] == ["festival-de-varios-dias"]


def test_list_public_events_excludes_todays_event_already_ended(session, city, organizer, location):
    """Cambio de comportamiento de la Etapa 10b (ver a_revisar.md): un
    evento de hoy cuyo horario ya pasó deja de listarse."""
    _make_event(
        session,
        city=city,
        organizer=organizer,
        location=location,
        title="ya-termino-hoy",
        event_date=date(2026, 3, 15),
        event_date_end=date(2026, 3, 15),
        event_time=time(8, 0),
        event_time_end=time(10, 0),
    )

    result = list_public_events(session, now=NOW)

    assert result == []


# ─── Etapa 12b — búsqueda ampliada y filtro ticket_type ──────────────────

def _set_ticket_type(session: Session, event: Event, ticket_type: TicketType) -> None:
    event.ticket_type = ticket_type
    session.add(event)
    session.commit()


def test_search_matches_location_name(session, city, organizer, location):
    munich = Location(name="Resto Bar Munich", address="Calle 9", city_id=city.id)
    session.add(munich)
    session.commit()
    session.refresh(munich)

    _make_event(session, city=city, organizer=organizer, location=munich, title="Show sin match en titulo")
    _make_event(session, city=city, organizer=organizer, location=location, title="Otro evento")

    result = list_public_events(session, today=TODAY, search="munich")

    assert [e.title for e in result] == ["Show sin match en titulo"]


def test_search_matches_category(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="Evento de musica", category="musica")
    _make_event(session, city=city, organizer=organizer, location=location, title="Evento de teatro", category="teatro")

    result = list_public_events(session, today=TODAY, search="musica")

    titles = {e.title for e in result}
    assert "Evento de musica" in titles
    assert "Evento de teatro" not in titles


def test_search_matches_description(session, city, organizer, location):
    ev = _make_event(session, city=city, organizer=organizer, location=location, title="Titulo neutro")
    ev.description = "Una noche con la mejor cumbia del valle"
    session.add(ev)
    session.commit()

    result = list_public_events(session, today=TODAY, search="cumbia")

    assert [e.title for e in result] == ["Titulo neutro"]


def test_search_multi_category_event_not_duplicated(session, city, organizer, location):
    ev = _make_event(session, city=city, organizer=organizer, location=location, title="Multi cat", category="musica")
    session.add(EventCategory(event_id=ev.id, category="fiesta"))
    session.add(EventCategory(event_id=ev.id, category="dj"))
    session.commit()

    result = list_public_events(session, today=TODAY, search="Multi cat")

    assert len(result) == 1


def test_search_shorter_than_min_length_is_ignored(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="Noche de Rock")
    _make_event(session, city=city, organizer=organizer, location=location, title="Feria de Artesanos")

    # "ro" (y "  ro  ", que con strip queda en 2) no filtra: devuelve el listado completo.
    for search in ("ro", "  ro  "):
        result = list_public_events(session, today=TODAY, search=search)
        assert {e.title for e in result} == {"Noche de Rock", "Feria de Artesanos"}


def test_search_strips_whitespace(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="Noche de Rock")
    _make_event(session, city=city, organizer=organizer, location=location, title="Feria de Artesanos")

    result = list_public_events(session, today=TODAY, search="  rock  ")

    assert [e.title for e in result] == ["Noche de Rock"]


def test_search_treats_like_wildcards_literally(session, city, organizer, location):
    _make_event(session, city=city, organizer=organizer, location=location, title="Noche de Rock")
    _make_event(session, city=city, organizer=organizer, location=location, title="Promo 100% gratis")

    assert list_public_events(session, today=TODAY, search="%%%") == []
    assert list_public_events(session, today=TODAY, search="___") == []
    assert [e.title for e in list_public_events(session, today=TODAY, search="00%")] == ["Promo 100% gratis"]


def test_search_results_are_limited(session, city, organizer, location, monkeypatch):
    monkeypatch.setattr("app.services.event_service.SEARCH_RESULT_LIMIT", 2)
    for i in range(4):
        _make_event(session, city=city, organizer=organizer, location=location, title=f"Rock {i}")

    assert len(list_public_events(session, today=TODAY, search="rock")) == 2
    # Sin búsqueda el listado no se corta (todavía no hay paginación general).
    assert len(list_public_events(session, today=TODAY)) == 4


def test_filter_ticket_type_gratis(session, city, organizer, location):
    g = _make_event(session, city=city, organizer=organizer, location=location, title="gratis")
    p = _make_event(session, city=city, organizer=organizer, location=location, title="pago")
    a = _make_event(session, city=city, organizer=organizer, location=location, title="anticipo")
    _set_ticket_type(session, g, TicketType.gratis)
    _set_ticket_type(session, p, TicketType.pago)
    _set_ticket_type(session, a, TicketType.anticipo)

    result = list_public_events(session, today=TODAY, ticket_type="gratis")

    assert {e.title for e in result} == {"gratis"}


def test_filter_ticket_type_pago_includes_anticipo(session, city, organizer, location):
    g = _make_event(session, city=city, organizer=organizer, location=location, title="gratis")
    p = _make_event(session, city=city, organizer=organizer, location=location, title="pago")
    a = _make_event(session, city=city, organizer=organizer, location=location, title="anticipo")
    _set_ticket_type(session, g, TicketType.gratis)
    _set_ticket_type(session, p, TicketType.pago)
    _set_ticket_type(session, a, TicketType.anticipo)

    result = list_public_events(session, today=TODAY, ticket_type="pago")

    assert {e.title for e in result} == {"pago", "anticipo"}


def test_filter_ticket_type_none_returns_all(session, city, organizer, location):
    g = _make_event(session, city=city, organizer=organizer, location=location, title="gratis")
    p = _make_event(session, city=city, organizer=organizer, location=location, title="pago")
    _set_ticket_type(session, g, TicketType.gratis)
    _set_ticket_type(session, p, TicketType.pago)

    result = list_public_events(session, today=TODAY)

    assert {e.title for e in result} == {"gratis", "pago"}
