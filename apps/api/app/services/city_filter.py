"""Filtro de ciudad de los listados públicos. Módulo aparte (solo depende del
modelo) porque lo usan services que `city_service` importa."""

from uuid import UUID

from sqlmodel import Session, select

from app.models.city import City


def resolve_public_city_ids(session: Session, requested: list[UUID] | None) -> list[UUID]:
    """Ciudades por las que filtrar, en orden de `sort_order`. `requested=None`
    son todas las activas; si viene una lista, los ids inexistentes o de
    ciudades inactivas se ignoran — y si no queda ninguno el resultado es
    vacío, nunca "todas"."""
    stmt = select(City.id).where(City.is_active == True).order_by(City.sort_order, City.name)  # noqa: E712
    if requested is not None:
        stmt = stmt.where(City.id.in_(requested))
    return list(session.exec(stmt).all())
