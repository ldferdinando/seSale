import { useQuery } from "@tanstack/react-query";

import { fetchGastroPlaces } from "@/features/gastro/services/gastro-api";
import type { GastroPlace } from "@/features/gastro/types";

interface UseGastroPlacesParams {
  /** Sin especificar = todas las ciudades. */
  cityIds: string[] | undefined;
  /** false mientras no se sabe qué ciudades filtrar. */
  enabled: boolean;
  gastroType?: string | null;
  search?: string;
  hasDelivery?: boolean;
  hasReservations?: boolean;
  priceRange?: string | null;
}

interface UseGastroPlacesReturn {
  places: GastroPlace[];
  isLoading: boolean;
  error: Error | null;
}

/**
 * Centraliza el fetch de lugares gastronómicos (GET /api/gastro) — Etapa 8e.
 * Mismo patrón que useBannerSlots/useEvents: TanStack Query, enabled solo
 * con ciudad activa.
 */
export function useGastroPlaces({
  cityIds,
  enabled,
  gastroType,
  search,
  hasDelivery,
  hasReservations,
  priceRange,
}: UseGastroPlacesParams): UseGastroPlacesReturn {
  const { data, isLoading, error } = useQuery({
    queryKey: ["gastro", cityIds ?? "all", gastroType, search, hasDelivery, hasReservations, priceRange],
    queryFn: () =>
      fetchGastroPlaces({
        city_ids: cityIds,
        gastro_type: gastroType ?? undefined,
        search: search || undefined,
        has_delivery: hasDelivery,
        has_reservations: hasReservations,
        price_range: priceRange ?? undefined,
      }),
    enabled,
    staleTime: 2 * 60 * 1000,
  });

  return {
    places: data ?? [],
    isLoading: enabled && isLoading,
    error: error as Error | null,
  };
}
