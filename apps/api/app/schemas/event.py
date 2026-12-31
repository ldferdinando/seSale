from datetime import date, datetime, time
from datetime import date as _Date
from datetime import time as _Time
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator, model_validator

from app.core.timezone import argentina_today, event_end_datetime, event_last_day, event_local_datetime
from app.models.event import EventStatus, FlyerStatus, TicketType
from app.models.plan import PlanType
from app.schemas.location import LocationCreate
from app.schemas.subscription import OrganizerSubscriptionRead

MIN_CATEGORIES = 1
MAX_CATEGORIES = 3

# "fixed": price_at_door numérico (comportamiento de siempre). "consultar"/
# "ver_descripcion": no se carga monto, price_at_door debe quedar None —
# solo aplica a ticket_type="pago" (no a "gratis" ni a "anticipo", que
# siempre usa montos numéricos). Ver _validate_price_mode.
PriceMode = Literal["fixed", "consultar", "ver_descripcion"]


def _validate_price_mode(ticket_type: TicketType, price_mode: str, price_at_door: int | None) -> None:
    if price_mode == "fixed":
        return
    if ticket_type != TicketType.pago:
        raise ValueError("price_mode solo aplica a eventos con ticket_type='pago'")
    if price_at_door is not None:
        raise ValueError("No se puede cargar un precio (price_at_door) con price_mode distinto de 'fixed'")


def _validate_info_url(value: str | None) -> str | None:
    """`info_url` es libre (el organizador es responsable de a dónde apunta,
    ver AGENTS.md "fuera de alcance") — solo se valida que tenga esquema
    http/https, no que el dominio exista ni sea "seguro"."""
    if value is None:
        return value
    value = value.strip()
    if not value:
        return None
    if not (value.startswith("http://") or value.startswith("https://")):
        raise ValueError("El link debe empezar con http:// o https://")
    return value


def _validate_categories(value: list[str]) -> list[str]:
    """Solo valida forma (sin duplicados). La pertenencia a categorías
    activas (antes, un set VALID_CATEGORIES hardcodeado) se valida en
    app.services.event_service (create_event/update_event) contra la tabla
    event_categories_catalog — Etapa 12a: requiere la sesión de DB, que un
    field_validator de Pydantic no tiene."""
    if len(value) != len(set(value)):
        raise ValueError("No se pueden repetir categorías")
    return value


# Etapa 10b — coherencia de fecha/hora de inicio y fin (ver a_revisar.md).
# Reemplaza la regla de la Etapa 10a (mínimo 15' si no cruza medianoche,
# "cruza medianoche" inferido de forma implícita con time_end < time_start).
# Ahora que `date_end` es un campo explícito, la validación es directa:
# el evento tiene que terminar estrictamente después de que empieza.
#
# `date`/`date_end` son días de negocio en Argentina y `time`/`time_end`
# horas UTC: se comparan instantes reales armados con
# `event_local_datetime`, nunca `datetime.combine(date, time)` directo (eso
# rechazaba, por ejemplo, 20:00–22:00 ART del mismo día: 23:00 UTC vs 01:00
# UTC "del mismo día"). Sin hora de fin (opcional desde la migración 0036)
# solo se exige que la fecha de fin no sea anterior a la de inicio.


def _validate_event_span(date_start: date, time_start: time, date_end: date, time_end: time | None) -> None:
    if time_end is None:
        if date_end < date_start:
            raise ValueError("La fecha de fin no puede ser anterior a la de inicio.")
        return
    start = event_local_datetime(date_start, time_start)
    end = event_local_datetime(date_end, time_end)
    if end <= start:
        raise ValueError("La fecha y hora de fin debe ser posterior al inicio.")


LOCATION_TEXT_MAX_LENGTH = 500


def _normalize_location_text(value: str | None) -> str | None:
    """Dirección libre (migración 0034): se recorta y un string vacío o
    solo espacios cuenta como "no vino" (None)."""
    if value is None:
        return None
    value = value.strip()
    return value or None


def _validate_location_choice(
    location_id: UUID | None, location_data: LocationCreate | None, location_text: str | None
) -> None:
    """location_text es mutuamente excluyente con location_id/location_data
    (el evento tiene un Location vinculado o una dirección libre, nunca las
    dos cosas). La combinación location_id + location_data mantiene el
    comportamiento de la Etapa 7b (se prioriza location_id)."""
    if location_text is not None and (location_id is not None or location_data is not None):
        raise ValueError("Elegí un lugar o escribí la dirección, no las dos cosas.")


