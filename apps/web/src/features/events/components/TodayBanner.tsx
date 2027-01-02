"use client";

import { format } from "date-fns";
import { es } from "date-fns/locale";
import { CalendarDays } from "lucide-react";

import { useEvents } from "@/features/events/hooks/useEvents";
import { isNightTime } from "@/features/events/lib/eventTiming";
import { useActiveCity } from "@/hooks/useActiveCity";
import { useNow } from "@/hooks/useNow";
import { citiesPhrase } from "@/lib/city-selection";

interface TodayBannerProps {
  onClick: () => void;
}

/**
 * "¿Qué hay hoy?" (de día) vs. "Ahora" (de 20:00 a 06:59 hora argentina) —
 * se calcula en el cliente. De noche cuenta lo que está en curso más lo que
 * empieza antes de las 07:00 (filtro `now`); de día, lo de hoy.
 */
export function TodayBanner({ onClick }: TodayBannerProps) {
  const now = useNow();
  const today = format(now, "yyyy-MM-dd");
  const isNight = isNightTime(now);
  const { cityIds, isReady, isAll, selectedCities } = useActiveCity();

  const { data } = useEvents(
    {
      cityIds,
      ...(isNight ? { now: true } : { dateFrom: today, dateTo: today }),
    },
    { enabled: isReady },
  );
  const count = data?.length ?? 0;

  return (
    <button
      type="button"
      onClick={onClick}
      className="mx-4 mt-3.5 flex w-[calc(100%-2rem)] items-center gap-3 rounded-2xl bg-primary p-4 text-left"
    >
      <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-white/20">
        <CalendarDays className="h-5 w-5 text-white" aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-white">{isNight ? "Ahora" : "¿Qué hay hoy?"}</p>
        <p className="mt-0.5 truncate text-xs text-white/60">{format(now, "EEEE d 'de' MMMM", { locale: es })}</p>
        {isReady && (
          <p className="mt-0.5 line-clamp-2 text-xs text-white/60 first-letter:uppercase">
            {citiesPhrase(selectedCities, isAll)}
          </p>
        )}
      </div>
      <span className="flex-shrink-0 whitespace-nowrap rounded-full bg-white/20 px-3 py-1 text-xs font-bold text-white">
        {count === 1 ? "1 plan" : `${count} planes`}
      </span>
    </button>
  );
}
