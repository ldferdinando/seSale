from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from sqlalchemy.orm import selectinload
from sqlmodel import Session, select

from app.core.deps import get_current_user, get_session, require_admin
from app.core.email import send_subscription_approved_email, send_subscription_rejected_email
from app.core.expiry import expire_overdue_subscriptions
from app.core.limiter import limiter
from app.core.storage import InvalidFlyerFileError
from app.models.event import Event, EventStatus
from app.models.plan import PlanType
from app.models.subscription import Subscription, SubscriptionStatus
from app.models.user import User
from app.schemas.ad_slot import (
    AdItemAdminRead,
    AdItemCreate,
    AdItemReorderRequest,
    AdItemStatusUpdate,
    AdItemUpdate,
    AdSection,
    AdSlotAdminRead,
    AdSlotUpdate,
)
from app.schemas.category_catalog import CategoryAdminRead, CategoryCreate, CategoryUpdate
from app.schemas.city import CityAdminRead, CityCreate, CitySortOrderUpdate
from app.schemas.event import AdminEventRead, EventRead, FlyerRejectRequest
from app.schemas.gastro_type_catalog import GastroTypeAdminRead, GastroTypeCreate, GastroTypeUpdate
from app.schemas.location import (
    LocationAdminCreate,
    LocationAdminRead,
    LocationAdminUpdate,
    LocationGastroPlanUpdate,
    LocationVerifyUpdate,
)
from app.schemas.plan import PlanPriceAdminRead, PlanPriceCreate, PlanPricingAdminRead
from app.schemas.report import AdminReportRead, ReportStatusUpdate
from app.schemas.site_settings import SiteSettingsAdminRead, SiteSettingsUpdate
from app.schemas.subscription import (
    AdminSubscriptionRead,
    OrganizerSubscriptionRead,
    SubscriptionActivateRequest,
    SubscriptionReviewRequest,
)
from app.schemas.user import AdminUserCreate, UserAdminRead, UserRead
from app.services.ad_service import (
    create_ad_item,
    delete_ad_item,
    list_admin_ad_items,
    list_admin_ad_slots,
    reorder_ad_items,
    toggle_ad_item_status,
    update_ad_item,
    update_ad_slot,
    upload_ad_item_image,
)
from app.services.category_catalog_service import (
    create_category,
    list_admin_categories,
    toggle_category,
    update_category,
)
from app.services.city_service import (
    count_active_future_events,
    create_city,
    delete_city,
    list_all_cities_with_active_event_counts,
    update_city_sort_order,
)
from app.services.event_service import (
    approve_event_flyer,
    list_admin_events,
    list_pending_flyers,
    reject_event_flyer,
    resolve_presentation_group_ids,
)
from app.services.gastro_type_catalog_service import (
    create_gastro_type,
    list_admin_gastro_types,
    toggle_gastro_type,
    update_gastro_type,
)
from app.services.location_service import (
    create_admin_location,
    delete_admin_location,
    delete_gastro_cover,
    delete_location_featured_banner,
    list_admin_locations,
    set_gastro_plan,
    update_admin_location,
    upload_gastro_cover,
    upload_location_featured_banner,
    verify_location,
)
from app.services.payment_service import (
    activate_subscription_manually,
    get_latest_subscriptions_by_event,
    list_priceable_plans_admin,
    review_subscription,
    set_plan_price,
)
from app.services.report_service import get_report_target, list_admin_reports, update_report_status
from app.services.site_settings_service import get_site_settings, update_site_settings
from app.services.user_service import create_user_by_admin, list_users_admin

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])


def _to_admin_subscription_read(sub: Subscription) -> AdminSubscriptionRead:
    return AdminSubscriptionRead(
        id=sub.id,
        plan_id=sub.plan_id,
        plan_name=sub.plan.name,
        plan_type=sub.plan.plan_type,
        status=sub.status,
        payment_method=sub.payment_method,
        starts_at=sub.starts_at,
        expires_at=sub.expires_at,
        amount_paid=sub.amount_paid,
        currency=sub.currency,
        promo_label=sub.plan_price.promo_label if sub.plan_price else None,
        mp_payment_id=sub.mp_payment_id,
        transfer_note=sub.transfer_note,
        reviewed_at=sub.reviewed_at,
        created_at=sub.created_at,
        event_id=sub.event_id,
        event_title=sub.event.title if sub.event else None,
        problem_note=sub.problem_note,
        problem_reported_at=sub.problem_reported_at,
        user_id=sub.user_id,
        user_email=sub.user.email,
        user_public_name=sub.user.public_name,
        notes=sub.notes,
    )


