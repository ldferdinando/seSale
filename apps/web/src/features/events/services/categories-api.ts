import { apiGet } from "@/lib/api-client";
import { cityQueryParams } from "@/lib/city-selection";
import type { Category } from "@/features/events/types";

export async function fetchCategories(): Promise<Category[]> {
  return apiGet<Category[]>("/api/categories");
}

/** Etapa 13a — conteo de eventos aprobados, activos y futuros por categoría
 * activa en las ciudades pedidas. Response: `{ "<key>": <count>, ... }`. */
export async function fetchCategoryCounts(cityIds: string[] | undefined): Promise<Record<string, number>> {
  return apiGet<Record<string, number>>("/api/categories/counts", cityQueryParams(cityIds));
}
