import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

import { PublishFlow } from "@/features/events/components/PublishFlow";
import { fillRequiredFields } from "./publish-form-helpers";
import { renderWithActiveCity } from "./test-utils";

function renderWithClient() {
  return renderWithActiveCity(<PublishFlow />);
}

describe("PublishFlow", () => {
  beforeEach(() => {
    push.mockClear();
    window.localStorage.clear();
  });

  it("el formulario no tiene selector de plan", async () => {
    const user = userEvent.setup();
    renderWithClient();

    await fillRequiredFields(user);

    expect(screen.queryByText("Elegí tu plan")).not.toBeInTheDocument();
  });

  it("Continuar navega al resumen, que ya no pregunta por un plan pago", async () => {
    const user = userEvent.setup();
    renderWithClient();

    await fillRequiredFields(user);
    await user.click(screen.getByRole("button", { name: "Continuar" }));

    expect(await screen.findByText("Mi evento de prueba")).toBeInTheDocument();
    expect(screen.queryByText("Elegí visibilidad")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publicar evento" })).toBeInTheDocument();
  });

  it("'Publicar evento' publica el evento y redirige a /mis-eventos", async () => {
    const user = userEvent.setup();
    renderWithClient();

    await fillRequiredFields(user);
    await user.click(screen.getByRole("button", { name: "Continuar" }));

    expect(await screen.findByText("Mi evento de prueba")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Publicar evento" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/mis-eventos?published=1"));
  });

  it("Editar datos vuelve al formulario conservando lo cargado", async () => {
    const user = userEvent.setup();
    renderWithClient();

    await fillRequiredFields(user);
    await user.click(screen.getByRole("button", { name: "Continuar" }));

    await screen.findByText("Mi evento de prueba");
    await user.click(screen.getByRole("button", { name: /Editar datos/ }));

    expect(await screen.findByLabelText(/Nombre del evento/)).toHaveValue("Mi evento de prueba");
  });
});
