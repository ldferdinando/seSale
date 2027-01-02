export type EventStatus = "pending" | "approved" | "rejected";
export type EventPlan = "gratis" | "dest" | "pro";
export type TicketType = "gratis" | "pago" | "anticipo";
// Estado del flyer CANDIDATO (flyer_pending_url), no del flyer publicado
// (flyer_url, siempre aprobado) — Etapa "publicación libre + moderación
// de flyers". `null` = el evento nunca subió un flyer.
export type FlyerStatus = "pending" | "approved" | "rejected" | null;

/** Cómo se muestra el precio de un evento pago ("pago", no "anticipo", que
 * siempre usa price_at_door/price_advance numéricos). "fixed" = monto
 * numérico (price_at_door), como siempre. "consultar"/"ver_descripcion" no
 * cargan monto: se muestra un texto fijo en su lugar. */
export type PriceMode = "fixed" | "consultar" | "ver_descripcion";

export const MIN_EVENT_CATEGORIES = 1;
export const MAX_EVENT_CATEGORIES = 3;

export interface EventStats {
  total_events: number;
  total_organizers: number;
  total_cities: number;
}

export interface EventLocation {
  id: string;
  name: string;
  address: string;
  city_id: string;
  latitude: number | null;
  longitude: number | null;
  // Etapa 7b
  description: string | null;
  hours: string | null;
  place_type: string | null;
  is_verified: boolean;
  is_public: boolean;
}

/** Datos de ubicación con dirección libre — Tab "Indicar en el mapa" del
 * formulario de evento. Crea un Location nuevo con is_public=False. */
export interface LocationDataInput {
  name?: string;
  address: string;
  city_id: string;
  latitude?: number;
  longitude?: number;
}

export interface Event {
  id: string;
  city_id: string;
  organizer_id: string;
  // Dirección libre (migración 0034 del backend): un evento tiene un
  // Location vinculado (location_id + location) O una dirección como texto
  // (location_text), nunca las dos. Con location_text no hay coordenadas
  // ni ficha de lugar.
  location_id: string | null;
  location_text: string | null;
  title: string;
  description: string | null;
  date: string;
  time: string;
  time_end: string | null; // Opcional desde la migración 0036 del backend
  date_end: string; // Etapa 10b — obligatorio, el backend lo completa con `date` si no viene
  // Intervalo real [starts_at, ends_at), ISO 8601 con zona, calculado por el
  // backend — ver lib/eventTiming.ts.
  starts_at: string;
  ends_at: string;
  /** Último día que abarca (un cruce de medianoche no suma un día). */
  last_day: string;
  categories: string[];
  status: EventStatus;
  plan: EventPlan;
  is_featured: boolean;
  featured_until: string | null;
  ticket_type: TicketType;
  price_at_door: number | null;
  price_advance: number | null;
  price_mode: PriceMode;
  available_on_site: boolean;
  contact_whatsapp: string | null;
  contact_instagram: string | null;
  contact_facebook: string | null; // Etapa 12a
  contact_web: string | null;
  contact_email: string | null;
  // Link externo opcional con el cronograma/actividades completo, cuando
  // el organizador ya lo tiene publicado en otro lado — ver EventDetailView
  // ("Más información") y a_revisar.md.
  info_url: string | null;
  // Etapa "Diseño v3" — flyer único (proporción 4:5, 1080×1350, "como el
  // feed de Instagram"), reemplaza al flyer dual desktop/mobile de la
  // Etapa 12b.
  flyer_url: string | null;
  location: EventLocation | null;
  // Etapa 10b-2: expuesto también al organizador dueño (antes solo en
  // AdminEventRead) — autoservicio "Dar de baja"/"Volver a publicar".
  is_active: boolean;
}

export interface EventOrganizerPublic {
  public_name: string;
  public_whatsapp: string | null;
  city: string | null;
  // Etapa 9a — banner "Organizador verificado" con datos reales. Ver
  // OrganizerPublicRead (apps/api/app/schemas/event.py) por qué no se
  // exponen doc_type/doc_number/phone/full_name/email acá.
  is_verified: boolean;
  phone_verified: boolean;
  email_verified: boolean;
  member_since: string; // fecha ISO (YYYY-MM-DD), se formatea al mostrar
}