class LocationRead(BaseModel):
    id: UUID
    name: str
    address: str
    city_id: UUID
    latitude: float | None
    longitude: float | None
    # Etapa 7b
    description: str | None = None
    hours: str | None = None
    place_type: str | None = None
    is_verified: bool = False
    is_public: bool = False

    model_config = ConfigDict(from_attributes=True)


class EventRead(BaseModel):
    id: UUID
    city_id: UUID
    organizer_id: UUID
    location_id: UUID | None  # None si el evento usa location_text (migración 0034)
    location_text: str | None = None
    title: str
    description: str | None
    date: date
    time: time
    time_end: time | None  # Opcional desde la migración 0036
    date_end: date  # Etapa 10b — siempre se devuelve, ver _default_date_end
    categories: list[str]
    status: EventStatus
    plan: PlanType
    is_featured: bool
    featured_until: datetime | None
    ticket_type: TicketType
    price_at_door: int | None
    price_advance: int | None
    price_mode: PriceMode
    available_on_site: bool
    contact_whatsapp: str | None
    contact_instagram: str | None
    contact_facebook: str | None  # Etapa 12a
    contact_web: str | None
    contact_email: str | None
    info_url: str | None  # Link externo con el detalle completo (cronograma, etc.)
    flyer_url: str | None  # Etapa "Diseño v3" — flyer único 4:5, antes dual (Etapa 12b)
    location: LocationRead | None  # None si el evento usa location_text
    # Etapa 10b-2: se expone para que el organizador dueño del evento (o un
    # admin) puedan saber si su propio evento está dado de baja — antes solo
    # estaba en AdminEventRead. Sin lógica nueva, el campo ya existe en el
    # modelo desde el día 1.
    is_active: bool

    model_config = ConfigDict(from_attributes=True)

    @model_validator(mode="before")
    @classmethod
    def _default_date_end(cls, data):
        """Etapa 10b — `Event.date_end` es `None` en la DB para las filas
        anteriores a esta etapa (y para cualquier evento de un solo día,
        ver el modelo). La respuesta siempre devuelve una fecha real: si es
        `None`, se completa con `date` (mismo día). `data` acá es el objeto
        ORM crudo (`from_attributes=True`) o un dict — nunca se persiste
        este fallback, solo afecta lo que se serializa en esta respuesta."""
        if isinstance(data, dict):
            if data.get("date_end") is None:
                data = {**data, "date_end": data.get("date")}
            return data
        if getattr(data, "date_end", None) is None:
            data.date_end = getattr(data, "date", None)
        return data

    @model_validator(mode="after")
    def _date_end_of_night_events(self):
        """Un cruce de medianoche guardado sin fecha de fin se informa con la
        fecha en la que realmente termina. Solo cambia la respuesta."""
        if self.time_end is not None and self.date_end == self.date:
            self.date_end = self.ends_at.date()
        return self

    # Intervalo real [starts_at, ends_at), ISO 8601 con zona. "En curso" lo
    # decide el cliente con su propia hora: un booleano calculado acá
    # quedaría viejo en cache.
    @computed_field
    @property
    def starts_at(self) -> datetime:
        return event_local_datetime(self.date, self.time)

    @computed_field
    @property
    def ends_at(self) -> datetime:
        return event_end_datetime(self.date, self.time, self.date_end, self.time_end)

    @computed_field
    @property
    def last_day(self) -> _Date:
        """Último día que abarca: para la etiqueta "Día 2 de 3"."""
        return event_last_day(self.date, self.ends_at)


class OrganizerPublicRead(BaseModel):
    public_name: str
    public_whatsapp: str | None
    city: str | None

    # Etapa 9a — banner "Organizador verificado" con datos reales. Privacidad:
    # solo se exponen señales booleanas y el mes/año de alta, nunca el dato
    # verificado en sí (doc_type/doc_number/phone/full_name/email siguen sin
    # exponerse acá).
    is_verified: bool
    phone_verified: bool
    email_verified: bool
    member_since: date  # solo fecha (derivado de User.created_at, sin hora)

    model_config = ConfigDict(from_attributes=True)


class EventDetailRead(EventRead):
    organizer_id: UUID
    city_name: str
    organizer: OrganizerPublicRead
    # Solo el propio organizador o un admin lo ven (nunca en vista pública) —
    # el router lo completa condicionalmente. Etapa 6b-1.
    organizer_subscription: OrganizerSubscriptionRead | None = None
    # Estado del flyer candidato — nunca en la vista pública (EventRead ya
    # solo expone flyer_url, que es siempre el aprobado). El router los
    # completa condicionalmente, solo para el dueño o un admin — Etapa
    # "publicación libre".
    flyer_pending_url: str | None = None
    flyer_status: FlyerStatus | None = None
    flyer_rejection_reason: str | None = None


