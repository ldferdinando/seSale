"use client";

import { useEffect, useState } from "react";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import {
  ArrowRight,
  Calendar as CalendarIcon,
  CalendarPlus,
  CalendarRange,
  CalendarSearch,
  LayoutGrid,
  Moon,
  Sun,
  X,
  type LucideIcon,
} from "lucide-react";

import { Calendar } from "@/components/ui/calendar";
import { DATE_PRESETS, getDateRangeForPreset, type DatePreset } from "@/features/events/lib/dateRanges";
import type { EventFiltersState } from "@/features/events/types";
import { cn } from "@/lib/utils";

const PRESET_LABELS: Record<DatePreset, { label: string; icon: LucideIcon }> = {
  hoy: { label: "Esta noche", icon: Moon },
  manana: { label: "Mañana", icon: Sun },
  finde: { label: "Este finde", icon: CalendarRange },
  semana: { label: "Esta semana", icon: CalendarIcon },
  mes: { label: "Este mes", icon: CalendarIcon },
};

interface DateFilterProps {
  filters: EventFiltersState;
  onChange: (filters: EventFiltersState) => void;
}

function presetForRange(filters: EventFiltersState): DatePreset | null {
  if (!filters.dateFrom || !filters.dateTo) return null;
  return (
    DATE_PRESETS.find((preset) => {
      const range = getDateRangeForPreset(preset);
      return range.dateFrom === filters.dateFrom && range.dateTo === filters.dateTo;
    }) ?? null
  );
}

export function DateFilter({ filters, onChange }: DateFilterProps) {
  const [showCalendar, setShowCalendar] = useState(false);
  const [selectedDay, setSelectedDay] = useState<Date | undefined>();
  // Al montar con un rango ya aplicado (filtros restaurados al volver desde
  // un evento, ver useListReturn) se marca el preset que coincide.
  const [activePreset, setActivePreset] = useState<DatePreset | null>(() => presetForRange(filters));

  // Etapa 11b — Parte 3c: si el filtro de fecha se limpia desde afuera (ej.
  // "Limpiar filtros" en EventFilters, que resetea todo el EventFiltersState
  // de una), este componente no se entera solo — activePreset/selectedDay
  // son estado local y quedaban con el preset marcado como activo aunque el
  // filtro real ya estuviera vacío.
  useEffect(() => {
    if (!filters.dateFrom && !filters.dateTo) {
      setActivePreset(null);
      setSelectedDay(undefined);
    }
  }, [filters.dateFrom, filters.dateTo]);

  const noDateFilter = !filters.dateFrom && !filters.dateTo;

  function applyPreset(preset: DatePreset) {
    const range = getDateRangeForPreset(preset);
    setActivePreset(preset);
    setSelectedDay(undefined);
    setShowCalendar(false);
    onChange({ ...filters, ...range, now: undefined });
  }

  function clearDate() {
    setActivePreset(null);
    setSelectedDay(undefined);
    onChange({ ...filters, dateFrom: undefined, dateTo: undefined, now: undefined });
  }

  function selectAll() {
    setShowCalendar(false);
    clearDate();
  }

  function applyCalendarDay() {
    if (!selectedDay) return;
    const iso = format(selectedDay, "yyyy-MM-dd");
    setActivePreset(null);
    onChange({ ...filters, dateFrom: iso, dateTo: iso, now: undefined });
    setShowCalendar(false);
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-1.5 border-l-[3px] border-brand-pink pl-[10px] text-[13px] font-bold uppercase tracking-[1.6px] text-brand-lime">
        <CalendarIcon className="h-3.5 w-3.5 text-primary" aria-hidden />
        ¿Cuándo?
      </p>

      <div className="flex flex-wrap gap-2" role="group" aria-label="¿Cuándo?">
        {/* Chip "Todos" — primera opción, activa por defecto (sin filtro de
            fecha). Elegir otra opción la desactiva; tocarla de nuevo quita
            cualquier filtro de fecha aplicado (preset o día del calendario). */}
        <button
          type="button"
          aria-pressed={noDateFilter}
          onClick={selectAll}
          className={cn(
            "flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-semibold transition-colors",
            noDateFilter ? "bg-primary text-primary-foreground" : "bg-surface-5 text-ink-1 hover:bg-surface-6",
          )}
        >
          <LayoutGrid className="h-3.5 w-3.5" aria-hidden />
          Todos
        </button>

        {DATE_PRESETS.map((preset) => {
          const { label, icon: Icon } = PRESET_LABELS[preset];
          const on = activePreset === preset;
          return (
            <button
              key={preset}
              type="button"
              aria-pressed={on}
              onClick={() => applyPreset(preset)}
              className={cn(
                "flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-semibold transition-colors",
                on ? "bg-primary text-primary-foreground" : "bg-surface-5 text-ink-1 hover:bg-surface-6",
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden />
              {label}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setShowCalendar((s) => !s)}
          className={cn(
            "flex items-center gap-1.5 whitespace-nowrap rounded-full border-[1.5px] border-brand-pink px-3.5 py-2 text-xs font-semibold transition-colors",
            showCalendar ? "bg-brand-pink text-white" : "bg-brand-pinkBg text-brand-pink",
          )}
        >
          <CalendarPlus className="h-3.5 w-3.5" aria-hidden />
          Elegir fecha
        </button>
      </div>

      {showCalendar && (
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface-1 p-3.5">
          {/* Header del panel de fecha — igual que .fp-hd de seSALE.html:
              título + botón "Limpiar" (.btn-limp) que resetea solo la fecha. */}
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-[13px] font-bold text-white">
              <CalendarSearch className="h-4 w-4 text-primary" aria-hidden />
              Elegí un día o un rango
            </span>
            <button
              type="button"
              onClick={clearDate}
              className="flex items-center gap-1 rounded-[20px] bg-surface-5 px-[13px] py-[5px] text-[11px] font-semibold text-white hover:bg-surface-6"
            >
              <X className="h-2.5 w-2.5" aria-hidden />
              Limpiar
            </button>
          </div>
          <Calendar selected={selectedDay} onSelect={setSelectedDay} />
          {selectedDay && (
            <div className="flex items-center justify-between rounded-lg border border-primary bg-brand-pinkBg px-3.5 py-2.5">
              <span className="flex items-center gap-2 text-sm font-bold text-primary">
                <CalendarIcon className="h-4 w-4" aria-hidden />
                {format(selectedDay, "EEEE d 'de' MMMM", { locale: es })}
              </span>
              <button
                type="button"
                onClick={applyCalendarDay}
                className="flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground"
              >
                Ver eventos
                <ArrowRight className="h-3 w-3" aria-hidden />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