def _to_organizer_subscription_read(subscription: Subscription | None) -> OrganizerSubscriptionRead | None:
    if subscription is None:
        return None
    return OrganizerSubscriptionRead(
        status=subscription.status,
        payment_method=subscription.payment_method,
        plan_name=subscription.plan.name,
        plan_type=subscription.plan.plan_type,
        transfer_note=subscription.transfer_note,
        created_at=subscription.created_at,
        reviewed_at=subscription.reviewed_at,
    )


@router.get("/events", response_model=list[AdminEventRead])
@limiter.limit("30/minute")
def get_admin_events(
    request: Request,
    status_filter: EventStatus | None = Query(default=None, alias="status"),
    city_id: UUID | None = Query(default=None),
    category: str | None = Query(default=None),
    plan: PlanType | None = Query(default=None),
    search: str | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    organizer_id: UUID | None = Query(default=None),
    # Etapa "Duplicar evento": permite al panel traer las otras instancias
    # de un grupo (eventos duplicados entre sí) sin depender de que estén en
    # la página/filtros actuales — ver InstanceBadge en el frontend.
    instance_group_id: UUID | None = Query(default=None),
    include_deleted: bool = Query(default=False),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    session: Session = Depends(get_session),
) -> list[AdminEventRead]:
    events = list_admin_events(
        session,
        status=status_filter,
        city_id=city_id,
        category=category,
        plan=plan,
        search=search,
        date_from=date_from,
        date_to=date_to,
        organizer_id=organizer_id,
        instance_group_id=instance_group_id,
        include_deleted=include_deleted,
        limit=limit,
        offset=offset,
    )
    latest_subscriptions = get_latest_subscriptions_by_event(session, [event.id for event in events])
    # Feature "Duplicar evento": la clave de grupo de la raíz (el evento que
    # nunca se modifica al duplicarse) se calcula al leer, nunca se guarda
    # — ver resolve_presentation_group_ids/duplicate_event.
    group_ids = resolve_presentation_group_ids(session, events)
    return [
        AdminEventRead(
            **EventRead.model_validate(event).model_dump(),
            organizer_public_name=event.organizer.public_name,
            deleted_at=event.deleted_at,
            organizer_subscription=_to_organizer_subscription_read(latest_subscriptions.get(event.id)),
            instance_group_id=group_ids[event.id],
            created_at=event.created_at,
            flyer_pending_url=event.flyer_pending_url,
            flyer_status=event.flyer_status,
            flyer_rejection_reason=event.flyer_rejection_reason,
        )
        for event in events
    ]


def _to_admin_event_read(session: Session, event: Event) -> AdminEventRead:
    latest_subscriptions = get_latest_subscriptions_by_event(session, [event.id])
    group_ids = resolve_presentation_group_ids(session, [event])
    return AdminEventRead(
        **EventRead.model_validate(event).model_dump(),
        organizer_public_name=event.organizer.public_name,
        deleted_at=event.deleted_at,
        organizer_subscription=_to_organizer_subscription_read(latest_subscriptions.get(event.id)),
        instance_group_id=group_ids[event.id],
        created_at=event.created_at,
        flyer_pending_url=event.flyer_pending_url,
        flyer_status=event.flyer_status,
        flyer_rejection_reason=event.flyer_rejection_reason,
    )


@router.get("/events/flyers/pending", response_model=list[AdminEventRead])
def get_admin_pending_flyers(session: Session = Depends(get_session)) -> list[AdminEventRead]:
    """Eventos con un flyer candidato esperando revisión — Etapa
    "publicación libre + moderación de flyers" (ver a_revisar.md)."""
    events = list_pending_flyers(session)
    latest_subscriptions = get_latest_subscriptions_by_event(session, [event.id for event in events])
    group_ids = resolve_presentation_group_ids(session, events)
    return [
        AdminEventRead(
            **EventRead.model_validate(event).model_dump(),
            organizer_public_name=event.organizer.public_name,
            deleted_at=event.deleted_at,
            organizer_subscription=_to_organizer_subscription_read(latest_subscriptions.get(event.id)),
            instance_group_id=group_ids[event.id],
            created_at=event.created_at,
            flyer_pending_url=event.flyer_pending_url,
            flyer_status=event.flyer_status,
            flyer_rejection_reason=event.flyer_rejection_reason,
        )
        for event in events
    ]


