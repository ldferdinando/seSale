import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import PlanesPage from "@/app/planes/page";

// Fix post-producción (ver a_revisar.md): /planes ya no depende de un
// event_id ni ofrece comprar/renovar planes dest/pro de evento (ya no dan
// ningún beneficio) — solo lista los planes, con un mensaje neutro para
// dest/pro y el flujo de Banner (WhatsApp) sin cambios.

function renderWithClient() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <PlanesPage />
    </QueryClientProvider>,
  );
}

describe("PlanesPage", () => {
  it("muestra los planes con precios desde la API", async () => {
    renderWithClient();

    expect(await screen.findByText("Gratuito")).toBeInTheDocument();
    expect(screen.getByText("Destacado")).toBeInTheDocument();
    expect(screen.getByText("Destacado Plus")).toBeInTheDocument();
    expect(screen.getByText("$3.500")).toBeInTheDocument();
  });

  it("el plan gratis muestra 'Tu plan actual' deshabilitado", async () => {
    renderWithClient();

    const button = await screen.findByRole("button", { name: /Tu plan actual/i });
    expect(button).toBeDisabled();
  });

  it("los planes dest/pro muestran que ya no están disponibles, sin botón de Contratar", async () => {
    renderWithClient();

    await screen.findByText("Destacado");

    expect(screen.getAllByText("Este plan ya no está disponible para eventos.")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /Contratar/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Pagar por transferencia/i })).not.toBeInTheDocument();
  });

  it("el plan banner muestra 'Consultar' por WhatsApp", async () => {
    renderWithClient();

    expect(await screen.findByText("Banner web")).toBeInTheDocument();
    const links = screen.getAllByRole("link", { name: /Consultar/i });
    expect(links.length).toBeGreaterThan(0);
    expect(links[0]).toHaveAttribute("href", expect.stringContaining("wa.me"));
  });
});
