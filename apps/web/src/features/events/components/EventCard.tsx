import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { Clock, Crown, MapPin, Star } from "lucide-react";
import Image from "next/image";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useCategoryCatalog } from "@/features/events/hooks/useCategoryCatalog";
import { CATEGORY_STYLES, DEFAULT_CATEGORY_STYLE } from "@/features/events/lib/categoryStyles";
import { multiDayLabel, ongoingLabel } from "@/features/events/lib/eventTiming";
import { EVENT_CATEGORIES, type Event } from "@/features/events/types";
import { useNow } from "@/hooks/useNow";
import { isOptimizableMediaUrl, resolveMediaUrl } from "@/lib/media";
import { argentinaTodayIso, formatEventDateRange } from "@/lib/date-helpers";
import { cn } from "@/lib/utils";
import { eventPlaceLabel } from "@/features/events/lib/eventLocation";

const VISIBLE_CATEGORY_BADGES = 2;

/**
 * Badges de categoría del evento: las primeras 2, con "+N" si hay más.
 * Etapa 10b-1: ya no se renderiza dentro de `EventCard` (seSALE.html no
 * muestra badges debajo del nombre en la fila, solo `.etipo` arriba) — se
 * deja exportado por si se necesita en otro lado.
 */
export function CategoryBadges({ categories }: { categories: string[] }) {
  const visible = categories.slice(0, VISIBLE_CATEGORY_BADGES);
  const remaining = categories.length - visible.length;

  return (
    <div className="flex flex-wrap items-center gap-1">
      {visible.map((category) => {
        const style = CATEGORY_STYLES[category] ?? DEFAULT_CATEGORY_STYLE;
        const label = EVENT_CATEGORIES.find((c) => c.value === category)?.label ?? category;
        return (
          <span
            key={category}
            className="rounded-full px-2 py-0.5 text-[9px] font-bold text-white"
            style={{ backgroundColor: style.color }}
          >
            {label}
          </span>
        );
      })}
      {remaining > 0 && (
        <span className="rounded-full bg-surface-5 px-2 py-0.5 text-[9px] font-bold text-ink-4">+{remaining}</span>
      )}
    </div>
  );
}

/**
 * Badge de plan (texto "Destacado"/"Destacado Plus"). Ya no lo usa
 * `EventCard` (ver nota de la miniatura, Etapa "Listado compacto") — se
 * mantiene porque lo sigue usando `AdminFeaturedPanel.tsx` (listado interno
 * de admin, fuera del alcance de esa etapa).
 */
export function PlanBadge({ plan }: { plan: Event["plan"] }) {
  if (plan === "pro") {
    return (
      <Badge variant="pro" className="flex-shrink-0 gap-1">
        <Crown className="h-3 w-3" aria-hidden />
        Destacado Plus
      </Badge>
    );
  }
  if (plan === "dest") {
    return (
      <Badge variant="default" className="flex-shrink-0 gap-1">
        <Star className="h-3 w-3" aria-hidden />
        Destacado
      </Badge>
    );
  }
  return null;
}

interface EventCardProps {
  event: Event;
  /** Día que se está mirando ("YYYY-MM-DD"), para "Día 2 de 3". Default: hoy. */
  viewDay?: string;
  /** Solo cuando se listan varias ciudades. */
  cityName?: string;
}

// Ancho fijo de la miniatura, en proporción 4:5 (igual que el flyer completo
// de EventDetailView) — 64px de ancho × 80px de alto. Mismo tamaño para
// todos los eventos, tengan o no flyer, así las filas quedan alineadas.
// `sizes` le pide a next/image esta variante chica (coincide con
// `imageSizes: [128, 384]` de next.config.js: 128 para 1x, 384 para 2x),
// nunca la de 1080 que usa EventDetailView para el flyer completo.
const THUMBNAIL_WIDTH_PX = 64;

