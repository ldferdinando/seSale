"use client";

import { createContext, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useCities } from "@/features/auth/hooks/useCities";
import type { City } from "@/features/auth/types";
import {
  clearSavedCity,
  detectCityByLocation,
  findSavedCity,
  getDefaultCity,
  saveSelectedCity,
} from "@/lib/city-detection";
import {
  clearSelection,
  loadSelection,
  saveSelection,
  selectionFromUrl,
  selectionToUrlValue,
  type CitySelection,
} from "@/lib/city-selection";

export interface ActiveCityContextValue {
  /** Ciudad "principal", para lo que necesita exactamente una (alta de
   * evento): la única elegida o, con varias, la guardada/detectada si está
   * entre ellas. `null` solo hasta que resuelve `GET /api/cities`. */
  activeCity: City | null;
  /** Ciudades elegidas, en el orden del selector. Con "Todas", todas. */
  selectedCities: City[];
  /** Filtro de ciudad para la API; `undefined` = "Todas". */
  cityIds: string[] | undefined;
  isAll: boolean;
  /** false hasta saber qué ciudades filtrar: no pedir datos antes. */
  isReady: boolean;
  /** Nombre por id cuando hay más de una ciudad en juego (para mostrarlo en
   * cada fila); `undefined` con una sola. */
  cityNames: Record<string, string> | undefined;
  /** Valor de `?ciudades=`; `null` si nadie eligió (GPS o ciudad default). */
  urlValue: string | null;
  /** GPS pidiéndose en segundo plano. Informativo: no gatear fetches con esto. */
  isLocating: boolean;
  /** Marca o desmarca una ciudad. Desmarcar la última vuelve a "Todas". */
  toggleCity: (city: City) => void;
  selectAll: () => void;
  resetToDetected: () => void;
}

export const ActiveCityContext = createContext<ActiveCityContextValue | undefined>(undefined);

interface ActiveCityProviderProps {
  children: ReactNode;
}

/**
 * Etapa 7a — estado global de las ciudades elegidas, compartido por Navbar,
 * listados y EventForm. Un solo Context (no Zustand, no está instalado) para
 * que la detección por GPS ocurra una sola vez por sesión de navegación.
 *
 * De dónde sale la selección, en orden: `?ciudades=` de un link compartido
 * (no pisa lo guardado), lo que la persona eligió antes, y si nunca eligió,
 * la ciudad guardada/detectada por GPS.
 *
 * PERFORMANCE_AUDIT P0-1: sin nada guardado, se arranca al instante con la
 * ciudad por defecto (`getDefaultCity`) y el GPS corre en paralelo. Si el GPS
 * encuentra otra ciudad, se cambia en caliente; si falla, queda la default.
 * Una elección manual durante la detección le gana al resultado del GPS.
 */
export function ActiveCityProvider({ children }: ActiveCityProviderProps) {
  const { data: cities } = useCities();
  const [principal, setPrincipal] = useState<City | null>(null);
  // `null` = la persona no eligió: se sigue a la ciudad principal.
  const [selection, setSelection] = useState<CitySelection | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [detectionToken, setDetectionToken] = useState(0);
  const userPickedRef = useRef(false);
  // `undefined` = todavía no se leyó la URL. Se lee una sola vez y se olvida
  // en cuanto la persona toca el selector.
  const urlSelectionRef = useRef<CitySelection | null | undefined>(undefined);

  useEffect(() => {
    if (!cities || cities.length === 0) return;
    if (urlSelectionRef.current === undefined) {
      urlSelectionRef.current = selectionFromUrl(window.location.search, cities);
    }

    const chosen = urlSelectionRef.current ?? loadSelection(cities);
    setSelection(chosen);
    const savedCity = findSavedCity(cities);
    const defaultCity = getDefaultCity(cities);
    if (savedCity || chosen) {
      const single = chosen && chosen !== "all" && chosen.length === 1 ? chosen[0] : null;
      setPrincipal(savedCity ?? cities.find((city) => city.id === single) ?? defaultCity);
      return;
    }

    // En un reset ("Detectar mi ubicación") se mantiene la ciudad visible
    // mientras se detecta, sin volver a la default de golpe.
    setPrincipal((current) => current ?? defaultCity);
    userPickedRef.current = false;
    setIsLocating(true);

    let cancelled = false;
    detectCityByLocation(cities).then((detected) => {
      if (cancelled) return;
      setIsLocating(false);
      if (userPickedRef.current) return;
      const resolved = detected ?? defaultCity;
      // Se persiste para no volver a pedir GPS en la próxima visita.
      saveSelectedCity(resolved.id);
      setPrincipal(resolved);
    });

    return () => {
      cancelled = true;
      setIsLocating(false);
    };
  }, [cities, detectionToken]);

  const selectedCities = useMemo(() => {
    if (!cities || !principal) return [];
    if (selection === "all") return cities;
    const picked = selection ? cities.filter((city) => selection.includes(city.id)) : [];
    return picked.length > 0 ? picked : [principal];
  }, [cities, principal, selection]);

  const isAll = selection === "all";

  const apply = useCallback(
    (next: CitySelection) => {
      userPickedRef.current = true;
      urlSelectionRef.current = null;
      setSelection(next);
      saveSelection(next);
      // Elegir una sola ciudad la vuelve la principal.
      const single = next !== "all" && next.length === 1 ? cities?.find((city) => city.id === next[0]) : undefined;
      if (single) {
        saveSelectedCity(single.id);
        setPrincipal(single);
      }
    },
    [cities],
  );

  const toggleCity = useCallback(
    (city: City) => {
      const current = isAll ? [] : selectedCities.map((c) => c.id);
      const next = current.includes(city.id) ? current.filter((id) => id !== city.id) : [...current, city.id];
      apply(next.length > 0 ? next : "all");
    },
    [apply, isAll, selectedCities],
  );

  const selectAll = useCallback(() => apply("all"), [apply]);

  const resetToDetected = useCallback(() => {
    urlSelectionRef.current = null;
    clearSelection();
    clearSavedCity();
    setDetectionToken((token) => token + 1);
  }, []);

  const value = useMemo<ActiveCityContextValue>(() => {
    const isReady = selectedCities.length > 0;
    const activeCity =
      selectedCities.length === 1
        ? selectedCities[0]
        : (selectedCities.find((city) => city.id === principal?.id) ?? selectedCities[0] ?? null);
    return {
      activeCity,
      selectedCities,
      cityIds: isAll || !isReady ? undefined : selectedCities.map((city) => city.id),
      isAll,
      isReady,
      cityNames:
        selectedCities.length > 1
          ? Object.fromEntries(selectedCities.map((city) => [city.id, city.name]))
          : undefined,
      urlValue: selection && cities ? selectionToUrlValue(selection, cities) || null : null,
      isLocating,
      toggleCity,
      selectAll,
      resetToDetected,
    };
  }, [cities, isAll, isLocating, principal, resetToDetected, selectAll, selectedCities, selection, toggleCity]);

  return <ActiveCityContext.Provider value={value}>{children}</ActiveCityContext.Provider>;
}
