"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { Search, Sun, Ticket, X } from "lucide-react";

import { DateFilter } from "@/features/events/components/DateFilter";
import { MomentPills } from "@/features/events/components/MomentPills";
import type { EventFiltersState, TicketTypeFilter } from "@/features/events/types";
import { cn } from "@/lib/utils";

interface EventFiltersProps {
  filters: EventFiltersState;
  onChange: (filters: EventFiltersState) => void;
  /** Etapa "Labels transversales + orden de filtros": en seSALE.html los
   * chips de categoría van entre el filtro de fecha y el de momento, dentro
   * del mismo bloque de filtros — se inyectan acá en vez de fijar el orden
   * dentro de page.tsx, para no duplicar el layout de filtros. */
  categorySlot?: ReactNode;
}

/** Etapa 11b — Parte 3c: cuenta solo los filtros "de chip" (categoría, fecha,
 * momento, tipo de entrada) — la búsqueda de texto libre no cuenta como
 * filtro activo acá. */
function countActiveFilters(filters: EventFiltersState): number {
  return [filters.category, filters.dateFrom || filters.dateTo, filters.moment, filters.ticketType].filter(
    Boolean,
  ).length;
}

/** Debounce del buscador: mismo valor que LocationPicker / lugares. */
export const SEARCH_DEBOUNCE_MS = 300;
/** Coherente con SEARCH_MIN_LENGTH del backend (event_service.py): por debajo
 * el filtro se ignora allá, así que no tiene sentido pegarle a la red. */
export const SEARCH_MIN_LENGTH = 3;

export const TICKET_TYPE_OPTIONS: { value: TicketTypeFilter | undefined; label: string }[] = [
  { value: undefined, label: "Todos" },
  { value: "gratis", label: "Gratis" },
  { value: "pago", label: "Pago" },
];

export function EventFilters({ filters, onChange, categorySlot }: EventFiltersProps) {
  // El input escribe en estado local; recién después del debounce (y con
  // SEARCH_MIN_LENGTH caracteres) se propaga a `filters.search`, que es lo
  // que dispara el request en useEvents. Antes iba un GET por tecla.
  const [searchInput, setSearchInput] = useState(filters.search ?? "");
  const latestRef = useRef({ filters, onChange });
  latestRef.current = { filters, onChange };

  useEffect(() => {
    const timeout = setTimeout(() => {
      const trimmed = searchInput.trim();
      const nextSearch = trimmed.length >= SEARCH_MIN_LENGTH ? trimmed : undefined;
      const { filters: currentFilters, onChange: emit } = latestRef.current;
      if (nextSearch === currentFilters.search) return;
      emit({ ...currentFilters, search: nextSearch });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [searchInput]);

  function clearAllFilters() {
    onChange({
      ...filters,
      category: undefined,
      dateFrom: undefined,
      dateTo: undefined,
      moment: undefined,
      ticketType: undefined,
      now: undefined,
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3.5 py-2.5">
        <Search className="h-4 w-4 flex-shrink-0 text-ink-5" aria-hidden />
        <input
          type="text"
          aria-label="Buscar"
          placeholder="Buscar evento, lugar, artista..."
          className="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-ink-5"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
      </div>

      <DateFilter filters={filters} onChange={onChange} />

      {categorySlot}

      {/* Etapa 11b — Parte 3c: los chips de día/noche viven en la sección de
          filtros del listado (debajo de categorías), igual que seSALE.html
          (.fwrap "¿En qué momento?"). */}
      <div className="flex flex-col gap-1.5">
        <p className="flex items-center gap-1.5 border-l-[3px] border-brand-pink pl-[10px] text-[13px] font-bold uppercase tracking-[1.6px] text-brand-lime">
          <Sun className="h-3.5 w-3.5 text-primary" aria-hidden />
          ¿En qué momento?
        </p>
        <MomentPills
          value={filters.moment}
          onChange={(moment) => onChange({ ...filters, moment })}
        />
      </div>

      {/* Etapa 12b — filtro de tipo de entrada. "Pago" incluye eventos con
          anticipo (lo resuelve el backend). */}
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
                onClick={() => onChange({ ...filters, ticketType: option.value })}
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

      {countActiveFilters(filters) >= 1 && (
        // Etapa "Listado compacto + limpiar filtros": antes era
        // `bg-surface-5 text-white` — en tema claro `--s5` es casi blanco,
        // así que el texto blanco quedaba prácticamente invisible (falla
        // WCAG AA). El texto usa `brand-pinkText` sobre `bg-card`: en tema
        // claro es un rosa más oscuro (el de marca daba 3,3:1), así que
        // llega a 4,5:1 en los dos modos. `min-h-10` (40px) para el área
        // táctil mínima.
        <button
          type="button"
          onClick={clearAllFilters}
          className="flex w-fit min-h-10 items-center gap-1.5 rounded-full border-2 border-primary bg-card px-4 text-xs font-bold text-brand-pinkText transition-colors hover:bg-brand-pinkText hover:text-primary-foreground"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
          Limpiar filtros ({countActiveFilters(filters)})
        </button>
      )}
    </div>
  );
}
