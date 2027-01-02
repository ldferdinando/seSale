import { render, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import L from "leaflet";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import { CategoriasContent } from "@/app/categorias/CategoriasContent";
import LugaresPage from "@/app/lugares/page";
import HomePage from "@/app/page";
import { EventsMap } from "@/components/EventsMap";
import type { City } from "@/features/auth/types";
import { makeEvent, makeGastroPlace } from "./mocks/handlers";
import { server } from "./mocks/server";
import { renderWithActiveCity } from "./test-utils";

const API_URL = "http://localhost:8000";
const ROCA_ID = "22222222-2222-2222-2222-222222222222";
const CIPO_ID = "cccccccc-cccc-4ccc-cccc-cccccccccccc";

function select(ids: string[] | "all") {
  window.localStorage.setItem("sesale_selected_city_ids", JSON.stringify(ids));
}

describe("varias ciudades en las páginas", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  function serveEvents() {
    const requested: URLSearchParams[] = [];
    server.use(
      http.get(`${API_URL}/api/events`, ({ request }) => {
        requested.push(new URL(request.url).searchParams);
        return HttpResponse.json([
          makeEvent({ id: "e1", city_id: ROCA_ID }),
          makeEvent({ id: "e2", city_id: CIPO_ID }),
        ]);
      }),
    );
    return requested;
  }

  it("cada fila dice su ciudad y los textos nombran las elegidas", async () => {
    select([ROCA_ID, CIPO_ID]);
    const requested = serveEvents();
    renderWithActiveCity(<HomePage />);

    await waitFor(() => expect(screen.getAllByTestId("event-card-city")).toHaveLength(2));
    expect(screen.getAllByTestId("event-card-city").map((el) => el.textContent)).toEqual([
      "General Roca",
      "Cipolletti",
    ]);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("General Roca y Cipolletti");
    expect(requested.every((params) => params.get("city_ids") === `${ROCA_ID},${CIPO_ID}`)).toBe(true);
  });

  it("con 'Todas' no manda filtro de ciudad y también muestra la ciudad", async () => {
    select("all");
    const requested = serveEvents();
    renderWithActiveCity(<HomePage />);

    await waitFor(() => expect(screen.getAllByTestId("event-card-city")).toHaveLength(2));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("todas las ciudades");
    expect(requested.every((params) => !params.has("city_id") && !params.has("city_ids"))).toBe(true);
  });

  it("con una sola ciudad las filas no la repiten", async () => {
    select([CIPO_ID]);
    serveEvents();
    renderWithActiveCity(<HomePage />);

    await waitFor(() => expect(screen.getAllByTestId("event-card-link")).toHaveLength(2));
    expect(screen.queryByTestId("event-card-city")).not.toBeInTheDocument();
  });

  it("lugares pide las ciudades elegidas y muestra la de cada ficha", async () => {
    select([ROCA_ID, CIPO_ID]);
    let cityIds: string | null = null;
    server.use(
      http.get(`${API_URL}/api/gastro`, ({ request }) => {
        cityIds = new URL(request.url).searchParams.get("city_ids");
        return HttpResponse.json([makeGastroPlace({ city_name: "Cipolletti" })]);
      }),
    );
    renderWithActiveCity(<LugaresPage />);

    const card = await screen.findByTestId("gastro-place-card");
    expect(within(card).getByTestId("gastro-card-city")).toHaveTextContent("Cipolletti");
    expect(cityIds).toBe(`${ROCA_ID},${CIPO_ID}`);
  });

  it("los conteos por categoría se piden para las ciudades elegidas", async () => {
    select([ROCA_ID, CIPO_ID]);
    const requested: (string | null)[] = [];
    server.use(
      http.get(`${API_URL}/api/categories/counts`, ({ request }) => {
        requested.push(new URL(request.url).searchParams.get("city_ids"));
        return HttpResponse.json({ musica: 7 });
      }),
    );
    renderWithActiveCity(<CategoriasContent />);

    expect(await screen.findByText("7 eventos")).toBeInTheDocument();
    expect(requested).toEqual([`${ROCA_ID},${CIPO_ID}`]);
  });
});

describe("EventsMap con varias ciudades", () => {
  const city = (id: string, latitude: number, longitude: number): City => ({
    id,
    name: id === ROCA_ID ? "General Roca" : "Cipolletti",
    province: "Río Negro",
    emoji: "🏙️",
    is_active: true,
    sort_order: 0,
    latitude,
    longitude,
  });
  const ROCA = city(ROCA_ID, -39.03, -67.58);
  const CIPO = city(CIPO_ID, -38.93, -68.0);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function boundsSpy() {
    return vi.spyOn(L.Map.prototype, "fitBounds").mockImplementation(function (this: L.Map) {
      return this;
    });
  }

  const eventAt = (latitude: number, longitude: number) => {
    const event = makeEvent({ city_id: CIPO_ID });
    return { ...event, location: { ...event.location!, latitude, longitude } };
  };

  const lastBounds = (spy: ReturnType<typeof boundsSpy>) => spy.mock.calls.at(-1)![0] as L.LatLngBounds;

  it("encuadra los eventos visibles", () => {
    const spy = boundsSpy();
    render(<EventsMap events={[eventAt(-38.95, -68.06)]} cities={[ROCA, CIPO]} onEventClick={() => {}} />);

    expect(lastBounds(spy).getCenter()).toEqual(L.latLng(-38.95, -68.06));
  });

  it("sin pines encuadra las ciudades elegidas", () => {
    const spy = boundsSpy();
    render(<EventsMap events={[]} cities={[ROCA, CIPO]} onEventClick={() => {}} />);

    expect(lastBounds(spy).equals(L.latLngBounds([[-39.03, -67.58], [-38.93, -68.0]]))).toBe(true);
  });

  it("con una sola ciudad no reencuadra", () => {
    const spy = boundsSpy();
    render(<EventsMap events={[eventAt(-38.95, -68.06)]} cities={[CIPO]} onEventClick={() => {}} />);

    expect(spy).not.toHaveBeenCalled();
  });
});
