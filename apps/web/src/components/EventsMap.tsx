"use client";

import { Crosshair } from "lucide-react";
import L from "leaflet";
import { useEffect, useRef } from "react";
import { format, toZonedTime } from "date-fns-tz";

import { requestUserLocation } from "@/lib/city-detection";
import { ARGENTINA_TZ, toEventDateTimeISO } from "@/lib/date-helpers";
import type { City } from "@/features/auth/types";
import type { Event, EventPlan } from "@/features/events/types";
import { eventPlaceLabel } from "@/features/events/lib/eventLocation";

/** Etapa 8c — mapa del home con un pin por evento visible en el listado
 * actual (mismos filtros que GET /api/events). Componente nuevo: a
 * diferencia de MapPicker.tsx (un único marker, interactivo), este renderiza
 * varios pines de solo lectura — no se reutiliza MapPicker acá. */

const TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION = "&copy; OpenStreetMap contributors";
const NEARBY_ZOOM = 14;

const PIN_STYLE: Record<EventPlan, { color: string; width: number; height: number }> = {
  pro: { color: "#E91E8C", width: 28, height: 42 },
  dest: { color: "#E91E8C99", width: 22, height: 33 },
  gratis: { color: "#555555", width: 18, height: 27 },
};

const PLAN_LEGEND: { plan: EventPlan; label: string }[] = [
  { plan: "pro", label: "Destacado Plus" },
  { plan: "dest", label: "Destacado" },
  { plan: "gratis", label: "Gratuito" },
];

/** Pin clásico de mapa (teardrop) como DivIcon + SVG. La punta inferior
 * (iconAnchor = [width/2, height]) cae exactamente sobre las coordenadas
 * del evento; el popup se ancla arriba de la cabeza del pin. */
function createPinIcon(color: string, width: number, height: number): L.DivIcon {
  return L.divIcon({
    html: `<svg width="${width}" height="${height}" viewBox="0 0 24 36" xmlns="http://www.w3.org/2000/svg">
      <path d="M12 0C5.373 0 0 5.373 0 12c0 9 12 24 12 24S24 21 24 12C24 5.373 18.627 0 12 0z" fill="${color}" stroke="#0d0d0d" stroke-width="1.5"/>
      <circle cx="12" cy="12" r="4" fill="white" opacity="0.9"/>
    </svg>`,
    className: "",
    iconSize: [width, height],
    iconAnchor: [width / 2, height],
    popupAnchor: [0, -height],
  });
}

function formatEventDateTimeShort(date: string, time: string): string {
  const iso = toEventDateTimeISO(date, time);
  return format(toZonedTime(new Date(iso), ARGENTINA_TZ), "dd/MM HH:mm", { timeZone: ARGENTINA_TZ });
}

function buildPopupHtml(event: Event, cityName?: string): string {
  const dateTime = formatEventDateTimeShort(event.date, event.time);
  const place = [eventPlaceLabel(event), cityName].filter(Boolean).join(" · ");
  return `
    <div class="sesale-map-popup">
      <p class="sesale-map-popup-title">${escapeHtml(event.title)}</p>
      <p class="sesale-map-popup-meta">${escapeHtml(dateTime)}</p>
      <p class="sesale-map-popup-meta">${escapeHtml(place)}</p>
      <button type="button" class="sesale-map-popup-link" data-event-id="${event.id}">Ver evento</button>
    </div>
  `;
}

function escapeHtml(value: string): string {
  const div = document.createElement("div");
  div.textContent = value;
  return div.innerHTML;
}

export interface EventsMapProps {
  events: Event[];
  /** Ciudades elegidas (al menos una). */
  cities: City[];
  onEventClick: (eventId: string) => void;
}

/** Centro de General Roca, para ciudades sin coordenadas cargadas. */
const FALLBACK_CENTER: [number, number] = [-39.0333, -67.5833];
const FIT_OPTIONS: L.FitBoundsOptions = { padding: [40, 40], maxZoom: 14 };

