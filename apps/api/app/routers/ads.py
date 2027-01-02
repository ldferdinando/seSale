from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request
from sqlmodel import Session

from app.core.deps import get_city_ids, get_session
from app.core.expiry import run_expire_overdue_ad_items_task
from app.core.limiter import limiter
from app.schemas.ad_slot import AdSection, AdSlotRead
from app.services.ad_service import list_public_ad_slots

router = APIRouter(prefix="/api/ads", tags=["ads"])


@router.get("", response_model=list[AdSlotRead])
@limiter.limit("30/minute")
def get_ads(
    request: Request,
    background_tasks: BackgroundTasks,
    city_ids: list[UUID] | None = Depends(get_city_ids),
    section: AdSection = Query(...),
    category_key: str | None = Query(default=None),
    session: Session = Depends(get_session),
) -> list[AdSlotRead]:
    """Público. Slots de una sección con sus AdItem vigentes anidados (mismo
    patrón lazy que GET /api/events — ver app/core/expiry.py). Con varias
    ciudades se devuelve un slot por posición, con las piezas de todas.

    `category_key` solo importa para section="categoria-wide"/"categoria-grid"
    (Etapa 13b): sin `category_key`, devuelve los slots generales
    (category_key=NULL); con `category_key=<key>`, los de esa categoría
    puntual (lista vacía si no hay, nunca error)."""
    background_tasks.add_task(run_expire_overdue_ad_items_task)
    return list_public_ad_slots(session, city_ids=city_ids, section=section, category_key=category_key)
