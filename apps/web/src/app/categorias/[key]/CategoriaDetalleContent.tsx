"use client";

import { CalendarX, Sun, Ticket, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";

import { AdGridPool } from "@/components/AdGridPool";
import { BannerSlot } from "@/components/BannerSlot";
import { Skeleton } from "@/components/ui/skeleton";
import { DateFilter } from "@/features/events/components/DateFilter";
import { EventList } from "@/features/events/components/EventList";
import { MomentPills } from "@/features/events/components/MomentPills";
import { TICKET_TYPE_OPTIONS } from "@/features/events/components/EventFilters";
import { useListReturn } from "@/features/events/hooks/useListReturn";
import { chipFiltersChanged, scrollToResults } from "@/features/events/lib/scrollToResults";
import type { Category, EventFiltersState } from "@/features/events/types";
import { useActiveCity } from "@/hooks/useActiveCity";
import { citiesPhrase } from "@/lib/city-selection";
import { useBannerSlots } from "@/hooks/useBannerSlots";
import { cn } from "@/lib/utils";

interface CategoriaDetalleContentProps {
  category: Category;
}

function CategoriaVacia({ categoryName, citiesText }: { categoryName: string; citiesText: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-surface-4 bg-surface-2 px-6 py-16 text-center">
      <CalendarX className="h-9 w-9 text-ink-5" aria-hidden />
      <p className="text-sm font-bold text-ink-3">
        No hay eventos de {categoryName} en {citiesText} por ahora.
      </p>
      <p className="text-xs text-ink-4">Revisá otras categorías o volvé pronto.</p>
      <Link
        href="/categorias"
        className="mt-2 rounded-full bg-primary px-4 py-2 text-xs font-bold text-primary-foreground"
      >
        Ver todas las categorías
      </Link>
    </div>
  );
}

/** Etapa 13a — eventos de una categoría. Reutiliza EventList + los filtros de
 * momento/fecha del home (sin el filtro de categoría, ya fijado por la ruta).
 * Etapa 13b — banners de la categoría (BANS_CAT[key]/ADS_GRID_CAT[key] en
 * seSALE.html, ver verCat()): banners wide específicos arriba de los
 * filtros, y tiles de grilla que reemplazan el listado mientras no haya
 * ningún filtro elegido (igual que verCat(): "Elegí un filtro para ver los
 * eventos" — antes de elegir, se muestra la publicidad de la categoría). */
export function CategoriaDetalleContent({ category }: CategoriaDetalleContentProps) {
  const { cityIds, isReady, isAll, selectedCities, cityNames } = useActiveCity();
  const citiesText = citiesPhrase(selectedCities, isAll);
  const [filters, setFilters] = useState<EventFiltersState>({});
  const resultsRef = useRef<HTMLDivElement>(null);
  // Remonta DateFilter (preset activo: estado local) al restaurar filtros
  // volviendo desde un evento.
  const [filtersKey, setFiltersKey] = useState(0);

  useListReturn(filters, (restored) => {
    setFilters(restored);
    setFiltersKey((k) => k + 1);
  });

  /** Mismo criterio que Home: un filtro nuevo lleva a los resultados. */
  function updateFilters(next: EventFiltersState) {
    const changed = chipFiltersChanged(filters, next);
    setFilters(next);
    if (changed) scrollToResults(() => resultsRef.current);
  }

  const wideBanners = useBannerSlots({ cityIds, enabled: isReady, section: "categoria-wide", category_key: category.key });
  const gridBanners = useBannerSlots({ cityIds, enabled: isReady, section: "categoria-grid", category_key: category.key });
  const gridPool = useMemo(() => gridBanners.slots.flatMap((slot) => slot.items), [gridBanners.slots]);
  const gridRotationIntervalSeconds = gridBanners.slots[0]?.rotation_interval_seconds ?? 5;

  const hasActiveFilters = Boolean(
    filters.moment || filters.dateFrom || filters.dateTo || filters.ticketType,
  );
  const showGridInsteadOfList = !hasActiveFilters && !gridBanners.isLoading && gridPool.length > 0;

  const effectiveFilters: EventFiltersState = {
    ...filters,
    category: category.key,
    cityIds,
  };

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-black tracking-tight text-foreground">
          {category.emoji ? `${category.emoji} ` : ""}
          {category.name}
        </h1>
        <p className="text-sm text-ink-4">
          Eventos de {category.name} en {citiesText}
        </p>
      </header>

      {/* Banners específicos de la categoría — sin placeholder si no hay
       * ninguno cargado (a diferencia de home/gastronomía/CategoriasContent):
       * es normal que una categoría todavía no tenga anunciantes propios. */}
      {wideBanners.isLoading ? (
        <div className="flex flex-col gap-2" data-testid="categoria-det-bans-loading">
          <Skeleton className="aspect-[3.2/1] w-full rounded-xl md:aspect-[3.88/1]" />
        </div>
      ) : (
        wideBanners.slots
          .filter((slot) => slot.items.length > 0)
          .map((slot) => <BannerSlot key={slot.id} slot={slot} className="mb-1" />)
      )}

      <div className="flex flex-col gap-4">
        <DateFilter key={filtersKey} filters={filters} onChange={updateFilters} />

        <div className="flex flex-col gap-1.5">
          <p className="flex items-center gap-1.5 border-l-[3px] border-brand-pink pl-[10px] text-[13px] font-bold uppercase tracking-[1.6px] text-brand-lime">
            <Sun className="h-3.5 w-3.5 text-primary" aria-hidden />
            ¿En qué momento?
          </p>
          <MomentPills
            value={filters.moment}
            onChange={(moment) => updateFilters({ ...filters, moment })}
          />
        </div>

        {/* Etapa "Labels transversales + orden de filtros" (Parte 3): tercer
            grupo de filtro que ya existía en Home (EventFilters.tsx) pero
            faltaba acá — reusa TICKET_TYPE_OPTIONS para no duplicar los
            valores, con su propio botón-group (se optó por no extraer todo
            el bloque a un componente compartido: es chico y el criterio de
            "hasActiveFilters"/reset difiere entre Home y esta vista — ver
            a_revisar.md). */}
        <div className="flex flex-col gap-1.5">
          <p className="flex items-center gap-1.5 border-l-[3px] border-brand-pink pl-[10px] text-[13px] font-bold uppercase tracking-[1.6px] text-brand-lime">
            <Ticket className="h-3.5 w-3.5 text-primary" aria-hidden />
            Tipo de entrada
          </p>
          <div className="flex gap-2" role="group" aria-label="Tipo de entrada">
            {TICKET_TYPE_OPTIONS.map((option) => {
              const active = (filters.ticketType ?? undefined) === option.value;
              return (
                <button
                  key={option.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => updateFilters({ ...filters, ticketType: option.value })}
                  className={cn(
                    "flex flex-1 items-center justify-center rounded-full border px-3 py-2 text-xs font-bold transition-colors",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-ink-2",
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Etapa "Cambios de diseño TIPO B v2.2" (punto 8): resetea los
            filtros de esta vista (momento + fecha) al estado "Todos" — no
            afecta la categoría, fijada por la ruta. */}
        {hasActiveFilters && (
          <button
            type="button"
            onClick={() => updateFilters({})}
            className="flex w-fit items-center gap-1.5 rounded-[20px] bg-surface-5 px-[13px] py-[5px] text-[11px] font-semibold text-white hover:bg-surface-6"
          >
            <X className="h-3 w-3" aria-hidden />
            Borrar filtros
          </button>
        )}
      </div>

      {/* Ancla de resultados: destino de scrollToResults al cambiar un
          filtro (la lista, o la leyenda de "sin eventos" en su lugar). */}
      <div ref={resultsRef} data-testid="categoria-results-anchor" className="scroll-mt-2">
        {showGridInsteadOfList ? (
          <AdGridPool items={gridPool} rotationIntervalSeconds={gridRotationIntervalSeconds} />
        ) : (
          <EventList
            filters={effectiveFilters}
            enabled={isReady}
            cityNames={cityNames}
            // Con filtros aplicados se usa la leyenda por defecto de EventList
            // ("Aún no se registran eventos", igual que Home); sin filtros se
            // mantiene la card con CTA a otras categorías.
            emptyState={
              hasActiveFilters ? undefined : (
                <CategoriaVacia categoryName={category.name} citiesText={citiesText} />
              )
            }
          />
        )}
      </div>
    </div>
  );
}
