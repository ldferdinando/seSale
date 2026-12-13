import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { MySubscriptionsSection } from "@/features/subscriptions/components/MySubscriptionsSection";
import { makeSubscription } from "./mocks/handlers";
import { server } from "./mocks/server";

const API_URL = "http://localhost:8000";

function renderWithClient() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MySubscriptionsSection enabled />
    </QueryClientProvider>,
  );
}

describe("MySubscriptionsSection", () => {
  // Fix post-producción (ver a_revisar.md): el bloque de pago de MercadoPago
  // sin completar se sacó por completo (los planes de evento no dan ningún
  // beneficio) y los avisos de transferencia de plan de EVENTO ya no se
  // muestran al organizador — solo los de Banner (event_id null).

  it("muestra el banner de revisión para un aviso de transferencia de Banner (sin evento)", async () => {
    server.use(
      http.get(`${API_URL}/api/subscriptions/me`, () =>
        HttpResponse.json([
          makeSubscription({
            status: "pending_approval",
            payment_method: "transfer",
            event_id: null,
            event_title: null,
          }),
        ]),
      ),
    );

    renderWithClient();

    expect(await screen.findByText(/Tu comprobante de pago está siendo revisado/)).toBeInTheDocument();
  });

  it("no muestra nada para un aviso de transferencia de plan de EVENTO", async () => {
    server.use(
      http.get(`${API_URL}/api/subscriptions/me`, () =>
        HttpResponse.json([
          makeSubscription({ status: "pending_approval", payment_method: "transfer", event_title: "Peña Folclórica" }),
        ]),
      ),
    );

    renderWithClient();

    expect(await screen.findByText("No tenés un plan activo todavía.")).toBeInTheDocument();
    expect(screen.queryByText(/está siendo revisado/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Peña Folclórica/)).not.toBeInTheDocument();
  });

  it("muestra la suscripción activa sin banner de revisión", async () => {
    server.use(
      http.get(`${API_URL}/api/subscriptions/me`, () =>
        HttpResponse.json([makeSubscription({ status: "active" })]),
      ),
    );

    renderWithClient();

    expect(await screen.findByText("Destacado")).toBeInTheDocument();
    expect(screen.queryByText(/está siendo revisado/)).not.toBeInTheDocument();
  });

  it("no muestra nada para una suscripción de evento pending_payment", async () => {
    server.use(
      http.get(`${API_URL}/api/subscriptions/me`, () =>
        HttpResponse.json([makeSubscription({ status: "pending_payment" })]),
      ),
    );

    renderWithClient();

    expect(await screen.findByText("No tenés un plan activo todavía.")).toBeInTheDocument();
    expect(screen.queryByText(/quedó sin completar/)).not.toBeInTheDocument();
  });
});
