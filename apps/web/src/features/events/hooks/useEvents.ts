import { useQuery } from "@tanstack/react-query";

import { isOnTonight } from "@/features/events/lib/eventTiming";
import { fetchEvents } from "@/features/events/services/events-api";
import type { EventFiltersState } from "@/features/events/types";

interface UseEventsOptions {
  /** false pausa el fetch — ej. mientras no hay ciudad activa (Etapa 7a). Default: true. */
  enabled?: boolean;
}

export function useEvents(filters: EventFiltersState, options: UseEventsOptions = {}) {
  const { now: tonightOnly, ...rest } = filters;
  // "Ahora" se recorta por hora en el cliente sobre el listado de próximos
  // eventos (sin fecha: a las 23:00 incluye lo que arranca 00:30).
  const query: EventFiltersState = tonightOnly ? { ...rest, dateFrom: undefined, dateTo: undefined } : rest;

  return useQuery({
    queryKey: ["events", query],
    queryFn: () => fetchEvents(query),
    select: tonightOnly
      ? (events) => {
          const now = new Date();
          return events.filter((event) => isOnTonight(event, now));
        }
      : undefined,
    enabled: options.enabled ?? true,
    // Al cambiar de ciudad (GPS que resuelve después de la default, o el
    // selector del Navbar) se mantiene el listado anterior hasta que llega el
    // nuevo, en vez de volver al skeleton. Cambios de otros filtros no.
    placeholderData: (previousData, previousQuery) => {
      const previousFilters = previousQuery?.queryKey[1] as EventFiltersState | undefined;
      return previousFilters && String(previousFilters.cityIds) !== String(filters.cityIds)
        ? previousData
        : undefined;
    },
  });
}