class EventListParams(BaseModel):
    city_id: UUID | None = None
    category: list[str] | None = None
    moment: str | None = None
    date_from: date | None = None
    date_to: date | None = None
    search: str | None = None
    ticket_type: str | None = None  # Etapa 12b — "gratis" | "pago" (incluye anticipo)


class AdminEventListParams(BaseModel):
    status: EventStatus | None = None
    city_id: UUID | None = None
    category: str | None = None
    plan: PlanType | None = None
    search: str | None = None
    date_from: date | None = None
    date_to: date | None = None
    limit: int = Field(default=50, le=200, ge=1)
    offset: int = Field(default=0, ge=0)


class AdminEventRead(EventRead):
    organizer_public_name: str
    # is_active ya viene de EventRead desde la Etapa 10b-2 (antes era
    # exclusivo de este schema).
    # Migración 0036 — solo el admin ve eventos eliminados (include_deleted).
    deleted_at: datetime | None = None
    # Estado de pago más reciente del organizador — Etapa 6b-1, para decidir
    # si aprobar el evento sabiendo si ya avisó/confirmó el pago del plan.
    organizer_subscription: OrganizerSubscriptionRead | None = None
    # Feature "Duplicar evento" — nunca en EventRead (no se expone en la
    # vista pública). `created_at` viaja junto para poder calcular
    # "Instancia N" del lado del frontend (orden dentro del mismo grupo).
    # No es un passthrough directo de la columna: para el evento "raíz" de
    # un grupo (el que nunca se modifica al duplicarse) el router lo
    # completa con su propio id si detecta que algún otro evento lo
    # referencia — ver resolve_presentation_group_ids/duplicate_event.
    instance_group_id: UUID | None = None
    created_at: datetime
    # Ver el comentario en EventDetailRead — mismo motivo, nunca en la
    # vista pública.
    flyer_pending_url: str | None = None
    flyer_status: FlyerStatus | None = None
    flyer_rejection_reason: str | None = None


class OrganizerEventRead(EventRead):
    """EventRead + lo que necesita el organizador dueño para ver sus propios
    eventos agrupados ("Mis eventos", GET /api/events/mine) — mismo motivo
    que AdminEventRead: instance_group_id/created_at nunca van en la vista
    pública (EventRead), pero el organizador sí necesita saber si su evento
    tiene instancias duplicadas. `instance_group_id` acá tampoco es un
    passthrough directo — ver el comentario en AdminEventRead."""

    instance_group_id: UUID | None = None
    created_at: datetime
    # Ver el comentario en EventDetailRead — nunca en la vista pública.
    flyer_pending_url: str | None = None
    flyer_status: FlyerStatus | None = None
    flyer_rejection_reason: str | None = None


