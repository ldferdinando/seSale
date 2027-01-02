import { useQuery } from "@tanstack/react-query";

import { fetchCategoryCounts } from "@/features/events/services/categories-api";

const FIVE_MINUTES = 5 * 60 * 1000;

/**
 * Etapa 13a — conteo de eventos por categoría para las ciudades elegidas
 * (`undefined` = todas), usado por la grilla de `/categorias`. `counts` es `{}`
 * mientras la query está en vuelo o con `enabled: false` (ciudad detectándose).
 */
export function useCategoryCounts(cityIds: string[] | undefined, enabled: boolean) {
  const query = useQuery({
    queryKey: ["category-counts", cityIds ?? "all"],
    queryFn: () => fetchCategoryCounts(cityIds),
    enabled,
    staleTime: FIVE_MINUTES,
  });

  return {
    counts: query.data ?? {},
    isLoading: query.isLoading,
    isError: query.isError,
  };
}
