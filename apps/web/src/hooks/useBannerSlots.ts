import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { fetchAdSlots } from "@/features/ads/services/ads-api";
import type { AdSection, AdSlot } from "@/features/ads/types";

interface UseBannerSlotsParams {
  /** Sin especificar = todas las ciudades. */
  cityIds: string[] | undefined;
  section: AdSection;
  /** Solo importa para section="categoria-wide"/"categoria-grid" — Etapa
   * 13b. Sin especificar (o null): banners generales (category_key=NULL).
   * Con un key: banners específicos de esa categoría. */
  category_key?: string | null;
  /** false mientras no se sabe qué ciudades filtrar. */
  enabled: boolean;
}

interface UseBannerSlotsReturn {
  slots: AdSlot[];
  isLoading: boolean;
  error: Error | null;
}

/**
 * Centraliza el fetch de banners (GET /api/ads) para que cualquier pantalla
 * los pueda consumir — Etapa 8d. Los banners no cambian frecuentemente, de
 * ahí el staleTime largo.
 */
export function useBannerSlots({
  cityIds,
  section,
  category_key,
  enabled,
}: UseBannerSlotsParams): UseBannerSlotsReturn {
  const { data, isLoading, error } = useQuery({
    queryKey: ["banners", cityIds ?? "all", section, category_key ?? null],
    queryFn: () => fetchAdSlots(cityIds, section, category_key),
    enabled,
    staleTime: 5 * 60 * 1000,
    // Cambio de ciudad: se mantienen los banners anteriores hasta tener los nuevos (sin flash de skeleton).
    placeholderData: keepPreviousData,
  });

  return {
    slots: data ?? [],
    isLoading: enabled && isLoading,
    error: error as Error | null,
  };
}
