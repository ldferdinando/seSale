"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { useActiveCity } from "@/hooks/useActiveCity";
import { CITY_URL_PARAM } from "@/lib/city-selection";

/** Páginas cuyo contenido depende de las ciudades elegidas. */
const CITY_FILTERED_PATH = /^\/(categorias(\/[^/]+)?|lugares)?$/;

/**
 * Mantiene `?ciudades=` en la barra de direcciones para poder compartir el
 * link tal cual. Con `replaceState` (no suma entradas al historial ni vuelve
 * a pedir la página); Next 14.1+ sincroniza su router solo.
 */
export function CityUrlSync() {
  const pathname = usePathname();
  const { isReady, urlValue } = useActiveCity();

  useEffect(() => {
    if (!isReady || !pathname || !CITY_FILTERED_PATH.test(pathname)) return;
    const params = new URLSearchParams(window.location.search);
    params.delete(CITY_URL_PARAM);
    // A mano para que las comas queden legibles (los slugs son solo a-z, 0-9 y "-").
    const parts = [params.toString(), urlValue ? `${CITY_URL_PARAM}=${urlValue}` : ""].filter(Boolean);
    const search = parts.length > 0 ? `?${parts.join("&")}` : "";
    if (search !== window.location.search) {
      window.history.replaceState(null, "", `${window.location.pathname}${search}${window.location.hash}`);
    }
  }, [pathname, isReady, urlValue]);

  return null;
}