class EventCreate(BaseModel):
    title: str = Field(max_length=255, min_length=1)
    description: str | None = None
    date: date
    time: time
    time_end: time | None = None  # Opcional desde la migración 0036
    # Etapa 10b: opcional — si no viene, el backend lo completa con `date`
    # (mismo día), ver el validator de abajo.
    date_end: date | None = None
    categories: list[str] = Field(min_length=MIN_CATEGORIES, max_length=MAX_CATEGORIES)

    # Solo tiene efecto si quien crea el evento es admin (Etapa 5.6): permite
    # cargar el evento en nombre de otro organizador. Un "user" lo ignora
    # aunque lo mande — el organizador siempre es el usuario autenticado.
    organizer_id: UUID | None = None

    # Etapa 7a: ciudad del evento, elegida por el organizador en el
    # formulario. None = default (ciudad del organizador). Debe ser una
    # ciudad activa — se valida en el service.
    city_id: UUID | None = None

    # Etapa 7b: la ubicación se elige por uno de estos dos caminos (nunca los
    # dos): location_id apunta a un lugar ya existente (precargado por el
    # admin o creado antes por otro organizador); location_data crea un
    # Location nuevo con is_public=False a partir de dirección libre +
    # coordenadas del mapa. Si vienen los dos, se usa location_id y se
    # ignora location_data. Si no viene ninguno, 422 (se valida en el
    # servicio, no acá, porque requiere lógica de "al menos uno").
    # Migración 0034 — tercer camino: location_text, dirección libre sin
    # Location. Excluyente con los otros dos (422 si viene junto a alguno).
    location_id: UUID | None = None
    location_data: LocationCreate | None = None
    location_text: str | None = Field(default=None, max_length=LOCATION_TEXT_MAX_LENGTH)

    ticket_type: TicketType = TicketType.gratis
    price_at_door: int | None = Field(default=None, ge=0)
    price_advance: int | None = Field(default=None, ge=0)
    price_mode: PriceMode = "fixed"
    available_on_site: bool = False

    contact_whatsapp: str | None = None
    contact_instagram: str | None = None
    contact_facebook: str | None = None  # Etapa 12a
    contact_web: str | None = None
    contact_email: str | None = None
    # Link externo opcional con el cronograma/actividades completo, cuando
    # ya está publicado en otro lado (web propia, Instagram, Linktree) — ver
    # a_revisar.md. Sin relación con instance_group_id (feature "Duplicar
    # evento"): es siempre una URL libre, nunca un link interno a seSALE.
    info_url: str | None = None

    # Etapa 9b: el organizador elige la visibilidad en el resumen (Paso 2),
    # no en este formulario. gratis (default) publica directo; dest/pro se
    # ignoran acá si no hay pago confirmado — ver create_event/a_revisar.md.
    # No admite "banner" (no es un plan de evento, es un espacio publicitario
    # aparte).
    plan: PlanType = PlanType.gratis

    @field_validator("plan")
    @classmethod
    def validate_plan(cls, value: PlanType) -> PlanType:
        if value == PlanType.banner:
            raise ValueError("El plan 'banner' no es válido para un evento")
        return value

    @field_validator("info_url")
    @classmethod
    def validate_info_url(cls, value: str | None) -> str | None:
        return _validate_info_url(value)

    @field_validator("categories")
    @classmethod
    def validate_categories(cls, value: list[str]) -> list[str]:
        return _validate_categories(value)

    @field_validator("location_text")
    @classmethod
    def normalize_location_text(cls, value: str | None) -> str | None:
        return _normalize_location_text(value)

    @model_validator(mode="after")
    def validate_location_choice(self) -> "EventCreate":
        _validate_location_choice(self.location_id, self.location_data, self.location_text)
        if self.location_id is None and self.location_data is None and self.location_text is None:
            raise ValueError("Indicá dónde es el evento: elegí un lugar, marcalo en el mapa o escribí la dirección.")
        return self

    @field_validator("date")
    @classmethod
    def validate_date_not_past(cls, value: date) -> date:
        if value < argentina_today():
            raise ValueError("La fecha del evento no puede estar en el pasado")
        return value

    @model_validator(mode="after")
    def default_date_end_and_validate_span(self) -> "EventCreate":
        if self.date_end is None:
            self.date_end = self.date
        _validate_event_span(self.date, self.time, self.date_end, self.time_end)
        return self

    @model_validator(mode="after")
    def validate_price_mode(self) -> "EventCreate":
        _validate_price_mode(self.ticket_type, self.price_mode, self.price_at_door)
        return self