/**
 * Estado de pago más reciente del organizador — Etapa 6b-1. Solo viene
 * completo (no null) cuando quien pide el evento es el propio organizador o
 * un admin; nunca en la vista pública.
 */
export interface OrganizerSubscriptionStatus {
  status: "active" | "expired" | "cancelled" | "pending_payment" | "pending_approval";
  payment_method: "mercadopago" | "transfer" | "manual";
  plan_name: string;
  plan_type: EventPlan | "banner";
  transfer_note: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface EventDetail extends Event {
  organizer_id: string;
  city_name: string;
  organizer: EventOrganizerPublic;
  organizer_subscription: OrganizerSubscriptionStatus | null;
  // Solo vienen completos para el dueño o un admin (nunca en la vista
  // pública) — Etapa "publicación libre + moderación de flyers".
  flyer_pending_url: string | null;
  flyer_status: FlyerStatus;
  flyer_rejection_reason: string | null;
}

/** "diurno" 07:00–19:59 hs · "nocturno" 20:00–06:59 hs — filtro resuelto en el backend. */
export type EventMoment = "diurno" | "nocturno";

/** Etapa 12b — filtro de tipo de entrada en el home. "pago" incluye
 * eventos con ticket_type "pago" o "anticipo" (lo resuelve el backend). */
export type TicketTypeFilter = "gratis" | "pago";

export interface EventFiltersState {
  /** Sin especificar = todas las ciudades. */
  cityIds?: string[];
  category?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  moment?: EventMoment;
  ticketType?: TicketTypeFilter;
  /** Filtro "Ahora" del banner: lo que está en curso o empieza esta noche.
   * Lo resuelve el cliente (useEvents); cambiar la fecha lo quita. */
  now?: boolean;
}

export interface EventCreateInput {
  title: string;
  description?: string;
  date: string;
  time: string;
  time_end?: string | null; // Opcional — vacío/null = sin hora de fin
  date_end: string; // Etapa 10b — obligatorio
  categories: string[];
  /** Ciudad del evento — Etapa 7a. Sin ella, el backend usa la ciudad del organizador. */
  city_id?: string;
  // Etapa 7b — uno de los tres, nunca vacíos: location_id (lugar
  // precargado, Tab A), location_data (dirección + mapa, Tab B) o
  // location_text (dirección como texto libre, sin Location — fallback).
  location_id?: string;
  location_data?: LocationDataInput;
  location_text?: string;
  ticket_type: TicketType;
  // null = limpiar un precio ya guardado (solo tiene efecto en edición —
  // ver EventForm.tsx onSubmit: el backend distingue "no viene en el
  // payload" de "viene en null", y en una edición hace falta lo segundo
  // para poder sacar un price_at_door ya cargado al cambiar price_mode).
  price_at_door?: number | null;
  price_advance?: number;
  price_mode?: PriceMode;
  available_on_site?: boolean;
  contact_whatsapp?: string;
  contact_instagram?: string;
  contact_facebook?: string; // Etapa 12a
  contact_web?: string;
  contact_email?: string;
  /** Link externo con el cronograma/actividades completo (web propia,
   * Instagram, Linktree) — ver EventDetailView y a_revisar.md. */
  info_url?: string;
  /** Solo tiene efecto si quien publica es admin: crea el evento en nombre de este organizador. */
  organizer_id?: string;
  /**
   * El backend siempre lo fuerza a "gratis" (ver create_event) — ya no hay
   * planes pagos de evento para elegir. PublishEventButton (resumen del
   * alta) siempre manda "gratis" acá.
   */
  plan?: EventPlan;
}

// Etapa 10b-2: is_active no forma parte de EventCreateInput (solo tiene
// sentido en un evento ya existente) — se agrega acá.
export type EventUpdateInput = Partial<EventCreateInput> & { is_active?: boolean };

export interface EventFeaturedUpdateInput {
  is_featured: boolean;
  featured_until?: string | null;
}

/**
 * Evento visto por su propio organizador ("Mis eventos") — agrega
 * `instance_group_id`/`created_at`, que nunca van en `Event` (vista
 * pública) — feature "Duplicar evento".
 */
export interface OrganizerEvent extends Event {
  instance_group_id: string | null;
  created_at: string;
  flyer_pending_url: string | null;
  flyer_status: FlyerStatus;
  flyer_rejection_reason: string | null;
}

export interface EventsByStatus {
  pending: OrganizerEvent[];
  approved: OrganizerEvent[];
  rejected: OrganizerEvent[];
}

export interface AdminEvent extends Event {
  organizer_public_name: string;
  // is_active ya viene de Event desde la Etapa 10b-2 (antes era exclusivo de acá).
  /** Borrado lógico (migración 0036) — solo llega con `include_deleted`. */
  deleted_at: string | null;
  organizer_subscription: OrganizerSubscriptionStatus | null;
  /** Feature "Duplicar evento" — nunca en `Event` (vista pública). */
  instance_group_id: string | null;
  created_at: string;
  flyer_pending_url: string | null;
  flyer_status: FlyerStatus;
  flyer_rejection_reason: string | null;
}

export interface AdminEventFilters {
  status?: EventStatus;
  city_id?: string;
  category?: string;
  plan?: EventPlan;
  search?: string;
  date_from?: string;
  date_to?: string;
  organizer_id?: string;
  /** Trae todas las instancias de este grupo (eventos duplicados entre sí),
   * sin importar el resto de los filtros — usado por InstanceBadge. */
  instance_group_id?: string;
  /** Mostrar también los eventos eliminados (por defecto se ocultan). */
  include_deleted?: boolean;
}

export const STATUS_OPTIONS: { value: EventStatus; label: string }[] = [
  { value: "pending", label: "Pendiente" },
  { value: "approved", label: "Aprobado" },
  { value: "rejected", label: "Rechazado" },
];

export const PLAN_OPTIONS: { value: EventPlan; label: string }[] = [
  { value: "gratis", label: "Gratis" },
  { value: "dest", label: "Destacado" },
  { value: "pro", label: "Destacado Plus" },
];

export const TICKET_TYPE_OPTIONS: { value: TicketType; label: string }[] = [
  { value: "gratis", label: "Gratis" },
  { value: "pago", label: "Pago en puerta" },
  { value: "anticipo", label: "Con anticipo" },
];

/** Categoría del catálogo dinámico (GET /api/categories) — Etapa 12a. */
export interface Category {
  id: string;
  key: string;
  name: string;
  emoji: string | null;
  color: string | null;
  sort_order: number;
}

export interface CategoryAdmin extends Category {
  is_active: boolean;
  created_at: string;
}

export interface CategoryCreateInput {
  key: string;
  name: string;
  emoji?: string;
  color?: string;
  sort_order?: number;
}

export type CategoryUpdateInput = Omit<CategoryCreateInput, "key">;

/** Fallback hardcodeado — usado si GET /api/categories falla (degradación
 * elegante, ver useCategoryCatalog) y en los pocos lugares que todavía no
 * migraron a la lista dinámica. */
export const EVENT_CATEGORIES: { value: string; label: string }[] = [
  { value: "musica", label: "Música en vivo" },
  { value: "fiesta", label: "Fiesta / Baile" },
  { value: "teatro", label: "Teatro" },
  { value: "feria", label: "Feria" },
  { value: "dj", label: "DJ / Electrónica" },
  { value: "milonga", label: "Milonga / Tango" },
  { value: "pena", label: "Peña folclórica" },
  { value: "standup", label: "Stand up" },
  { value: "arte", label: "Exposición / Arte" },
  { value: "recital", label: "Recital" },
  { value: "cine", label: "Cine" },
  { value: "infantil", label: "Infantil" },
  { value: "deportes", label: "Deportes" },
];