export function EventCard({ event, viewDay, cityName }: EventCardProps) {
  const now = useNow();
  const ongoing = event.is_active ? ongoingLabel(event, now) : null;
  const dayLabel = multiDayLabel(event, viewDay ?? argentinaTodayIso());
  const eventDate = parseISO(event.date);
  const category = event.categories[0];
  const { categories } = useCategoryCatalog();
  const style = CATEGORY_STYLES[category] ?? DEFAULT_CATEGORY_STYLE;
  const categoryLabel = categories.find((c) => c.key === category)?.name ?? category;
  const CategoryIcon = style.icon;
  // Etapa "publicación libre": `event.flyer_url` nunca es un flyer sin
  // aprobar (lo filtra el backend).
  const flyerUrl = event.flyer_url ? resolveMediaUrl(event.flyer_url) : null;

  // Etapa 10c: rango completo de horario (ver formatEventDateRange).
  const dateRange = formatEventDateRange(event.date, event.time, event.date_end, event.time_end);

  const inactiveBadge = !event.is_active && (
    <span
      data-testid="event-inactive-badge"
      className="flex-shrink-0 rounded-full bg-surface-5 px-2 py-0.5 text-[9px] font-bold text-ink-3"
    >
      Dado de baja
    </span>
  );

  return (
    <Link
      href={`/eventos/${event.id}`}
      data-testid="event-card-link"
      // Fila compacta con separador entre eventos (.evi border-bottom en
      // seSALE.html), sin borde en el último (:last-child) — Etapa "Listado
      // compacto": una sola variante de fila para todos los eventos, tengan
      // o no flyer. Va en el <Link> y no en la Card porque el Link es el
      // hijo directo de la lista (así `last:` aplica) y la Card tiene
      // rounded-xl (curvaría las puntas del borde). El foco de teclado va acá
      // también, porque toda la fila es un único control clickeable.
      className="block rounded-xl border-b border-eviSep last:border-b-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <Card
        data-testid="event-card"
        className={cn(
          "overflow-hidden border-transparent bg-transparent transition-colors hover:border-primary/40",
          // Etapa 10b-2: eventos dados de baja por el organizador — solo
          // pueden llegar acá vía /mis-eventos (el listado público ya los
          // filtra), atenuados para que se note que no están visibles.
          !event.is_active && "opacity-50",
        )}
      >
        <CardContent className="flex items-start gap-3.5 p-3">
          <div
            data-testid="event-card-thumbnail"
            className="relative aspect-[4/5] w-16 flex-shrink-0 overflow-hidden rounded-lg bg-surface-3"
          >
            {flyerUrl ? (
              // P0-4 — next/image, lazy por defecto (ninguna miniatura se
              // marca `priority`: ni siquiera las primeras visibles piden la
              // variante grande). `sizes` fija el ancho real de la miniatura
              // (THUMBNAIL_WIDTH_PX), no el de la columna completa, para que
              // el navegador pida 128w (1x) o 384w (2x) en vez de la de
              // 1080w que usa el flyer completo de la ficha.
              <Image
                src={flyerUrl}
                alt={event.title}
                fill
                sizes={`${THUMBNAIL_WIDTH_PX}px`}
                unoptimized={!isOptimizableMediaUrl(flyerUrl)}
                className="object-cover"
              />
            ) : (
              // Sin flyer: placeholder del mismo tamaño, con el color e
              // ícono de la categoría del evento (CATEGORY_STYLES) — así
              // todas las filas quedan alineadas igual.
              <div
                data-testid="event-card-thumbnail-placeholder"
                className="flex h-full w-full items-center justify-center"
                style={{ backgroundColor: `${style.color}26` }}
              >
                <CategoryIcon className="h-6 w-6" style={{ color: style.color }} aria-hidden />
              </div>
            )}
          </div>

          <div className="flex min-w-[40px] flex-col items-center text-center">
            <span className="text-lg font-extrabold leading-none tracking-tight text-primary">
              {format(eventDate, "d")}
            </span>
            <span className="mt-1 text-xs font-extrabold uppercase tracking-wider text-ink-3">
              {format(eventDate, "MMM", { locale: es })}
            </span>
          </div>

          <div className="min-w-0 flex-1">
            {(categoryLabel || dayLabel) && (
              <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                <span
                  className="truncate text-xs font-extrabold uppercase tracking-[0.6px]"
                  style={{ color: style.color }}
                >
                  {categoryLabel}
                </span>
                {dayLabel && (
                  <span
                    data-testid="event-day-badge"
                    className="flex-shrink-0 rounded-full bg-surface-5 px-2 py-0.5 text-[10px] font-bold text-ink-3"
                  >
                    {dayLabel}
                  </span>
                )}
              </p>
            )}
            <p className="flex min-w-0 items-start gap-1.5 text-base font-bold text-foreground">
              <span className="line-clamp-2 min-w-0 flex-1 leading-snug">{event.title}</span>
              {inactiveBadge}
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-4">
              {/* Etapa "Cambios de diseño TIPO B v2.2" (punto 9): hora y
                  lugar por separado — la hora destacada en negrita y color
                  principal (antes ambos heredaban `text-ink-4` del <p>
                  padre, sin distinguirse del nombre del lugar). Los datos ya
                  vienen estructurados en el modelo (`event.date`/`time`/
                  `location.name`, ver EventLocation en types/index.ts) —
                  sin parseo de string combinado tipo `rLugLinea`. */}
              <span
                data-testid="event-card-hour"
                className="flex min-w-0 items-center gap-1 font-bold text-primary"
              >
                <Clock className="h-3 w-3 flex-shrink-0" aria-hidden />
                {/* Un solo span: el rango largo de un evento de varios días
                    baja de línea en vez de cortarse. */}
                <span>{dateRange} hs</span>
              </span>
              {ongoing && (
                <span
                  data-testid="event-ongoing-badge"
                  className="flex flex-shrink-0 items-center gap-1 rounded-full border border-primary px-2 py-0.5 text-[10px] font-bold text-brand-pinkText"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden />
                  {ongoing}
                </span>
              )}
              <span className="flex min-w-0 items-center gap-1 truncate">
                <MapPin className="h-3 w-3 flex-shrink-0 text-primary" aria-hidden />
                <span className="truncate">{eventPlaceLabel(event)}</span>
              </span>
              {/* Aparte del lugar para que no se corte cuando el nombre es largo. */}
              {cityName && (
                <span
                  data-testid="event-card-city"
                  className="flex-shrink-0 rounded-full bg-surface-5 px-2 py-0.5 text-[11px] font-bold text-ink-2"
                >
                  {cityName}
                </span>
              )}
            </p>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}
