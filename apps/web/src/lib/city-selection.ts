/**
 * Selección de una o varias ciudades: cómo se guarda, cómo viaja en la URL
 * (`?ciudades=general-roca,cipolletti` o `?ciudades=todas`), cómo se manda a
 * la API y cómo se nombra en los textos. La detección de la ciudad más
 * cercana sigue en `city-detection.ts`.
 */
import type { City } from "@/features/auth/types";

export const CITY_SELECTION_STORAGE_KEY = "sesale_selected_city_ids";
export const CITY_URL_PARAM = "ciudades";
const ALL_URL_VALUE = "todas";

/** "all" = "Todas las ciudades"; si no, ids de las ciudades elegidas. */
export type CitySelection = "all" | string[];

/** "General Fernández Oro" → "general-fernandez-oro". */
export function citySlug(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Descarta los ids que ya no están activos; `null` si no queda ninguno. */
function knownIds(ids: unknown[], cities: City[]): string[] | null {
  const found = cities.filter((city) => ids.includes(city.id)).map((city) => city.id);
  return found.length > 0 ? found : null;
}

export function loadSelection(cities: City[]): CitySelection | null {
  if (typeof window === "undefined") return null;
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(CITY_SELECTION_STORAGE_KEY) ?? "null");
    if (saved === "all") return "all";
    return Array.isArray(saved) ? knownIds(saved, cities) : null;
  } catch {
    return null;
  }
}

export function saveSelection(selection: CitySelection): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(CITY_SELECTION_STORAGE_KEY, JSON.stringify(selection));
}

export function clearSelection(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(CITY_SELECTION_STORAGE_KEY);
}

/** Selección de un link compartido. `null` si no trae ninguna ciudad conocida. */
export function selectionFromUrl(search: string, cities: City[]): CitySelection | null {
  const value = new URLSearchParams(search).get(CITY_URL_PARAM);
  if (!value) return null;
  if (value === ALL_URL_VALUE) return "all";
  const slugs = value.split(",");
  return knownIds(
    cities.filter((city) => slugs.includes(citySlug(city.name))).map((city) => city.id),
    cities,
  );
}

export function selectionToUrlValue(selection: CitySelection, cities: City[]): string {
  if (selection === "all") return ALL_URL_VALUE;
  return cities
    .filter((city) => selection.includes(city.id))
    .map((city) => citySlug(city.name))
    .join(",");
}

/**
 * Parámetros de ciudad para la API; sin ids = "Todas". Con una sola ciudad se
 * manda `city_id`, que entienden también los backends anteriores.
 */
export function cityQueryParams(cityIds: string[] | undefined): { city_id?: string; city_ids?: string } {
  if (!cityIds || cityIds.length === 0) return {};
  return cityIds.length === 1 ? { city_id: cityIds[0] } : { city_ids: cityIds.join(",") };
}

/** Texto del botón del selector: "Gral. Roca", "Roca + 2", "Todas las ciudades". */
export function citiesSummary(selected: City[], isAll: boolean): string {
  if (isAll) return "Todas las ciudades";
  const [first, ...rest] = selected;
  if (rest.length === 0) return first.name.replace("General", "Gral.");
  return `${first.name.replace(/^General /, "")} + ${rest.length}`;
}

/** Para frases como "Eventos en …". Con más de tres se cuentan. */
export function citiesPhrase(selected: City[], isAll: boolean): string {
  if (isAll) return "todas las ciudades";
  if (selected.length === 0) return "tu ciudad";
  if (selected.length > 3) return `${selected.length} ciudades`;
  const names = selected.map((city) => city.name);
  const last = names.pop() as string;
  return names.length > 0 ? `${names.join(", ")} y ${last}` : last;
}
