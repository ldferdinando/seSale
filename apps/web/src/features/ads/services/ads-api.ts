import { apiGet } from "@/lib/api-client";
import { cityQueryParams } from "@/lib/city-selection";
import type { AdSection, AdSlot } from "@/features/ads/types";

export async function fetchAdSlots(
  cityIds: string[] | undefined,
  section: AdSection,
  categoryKey?: string | null,
): Promise<AdSlot[]> {
  return apiGet<AdSlot[]>("/api/ads", {
    ...cityQueryParams(cityIds),
    section,
    ...(categoryKey ? { category_key: categoryKey } : {}),
  });
}
