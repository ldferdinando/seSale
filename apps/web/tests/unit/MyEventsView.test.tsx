import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import { MyEventsView } from "@/features/events/components/MyEventsView";
import { clearToken, setToken } from "@/features/auth/lib/token-store";
import { makeOrganizerEvent, makeUser } from "./mocks/handlers";
import { server } from "./mocks/server";

const API_URL = "http://localhost:8000";

function renderWithClient() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MyEventsView />
    </QueryClientProvider>,
  );
}

function mockLoggedIn() {
  server.use(http.get(`${API_URL}/api/users/me`, () => HttpResponse.json(makeUser())));
  setToken("test-token");
}

describe("MyEventsView", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearToken();
  });

  it("prompts to log in when there is no active session", async () => {
    renderWithClient();

    expect(await screen.findByText(/Iniciá sesión para ver tus eventos/i)).toBeInTheDocument();
  });

  // Fix post-producción (ver a_revisar.md): "Pendientes" se sacó — los
  // eventos nacen aprobados, ya no existen en ese estado. Quedan dos
  // pestañas: "Publicados" (default) y "Rechazados".
  it("shows the two status tabs and defaults to Publicados when logged in", async () => {
    mockLoggedIn();
    renderWithClient();

    expect(await screen.findByText("Noche de Rock Nacional")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Publicados" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "Pendientes" })).not.toBeInTheDocument();
  });

  it("switches groups and shows an empty state", async () => {
    mockLoggedIn();
    server.use(
      http.get(`${API_URL}/api/events/mine`, () =>
        HttpResponse.json({
          pending: [],
          approved: [makeOrganizerEvent({ status: "approved" })],
          rejected: [],
        }),
      ),
    );
    const user = userEvent.setup();
    renderWithClient();

    await screen.findByText("Noche de Rock Nacional");

    await user.click(screen.getByRole("tab", { name: "Rechazados" }));

    expect(await screen.findByText("No tenés eventos en este estado.")).toBeInTheDocument();
  });

  it("shows a notice when the event's flyer is pending approval", async () => {
    mockLoggedIn();
    server.use(
      http.get(`${API_URL}/api/events/mine`, () =>
        HttpResponse.json({
          pending: [],
          approved: [makeOrganizerEvent({ status: "approved", flyer_status: "pending", flyer_pending_url: "/x.webp" })],
          rejected: [],
        }),
      ),
    );
    renderWithClient();

    expect(await screen.findByTestId("flyer-pending-notice")).toHaveTextContent(
      "Tu flyer está pendiente de aprobación.",
    );
  });

  it("shows the rejection reason when the event's flyer was rejected", async () => {
    mockLoggedIn();
    server.use(
      http.get(`${API_URL}/api/events/mine`, () =>
        HttpResponse.json({
          pending: [],
          approved: [
            makeOrganizerEvent({ status: "approved", flyer_status: "rejected", flyer_rejection_reason: "Imagen borrosa" }),
          ],
          rejected: [],
        }),
      ),
    );
    renderWithClient();

    expect(await screen.findByTestId("flyer-rejected-notice")).toHaveTextContent(
      "Tu flyer no fue aprobado: Imagen borrosa. Podés subir uno nuevo.",
    );
  });

  it("el organizador puede eliminar su evento con confirmación y desaparece del listado", async () => {
    mockLoggedIn();
    let deleted = false;
    let deletedId: string | null = null;
    server.use(
      http.get(`${API_URL}/api/events/mine`, () =>
        HttpResponse.json({
          pending: [],
          approved: deleted ? [] : [makeOrganizerEvent({ id: "evt-1", status: "approved" })],
          rejected: [],
        }),
      ),
      http.delete(`${API_URL}/api/events/:id`, ({ params }) => {
        deletedId = String(params.id);
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderWithClient();

    await user.click(await screen.findByRole("button", { name: "Eliminar Noche de Rock Nacional" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("¿Seguro que querés eliminar este evento?");
    expect(dialog).toHaveTextContent("Esta acción no se puede deshacer");
    await user.click(within(dialog).getByRole("button", { name: "Eliminar" }));

    expect(await screen.findByText("El evento fue eliminado.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Noche de Rock Nacional")).not.toBeInTheDocument());
    expect(deletedId).toBe("evt-1");
  });

  it("cancelar el diálogo no elimina el evento", async () => {
    mockLoggedIn();
    let deleteCalls = 0;
    server.use(
      http.delete(`${API_URL}/api/events/:id`, () => {
        deleteCalls += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderWithClient();

    await user.click(await screen.findByRole("button", { name: "Eliminar Noche de Rock Nacional" }));
    await user.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Noche de Rock Nacional")).toBeInTheDocument();
    expect(deleteCalls).toBe(0);
  });

  it("shows an error state when the request fails", async () => {
    mockLoggedIn();
    server.use(http.get(`${API_URL}/api/events/mine`, () => new HttpResponse(null, { status: 500 })));
    renderWithClient();

    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
  });

  it("does not show a pending payments section anymore (ver a_revisar.md)", async () => {
    mockLoggedIn();
    renderWithClient();

    await screen.findByText("Noche de Rock Nacional");

    expect(screen.queryByText("Pagos sin completar")).not.toBeInTheDocument();
    expect(screen.queryByTestId("pending-payment-card")).not.toBeInTheDocument();
  });
});