function cityPoint(city: City): [number, number] | null {
  return city.latitude != null && city.longitude != null ? [city.latitude, city.longitude] : null;
}

export function EventsMap({ events, cities, onEventClick }: EventsMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.Marker[]>([]);
  const onEventClickRef = useRef(onEventClick);
  onEventClickRef.current = onEventClick;

  const singleCity = cities.length === 1 ? cities[0] : null;
  const cityPoints = cities.map(cityPoint).filter((point): point is [number, number] => point !== null);
  const cityCenter = cityPoints[0] ?? FALLBACK_CENTER;
  const citiesKey = cities.map((city) => city.id).join(",");

  // Montaje del mapa — una sola vez.
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, { center: cityCenter, zoom: 13 });
    L.tileLayer(TILE_URL, { attribution: TILE_ATTRIBUTION, maxZoom: 19 }).addTo(map);

    map.on("popupopen", (e) => {
      const popupNode = e.popup.getElement();
      const button = popupNode?.querySelector<HTMLButtonElement>(".sesale-map-popup-link");
      const eventId = button?.dataset.eventId;
      if (button && eventId) {
        button.addEventListener("click", () => onEventClickRef.current(eventId));
      }
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      markersRef.current = [];
    };
    // Solo al montar — recentrado por ciudad y pines se manejan en efectos aparte.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Con una sola ciudad: se centra en ella cuando cambia.
  useEffect(() => {
    if (!mapRef.current || !singleCity || cityPoints.length === 0) return;
    mapRef.current.setView(cityCenter, 13);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [citiesKey]);

  // Redibuja los pines cuando cambia la lista de eventos.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = [];

    for (const event of events) {
      // Eventos con dirección libre (location_text) no tienen Location ni
      // coordenadas: no se dibujan en el mapa.
      if (!event.location) continue;
      const { latitude, longitude } = event.location;
      if (latitude == null || longitude == null) continue;

      const { color, width, height } = PIN_STYLE[event.plan] ?? PIN_STYLE.gratis;
      const cityName = singleCity ? undefined : cities.find((city) => city.id === event.city_id)?.name;
      const marker = L.marker([latitude, longitude], { icon: createPinIcon(color, width, height) })
        .bindPopup(buildPopupHtml(event, cityName), { maxWidth: 200, className: "sesale-map-popup-wrapper" })
        .addTo(map);
      markersRef.current.push(marker);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, citiesKey]);

  // Con varias ciudades: encuadra los pines visibles o, sin ninguno, las
  // ciudades elegidas. Va después del efecto que los dibuja.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || singleCity) return;
    const pins = markersRef.current.map((marker) => marker.getLatLng());
    const points = pins.length > 0 ? pins : cityPoints;
    if (points.length > 0) map.fitBounds(L.latLngBounds(points), FIT_OPTIONS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, citiesKey]);

  async function handleNearMeClick() {
    const coords = await requestUserLocation();
    if (!coords || !mapRef.current) return;
    mapRef.current.setView([coords.latitude, coords.longitude], NEARBY_ZOOM);
  }

  return (
    // `isolate`: ver el comentario en MapPicker.tsx — los z-index de
    // Leaflet (400–1000) no deben competir con dropdowns/modales del sitio.
    <div ref={containerRef} className="relative isolate h-full w-full">
      <button
        type="button"
        onClick={handleNearMeClick}
        className="absolute right-2 top-2 z-[1000] flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-ink-1 shadow-md"
      >
        <Crosshair className="h-3.5 w-3.5" aria-hidden />
        Cerca mío
      </button>

      <div className="absolute bottom-2 left-2 z-[1000] flex flex-col gap-1 rounded-xl bg-[#1a1a1acc] px-2.5 py-2 text-[10px] text-white">
        {PLAN_LEGEND.map(({ plan, label }) => (
          <div key={plan} className="flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: PIN_STYLE[plan].color }}
              aria-hidden
            />
            {label}
          </div>
        ))}
      </div>
    </div>
  );
}