class EventUpdate(BaseModel):
    title: str | None = Field(default=None, max_length=255, min_length=1)
    description: str | None = None
    date: _Date | None = None
    time: _Time | None = None
    time_end: _Time | None = None
    date_end: _Date | None = None  # Etapa 10b
    categories: list[str] | None = Field(default=None, min_length=MIN_CATEGORIES, max_length=MAX_CATEGORIES)

    # Etapa 7a: cambiar la ciudad del evento. None = no se toca.
    city_id: UUID | None = None

    # Etapa 7b — ver EventCreate. None en los tres = no se toca la ubicación
    # actual del evento. Mandar location_text reemplaza el Location
    # vinculado (location_id queda None) y viceversa.
    location_id: UUID | None = None
    location_data: LocationCreate | None = None
    location_text: str | None = Field(default=None, max_length=LOCATION_TEXT_MAX_LENGTH)

    ticket_type: TicketType | None = None
    price_at_door: int | None = Field(default=None, ge=0)
    price_advance: int | None = Field(default=None, ge=0)
    price_mode: PriceMode | None = None
    available_on_site: bool | None = None

    contact_whatsapp: str | None = None
    contact_instagram: str | None = None
    contact_facebook: str | None = None  # Etapa 12a
    contact_web: str | None = None
    contact_email: str | None = None
    info_url: str | None = None

    # Etapa 10b-2: autoservicio de "Dar de baja"/"Volver a publicar" para el
    # organizador dueño del evento (antes solo se podía desactivar, vía
    # DELETE /api/events/{id}, y solo en esa dirección). None = no se toca.
    # Ver update_event() en event_service.py — un payload que solo trae este
    # campo no resetea `status` a pending.
    is_active: bool | None = None

    @field_validator("categories")
    @classmethod
    def validate_categories(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return value
        return _validate_categories(value)

    @field_validator("location_text")
    @classmethod
    def normalize_location_text(cls, value: str | None) -> str | None:
        return _normalize_location_text(value)

    @field_validator("info_url")
    @classmethod
    def validate_info_url(cls, value: str | None) -> str | None:
        return _validate_info_url(value)

    @model_validator(mode="after")
    def validate_location_choice(self) -> "EventUpdate":
        _validate_location_choice(self.location_id, self.location_data, self.location_text)
        return self

    @model_validator(mode="after")
    def validate_price_mode(self) -> "EventUpdate":
        # Solo valida lo que viene en ESTE payload — si `ticket_type` no se
        # manda (se mantiene el que ya tiene el evento), la combinación
        # contra el valor guardado en DB se revisa en event_service.update_event
        # (necesita leer el Event actual, que esta clase no tiene).
        if self.price_mode is not None and self.price_mode != "fixed":
            if self.ticket_type is not None and self.ticket_type != TicketType.pago:
                raise ValueError("price_mode solo aplica a eventos con ticket_type='pago'")
            if self.price_at_door is not None:
                raise ValueError("No se puede cargar un precio (price_at_door) con price_mode distinto de 'fixed'")
        return self

    @field_validator("date")
    @classmethod
    def validate_date_not_past(cls, value: _Date | None) -> _Date | None:
        if value is not None and value < argentina_today():
            raise ValueError("La fecha del evento no puede estar en el pasado")
        return value

    @model_validator(mode="after")
    def validate_event_span_coherence(self) -> "EventUpdate":
        # En un update todos los campos son opcionales/parciales. Solo se
        # puede validar la coherencia inicio/fin cuando el payload trae
        # `time` y `time_end` juntos — si trae uno solo, el otro valor
        # vigente vive en el evento ya guardado (no acá), y no es
        # responsabilidad de este schema ir a buscarlo a la DB.
        # `time_end=None` explícito = se quita la hora de fin (opcional
        # desde la migración 0036).
        fields = self.model_fields_set
        if "time" not in fields or "time_end" not in fields or self.time is None:
            return self

        date_start = self.date if "date" in fields and self.date is not None else None
        if date_start is None:
            # No hay forma de saber la fecha vigente del evento acá (vive
            # en la DB) — como mínimo, no permitir que la hora de fin sea
            # exactamente igual a la de inicio.
            if self.time_end is not None and self.time_end == self.time:
                raise ValueError("La fecha y hora de fin debe ser posterior al inicio.")
            return self

        # `date` sí vino: si `date_end` no vino, se asume el mismo día que
        # `date` (mismo default que EventCreate).
        date_end = self.date_end if "date_end" in fields and self.date_end is not None else date_start
        _validate_event_span(date_start, self.time, date_end, self.time_end)
        return self


class EventStatusUpdate(BaseModel):
    status: EventStatus

    @field_validator("status")
    @classmethod
    def validate_moderatable_status(cls, value: EventStatus) -> EventStatus:
        if value not in (EventStatus.approved, EventStatus.rejected):
            raise ValueError("El status solo puede actualizarse a approved o rejected")
        return value


class EventFeaturedUpdate(BaseModel):
    is_featured: bool
    featured_until: datetime | None = None


class EventPlanUpdate(BaseModel):
    plan: PlanType


class EventsByStatus(BaseModel):
    pending: list[OrganizerEventRead]
    approved: list[OrganizerEventRead]
    rejected: list[OrganizerEventRead]


class FlyerUploadResponse(BaseModel):
    """Respuesta de POST/DELETE /api/events/{id}/flyer.

    Etapa 8b (flyer único) → Etapa 12b (flyer dual) → Etapa "Diseño v3"
    (vuelta a flyer único, 4:5) → Etapa "publicación libre" (moderación de
    flyer): el organizador dueño ya no sube directo a `flyer_url`, así que
    la respuesta también devuelve el estado del candidato."""

    flyer_url: str | None
    flyer_pending_url: str | None = None
    flyer_status: FlyerStatus | None = None
    flyer_rejection_reason: str | None = None


class FlyerRejectRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=500)
