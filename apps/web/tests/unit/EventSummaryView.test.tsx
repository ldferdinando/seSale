import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";

import { EventSummaryView } from "@/features/events/components/EventSummaryView";
import type { EventCreateInput } from "@/features/events/types";
import { server } from "./mocks/server";

const API_URL = "http://localhost:8000";

const payload: EventCreateInput = {
  title: "Noche de Jazz en vivo",
  description: "Una noche con la mejor banda de jazz de la ciudad",
  date: "2099-05-20",
  time: "21:00",
  time_end: "23:30",
  date_end: "2099-05-20",
  categories: ["musica"],
  location_data: { name: "El Tinglado Bar", address: "Av. Roca 1240", city_id: "city-1" },
  ticket_type: "pago",
  price_at_door: 3000,
  contact_instagram: "@eltingladobar",
  available_on_site: true,
};

function renderSummary(overrides: Partial<React.ComponentProps<typeof EventSummaryView>> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onBack = vi.fn();
  const onPublished = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <EventSummaryView payload={payload} onBack={onBack} onPublished={onPublished} {...overrides} />
    </QueryClientProvider>,
  );
  return { onBack, onPublished };
}

describe("EventSummaryView", () => {
  it("muestra los datos cargados del evento", () => {
    renderSummary();

    expect(screen.getByText("Noche de Jazz en vivo")).toBeInTheDocument();
    expect(screen.getByText("El Tinglado Bar")).toBeInTheDocument();
    expect(screen.getByText("Av. Roca 1240")).toBeInTheDocument();
    expect(screen.getByText("Música en vivo")).toBeInTheDocument();
    expect(screen.getByText("21:00 a 23:30 hs")).toBeInTheDocument();
    expect(screen.getByText("Puerta: $3.000")).toBeInTheDocument();
  });

  // Etapa "publicación libre": ya no hay planes pagos que elegir al
  // publicar — EventPlanChooser se reemplazó por PublishEventButton (ver
  // a_revisar.md).
  it("muestra el texto aclaratorio de publicación inmediata", () => {
    renderSummary();

    expect(screen.getByText(/Tu evento se publica al instante, sin esperar aprobación/)).toBeInTheDocument();
  });

  it("no muestra ninguna opción de plan pago", () => {
    renderSummary();

    expect(screen.queryByText("Elegí visibilidad")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /MercadoPago/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /transferencia/ })).not.toBeInTheDocument();
  });

  it("'Publicar evento' crea el evento con plan=gratis y avisa con onPublished", async () => {
    let capturedBody: Record<string, unknown> | null = null;
    server.use(
      http.post(`${API_URL}/api/events`, async ({ request }) => {
        capturedBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "new-event", plan: "gratis", status: "approved" }, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    const { onPublished } = renderSummary();

    await user.click(await screen.findByRole("button", { name: "Publicar evento" }));

    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
    expect(capturedBody).not.toBeNull();
    expect(capturedBody!.plan).toBe("gratis");
  });

  it("vuelve al formulario al hacer click en Editar datos", async () => {
    const user = userEvent.setup();
    const { onBack } = renderSummary();

    await user.click(screen.getByRole("button", { name: /Editar datos/ }));

    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("muestra un error si falla la publicación", async () => {
    server.use(
      http.post(`${API_URL}/api/events`, () => HttpResponse.json({ detail: "Organizador no encontrado" }, { status: 404 })),
    );
    const user = userEvent.setup();
    renderSummary();

    await user.click(await screen.findByRole("button", { name: "Publicar evento" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Organizador no encontrado"));
  });

  describe("price_mode", () => {
    it("shows 'Puerta: $...' when price_mode is 'fixed' (default)", () => {
      renderSummary();
      expect(screen.getByText("Puerta: $3.000")).toBeInTheDocument();
    });

    it("shows 'Consultar precio' instead of any amount when price_mode='consultar'", () => {
      renderSummary({ payload: { ...payload, price_mode: "consultar", price_at_door: undefined } });

      expect(screen.getByText("Consultar precio")).toBeInTheDocument();
      expect(screen.queryByText(/Puerta: \$/)).not.toBeInTheDocument();
    });

    it("shows 'Ver precios en la descripción' when price_mode='ver_descripcion'", () => {
      renderSummary({ payload: { ...payload, price_mode: "ver_descripcion", price_at_door: undefined } });

      expect(screen.getByText("Ver precios en la descripción")).toBeInTheDocument();
    });

    it("shows 'Entrada anticipada: $...' when the event has a price_advance", () => {
      renderSummary({ payload: { ...payload, ticket_type: "anticipo", price_advance: 2000 } });

      expect(screen.getByText("Entrada anticipada: $2.000")).toBeInTheDocument();
    });
  });
});
