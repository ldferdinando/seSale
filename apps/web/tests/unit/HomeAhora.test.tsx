import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import HomePage from "@/app/page";
import { renderWithActiveCity } from "./test-utils";
import { makeEvent } from "./mocks/handlers";
import { server } from "./mocks/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const API_URL = "http://localhost:8000";

// Sábado 2/1/2027 22:00 → domingo 3:00.
const NIGHT = makeEvent({
  id: "noche",
  title: "Trasnoche",
  date: "2027-01-02",
  date_end: "2027-01-03",
  time: "01:00:00",
  time_end: "06:00:00",
  starts_at: "2027-01-02T22:00:00-03:00",
  ends_at: "2027-01-03T03:00:00-03:00",
});
const SUNDAY = makeEvent({
  id: "domingo",
  title: "Feria del domingo",
  date: "2027-01-03",
  date_end: "2027-01-03",
  starts_at: "2027-01-03T18:00:00-03:00",
  ends_at: "2027-01-03T23:00:00-03:00",
});

let requests: URL[] = [];

beforeEach(() => {
  requests = [];
  Element.prototype.scrollIntoView = vi.fn();
  server.use(
    http.get(`${API_URL}/api/events`, ({ request }) => {
      requests.push(new URL(request.url));
      return HttpResponse.json([NIGHT, SUNDAY]);
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

function renderAt(localIso: string) {
  // Solo se fija la fecha: los timers siguen reales (MSW, react-query).
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${localIso}:00-03:00`));
  renderWithActiveCity(<HomePage />);
}

describe("banner 'Ahora' de madrugada", () => {
  it("cuenta y filtra lo que está en curso, con el badge 'En curso'", async () => {
    renderAt("2027-01-03T01:00");

    const banner = await screen.findByRole("button", { name: /Ahora/ });
    await waitFor(() => expect(within(banner).getByText("1 plan")).toBeInTheDocument());
    await waitFor(() => expect(screen.getAllByTestId("event-card")).toHaveLength(2));
    expect(screen.getByTestId("event-ongoing-badge")).toHaveTextContent("En curso · hasta 03:00");

    fireEvent.click(banner);

    await waitFor(() => expect(screen.getAllByTestId("event-card")).toHaveLength(1));
    expect(screen.getByText("Trasnoche")).toBeInTheDocument();
  });

  it("de día muestra '¿Qué hay hoy?' y pide los eventos de hoy", async () => {
    renderAt("2027-01-03T12:00");

    await screen.findByRole("button", { name: /Qué hay hoy/ });
    await waitFor(() =>
      expect(requests.some((url) => url.searchParams.get("date_from") === "2027-01-03")).toBe(true),
    );
    expect(screen.queryByTestId("event-ongoing-badge")).not.toBeInTheDocument();
  });

  it.each([
    ["Esta noche", "2027-01-03"],
    ["Mañana", "2027-01-04"],
  ])("el chip '%s' pide ese día", async (chip, day) => {
    renderAt("2027-01-03T01:00");

    fireEvent.click(await screen.findByRole("button", { name: chip }));

    await waitFor(() => expect(requests.some((url) => url.searchParams.get("date_from") === day)).toBe(true));
  });
});