@router.post("/events/{event_id}/flyer/approve", response_model=AdminEventRead)
def post_admin_event_flyer_approve(
    event_id: UUID,
    session: Session = Depends(get_session),
) -> AdminEventRead:
    try:
        event = approve_event_flyer(session, event_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return _to_admin_event_read(session, event)


@router.post("/events/{event_id}/flyer/reject", response_model=AdminEventRead)
def post_admin_event_flyer_reject(
    event_id: UUID,
    payload: FlyerRejectRequest,
    session: Session = Depends(get_session),
) -> AdminEventRead:
    try:
        event = reject_event_flyer(session, event_id, payload.reason)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return _to_admin_event_read(session, event)


@router.get("/users", response_model=list[UserAdminRead])
def get_admin_users(
    search: str | None = Query(default=None),
    role: str | None = Query(default=None),
    is_active: bool | None = Query(default=None),
    city_id: UUID | None = Query(default=None),
    session: Session = Depends(get_session),
) -> list[UserAdminRead]:
    """Etapa 9b — listado completo de usuarios para el panel admin, sin
    excepción de rol ni de is_active (a diferencia de GET /api/users, que
    devuelve UserRead sin los campos calculados city_name/event_count).
    Sin paginación a propósito — ver a_revisar.md."""
    return list_users_admin(session, search=search, role=role, is_active=is_active, city_id=city_id)


@router.post("/users", response_model=UserRead, status_code=status.HTTP_201_CREATED)
def post_admin_user(
    payload: AdminUserCreate,
    session: Session = Depends(get_session),
    current_user: User = Depends(get_current_user),
) -> User:
    try:
        return create_user_by_admin(
            session,
            admin_id=current_user.id,
            email=payload.email,
            password=payload.password,
            public_name=payload.public_name,
            full_name=payload.full_name,
            city_id=payload.city_id,
            role=payload.role,
            doc_type=payload.doc_type,
            doc_number=payload.doc_number,
            phone=payload.phone,
            is_verified=payload.is_verified,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.get("/subscriptions", response_model=list[AdminSubscriptionRead])
@limiter.limit("30/minute")
def get_admin_subscriptions(
    request: Request,
    status_filter: SubscriptionStatus | None = Query(default=None, alias="status"),
    plan_id: UUID | None = Query(default=None),
    user_id: UUID | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    session: Session = Depends(get_session),
) -> list[AdminSubscriptionRead]:
    stmt = select(Subscription).options(
        selectinload(Subscription.plan),
        selectinload(Subscription.plan_price),
        selectinload(Subscription.user),
        selectinload(Subscription.event),
    )
    if status_filter is not None:
        stmt = stmt.where(Subscription.status == status_filter)
    if plan_id is not None:
        stmt = stmt.where(Subscription.plan_id == plan_id)
    if user_id is not None:
        stmt = stmt.where(Subscription.user_id == user_id)
    if date_from is not None:
        stmt = stmt.where(Subscription.created_at >= date_from)
    if date_to is not None:
        stmt = stmt.where(Subscription.created_at <= date_to)
    stmt = stmt.order_by(Subscription.created_at.desc())

    subscriptions = session.exec(stmt).all()
    # pending_approval primero (avisos de transferencia esperando revisión), luego el resto
    subscriptions = sorted(
        subscriptions, key=lambda sub: sub.status != SubscriptionStatus.pending_approval
    )
    return [_to_admin_subscription_read(sub) for sub in subscriptions]


@router.patch("/subscriptions/{subscription_id}/activate", response_model=AdminSubscriptionRead)
def patch_admin_subscription_activate(
    subscription_id: UUID,
    payload: SubscriptionActivateRequest,
    session: Session = Depends(get_session),
    current_user: User = Depends(get_current_user),
) -> AdminSubscriptionRead:
    try:
        subscription = activate_subscription_manually(
            session,
            subscription_id=subscription_id,
            expires_at=payload.expires_at,
            admin_id=current_user.id,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    return _to_admin_subscription_read(subscription)


@router.patch("/subscriptions/{subscription_id}/review", response_model=AdminSubscriptionRead)
def patch_admin_subscription_review(
    subscription_id: UUID,
    payload: SubscriptionReviewRequest,
    session: Session = Depends(get_session),
    current_user: User = Depends(get_current_user),
) -> AdminSubscriptionRead:
    try:
        subscription = review_subscription(
            session,
            subscription_id=subscription_id,
            admin_id=current_user.id,
            action=payload.action,
            admin_notes=payload.admin_notes,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    if payload.action == "approve":
        send_subscription_approved_email(
            user_email=subscription.user.email,
            user_public_name=subscription.user.public_name,
            plan_name=subscription.plan.name,
            expires_at=subscription.expires_at,
        )
    else:
        send_subscription_rejected_email(
            user_email=subscription.user.email,
            user_public_name=subscription.user.public_name,
            plan_name=subscription.plan.name,
            admin_notes=payload.admin_notes,
        )

    return _to_admin_subscription_read(subscription)


@router.post("/subscriptions/expire")
def post_admin_subscriptions_expire(session: Session = Depends(get_session)) -> dict[str, int]:
    expired = expire_overdue_subscriptions(session)
    return {"expired_count": len(expired)}


@router.get("/reports", response_model=list[AdminReportRead])
@limiter.limit("30/minute")
def get_admin_reports(
    request: Request,
    status_filter: str | None = Query(default=None, alias="status"),
    event_id: UUID | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    session: Session = Depends(get_session),
) -> list[AdminReportRead]:
    rows = list_admin_reports(
        session, status=status_filter, event_id=event_id, date_from=date_from, date_to=date_to
    )
    return [
        AdminReportRead(**report.model_dump(), target_title=target_title, target_type=target_type)
        for report, target_title, target_type in rows
    ]


@router.patch("/reports/{report_id}/status", response_model=AdminReportRead)
def patch_admin_report_status(
    report_id: UUID,
    payload: ReportStatusUpdate,
    session: Session = Depends(get_session),
) -> AdminReportRead:
    try:
        report = update_report_status(session, report_id, payload.status)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    target_title, target_type = get_report_target(session, report)
    return AdminReportRead(**report.model_dump(), target_title=target_title, target_type=target_type)


@router.get("/locations", response_model=list[LocationAdminRead])
@limiter.limit("30/minute")
def get_admin_locations(
    request: Request,
    city_id: UUID | None = Query(default=None),
    is_active: bool | None = Query(default=None),
    is_public: bool | None = Query(default=None),
    is_verified: bool | None = Query(default=None),
    grupo: Literal["gastro", "espacios", "none"] | None = Query(default=None),
    search: str | None = Query(default=None),
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    session: Session = Depends(get_session),
) -> list[LocationAdminRead]:
    """Panel admin unificado de Lugares — lugares de eventos, Gastronomía y
    Espacios (Etapa "Unificar panel admin de Lugares")."""
    return list_admin_locations(
        session,
        city_id=city_id,
        is_active=is_active,
        is_public=is_public,
        is_verified=is_verified,
        grupo=grupo,
        search=search,
        limit=limit,
        offset=offset,
    )


@router.post("/locations", response_model=LocationAdminRead, status_code=status.HTTP_201_CREATED)
def post_admin_location(
    payload: LocationAdminCreate,
    session: Session = Depends(get_session),
) -> LocationAdminRead:
    try:
        return create_admin_location(session, payload)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.put("/locations/{location_id}", response_model=LocationAdminRead)
def put_admin_location(
    location_id: UUID,
    payload: LocationAdminUpdate,
    session: Session = Depends(get_session),
) -> LocationAdminRead:
    try:
        return update_admin_location(session, location_id, payload)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.patch("/locations/{location_id}/verify", response_model=LocationAdminRead)
def patch_admin_location_verify(
    location_id: UUID,
    payload: LocationVerifyUpdate,
    session: Session = Depends(get_session),
) -> LocationAdminRead:
    try:
        return verify_location(session, location_id, payload.is_verified)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.delete("/locations/{location_id}")
def delete_admin_location_endpoint(
    location_id: UUID,
    session: Session = Depends(get_session),
) -> dict[str, str]:
    try:
        delete_admin_location(session, location_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return {"detail": "Lugar eliminado"}


@router.get("/cities", response_model=list[CityAdminRead])
def get_admin_cities(session: Session = Depends(get_session)) -> list[CityAdminRead]:
    """Etapa 8a — todas las ciudades (activas e inactivas), con la cantidad
    de eventos activos como contexto antes de deshabilitar. Usado por el
    panel admin de Ciudades (GET /api/cities público solo devuelve activas)."""
    return [
        CityAdminRead(**city.model_dump(), active_events_count=count)
        for city, count in list_all_cities_with_active_event_counts(session)
    ]


@router.post("/cities", response_model=CityAdminRead, status_code=status.HTTP_201_CREATED)
def post_admin_city(
    payload: CityCreate,
    session: Session = Depends(get_session),
) -> CityAdminRead:
    try:
        city = create_city(session, payload)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return CityAdminRead(**city.model_dump(), active_events_count=0)


@router.patch("/cities/{city_id}/sort-order", response_model=CityAdminRead)
def patch_admin_city_sort_order(
    city_id: UUID,
    payload: CitySortOrderUpdate,
    session: Session = Depends(get_session),
) -> CityAdminRead:
    try:
        city = update_city_sort_order(session, city_id, payload.sort_order)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    count = count_active_future_events(session, city.id)
    return CityAdminRead(**city.model_dump(), active_events_count=count)


@router.delete("/cities/{city_id}")
def delete_admin_city(
    city_id: UUID,
    session: Session = Depends(get_session),
) -> dict[str, str]:
    try:
        delete_city(session, city_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return {"detail": "Ciudad eliminada"}


# ── Etapa 8d — banners (ad-slots / ad-items) ──────────────────────────────


@router.get("/ad-slots", response_model=list[AdSlotAdminRead])
def get_admin_ad_slots(
    city_id: UUID = Query(...),
    section: AdSection | None = Query(default=None),
    category_key: str | None = Query(default=None),
    session: Session = Depends(get_session),
) -> list[AdSlotAdminRead]:
    """`category_key` (Etapa 13b) solo filtra si `section` viene junto —
    sigue la misma convención que GET /api/ads (sin `category_key`: slots
    generales; con `category_key`: los de esa categoría)."""
    return list_admin_ad_slots(session, city_id=city_id, section=section, category_key=category_key)


@router.patch("/ad-slots/{slot_id}", response_model=AdSlotAdminRead)
def patch_admin_ad_slot(
    slot_id: UUID,
    payload: AdSlotUpdate,
    session: Session = Depends(get_session),
) -> AdSlotAdminRead:
    """Habilita/deshabilita una posición de banner (Parte 2 — control de qué
    líneas de banner se muestran, ej. las 3 de Gastronomía sin banners
    suficientes cargados)."""
    try:
        return update_ad_slot(session, slot_id, payload)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/ad-items", response_model=list[AdItemAdminRead])
def get_admin_ad_items(
    city_id: UUID | None = Query(default=None),
    section: AdSection | None = Query(default=None),
    status: str | None = Query(default=None),
    user_id: UUID | None = Query(default=None),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    session: Session = Depends(get_session),
) -> list[AdItemAdminRead]:
    return list_admin_ad_items(
        session,
        city_id=city_id,
        section=section,
        status=status,
        user_id=user_id,
        date_from=date_from,
        date_to=date_to,
    )


@router.post("/ad-items", response_model=AdItemAdminRead, status_code=status.HTTP_201_CREATED)
def post_admin_ad_item(
    payload: AdItemCreate,
    session: Session = Depends(get_session),
    current_user: User = Depends(get_current_user),
) -> AdItemAdminRead:
    try:
        return create_ad_item(session, payload, created_by=current_user.id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.put("/ad-items/{ad_item_id}", response_model=AdItemAdminRead)
def put_admin_ad_item(
    ad_item_id: UUID,
    payload: AdItemUpdate,
    session: Session = Depends(get_session),
) -> AdItemAdminRead:
    try:
        return update_ad_item(session, ad_item_id, payload)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.delete("/ad-items/{ad_item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_admin_ad_item(
    ad_item_id: UUID,
    session: Session = Depends(get_session),
) -> None:
    try:
        delete_ad_item(session, ad_item_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.patch("/ad-items/{ad_item_id}/status", response_model=AdItemAdminRead)
def patch_admin_ad_item_status(
    ad_item_id: UUID,
    payload: AdItemStatusUpdate,
    session: Session = Depends(get_session),
) -> AdItemAdminRead:
    try:
        return toggle_ad_item_status(session, ad_item_id, payload.status)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/ad-items/{ad_item_id}/image", response_model=AdItemAdminRead)
def post_admin_ad_item_image(
    ad_item_id: UUID,
    file: UploadFile = File(...),
    session: Session = Depends(get_session),
) -> AdItemAdminRead:
    content = file.file.read()
    try:
        return upload_ad_item_image(
            session,
            ad_item_id,
            file_content=content,
            filename=file.filename or "banner",
            content_type=file.content_type or "application/octet-stream",
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except InvalidFlyerFileError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.patch("/ad-items/reorder", response_model=list[AdItemAdminRead])
def patch_admin_ad_items_reorder(
    payload: AdItemReorderRequest,
    session: Session = Depends(get_session),
) -> list[AdItemAdminRead]:
    try:
        return reorder_ad_items(session, payload.slot_id, payload.ordered_ids)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


# ── Etapa 8e — Gastronomía ────────────────────────────────────────────────
# El alta/edición/listado/borrado/verificación de lugares gastronómicos se
# unificó en /api/admin/locations (Etapa "Unificar panel admin de Lugares").
# Acá quedan solo las acciones específicas del grupo: plan y portada.


@router.patch("/gastro/{location_id}/plan", response_model=LocationAdminRead)
def patch_admin_gastro_plan(
    location_id: UUID,
    payload: LocationGastroPlanUpdate,
    session: Session = Depends(get_session),
) -> LocationAdminRead:
    try:
        return set_gastro_plan(
            session,
            location_id,
            payload.plan,
            featured_from=payload.featured_from,
            featured_until=payload.featured_until,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/gastro/{location_id}/featured-banner")
def post_admin_gastro_featured_banner(
    location_id: UUID,
    file: UploadFile = File(...),
    session: Session = Depends(get_session),
) -> dict[str, str | None]:
    content = file.file.read()
    try:
        banner_url = upload_location_featured_banner(
            session,
            location_id,
            file_content=content,
            filename=file.filename or "featured-banner",
            content_type=file.content_type or "application/octet-stream",
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except InvalidFlyerFileError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return {"featured_banner_url": banner_url}


@router.delete("/gastro/{location_id}/featured-banner")
def delete_admin_gastro_featured_banner(
    location_id: UUID,
    session: Session = Depends(get_session),
) -> dict[str, str | None]:
    try:
        delete_location_featured_banner(session, location_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {"featured_banner_url": None}


@router.post("/gastro/{location_id}/cover")
def post_admin_gastro_cover(
    location_id: UUID,
    file: UploadFile = File(...),
    session: Session = Depends(get_session),
) -> dict[str, str | None]:
    content = file.file.read()
    try:
        cover_img_url = upload_gastro_cover(
            session,
            location_id,
            file_content=content,
            filename=file.filename or "cover",
            content_type=file.content_type or "application/octet-stream",
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except InvalidFlyerFileError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return {"cover_img_url": cover_img_url}


@router.delete("/gastro/{location_id}/cover")
def delete_admin_gastro_cover(
    location_id: UUID,
    session: Session = Depends(get_session),
) -> dict[str, str | None]:
    try:
        delete_gastro_cover(session, location_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {"cover_img_url": None}


# ── Etapa 12a — Categorías de eventos ──────────────────────────────────────


@router.get("/categories", response_model=list[CategoryAdminRead])
def get_admin_categories(
    is_active: bool | None = Query(default=None),
    session: Session = Depends(get_session),
) -> list[CategoryAdminRead]:
    categories = list_admin_categories(session, is_active=is_active)
    return [CategoryAdminRead.model_validate(c) for c in categories]


@router.post("/categories", response_model=CategoryAdminRead, status_code=status.HTTP_201_CREATED)
def post_admin_category(
    payload: CategoryCreate,
    session: Session = Depends(get_session),
) -> CategoryAdminRead:
    try:
        category = create_category(session, payload)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return CategoryAdminRead.model_validate(category)


@router.put("/categories/{category_id}", response_model=CategoryAdminRead)
def put_admin_category(
    category_id: UUID,
    payload: CategoryUpdate,
    session: Session = Depends(get_session),
) -> CategoryAdminRead:
    try:
        category = update_category(session, category_id, payload)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return CategoryAdminRead.model_validate(category)


@router.patch("/categories/{category_id}/toggle", response_model=CategoryAdminRead)
def patch_admin_category_toggle(
    category_id: UUID,
    session: Session = Depends(get_session),
) -> CategoryAdminRead:
    try:
        category = toggle_category(session, category_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return CategoryAdminRead.model_validate(category)


# ── Etapa 12a — Tipos gastronómicos ─────────────────────────────────────────


@router.get("/gastro-types", response_model=list[GastroTypeAdminRead])
def get_admin_gastro_types(
    is_active: bool | None = Query(default=None),
    session: Session = Depends(get_session),
) -> list[GastroTypeAdminRead]:
    gastro_types = list_admin_gastro_types(session, is_active=is_active)
    return [GastroTypeAdminRead.model_validate(t) for t in gastro_types]


@router.post("/gastro-types", response_model=GastroTypeAdminRead, status_code=status.HTTP_201_CREATED)
def post_admin_gastro_type(
    payload: GastroTypeCreate,
    session: Session = Depends(get_session),
) -> GastroTypeAdminRead:
    try:
        gastro_type = create_gastro_type(session, payload)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return GastroTypeAdminRead.model_validate(gastro_type)


@router.put("/gastro-types/{gastro_type_id}", response_model=GastroTypeAdminRead)
def put_admin_gastro_type(
    gastro_type_id: UUID,
    payload: GastroTypeUpdate,
    session: Session = Depends(get_session),
) -> GastroTypeAdminRead:
    try:
        gastro_type = update_gastro_type(session, gastro_type_id, payload)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return GastroTypeAdminRead.model_validate(gastro_type)


@router.patch("/gastro-types/{gastro_type_id}/toggle", response_model=GastroTypeAdminRead)
def patch_admin_gastro_type_toggle(
    gastro_type_id: UUID,
    session: Session = Depends(get_session),
) -> GastroTypeAdminRead:
    try:
        gastro_type = toggle_gastro_type(session, gastro_type_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return GastroTypeAdminRead.model_validate(gastro_type)


# ── Configuración general del sitio (alias de pago) ────────────────────────


@router.get("/site-settings", response_model=SiteSettingsAdminRead)
def get_admin_site_settings(session: Session = Depends(get_session)) -> SiteSettingsAdminRead:
    return SiteSettingsAdminRead.model_validate(get_site_settings(session))


@router.patch("/site-settings", response_model=SiteSettingsAdminRead)
def patch_admin_site_settings(
    payload: SiteSettingsUpdate,
    session: Session = Depends(get_session),
) -> SiteSettingsAdminRead:
    return SiteSettingsAdminRead.model_validate(update_site_settings(session, payload))


# ── Precios de planes (Destacado / Destacado Plus) ─────────────────────────


@router.get("/plans", response_model=list[PlanPricingAdminRead])
def get_admin_plans(session: Session = Depends(get_session)) -> list[PlanPricingAdminRead]:
    return [
        PlanPricingAdminRead(
            id=plan.id,
            name=plan.name,
            plan_type=plan.plan_type,
            is_active=plan.is_active,
            current_price=PlanPriceAdminRead.model_validate(current) if current else None,
            history=[PlanPriceAdminRead.model_validate(price) for price in history],
        )
        for plan, current, history in list_priceable_plans_admin(session)
    ]


@router.post("/plans/{plan_id}/prices", response_model=PlanPriceAdminRead, status_code=status.HTTP_201_CREATED)
def post_admin_plan_price(
    plan_id: UUID,
    payload: PlanPriceCreate,
    session: Session = Depends(get_session),
    current_user: User = Depends(get_current_user),
) -> PlanPriceAdminRead:
    try:
        price = set_plan_price(
            session,
            plan_id=plan_id,
            amount=payload.amount,
            admin_id=current_user.id,
            promo_label=payload.promo_label,
            notes=payload.notes,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return PlanPriceAdminRead.model_validate(price)
