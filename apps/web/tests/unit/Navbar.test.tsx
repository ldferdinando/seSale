import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/",
}));

import { Navbar } from "@/components/layout/Navbar";
import { clearToken, setToken } from "@/features/auth/lib/token-store";
import { makeUser } from "./mocks/handlers";
import { server } from "./mocks/server";
import { renderWithActiveCity as renderWithClient } from "./test-utils";

const API_URL = "http://localhost:8000";

describe("Navbar", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearToken();
  });

  it("does not show 'Ingresar'/'Registrarse' when there is no active session (Etapa 11b: acceso solo desde el botón inferior)", async () => {
    renderWithClient(<Navbar />);

    await screen.findByRole("button", { name: /Gral\. Roca/ });
    expect(screen.queryByRole("link", { name: /Ingresar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Registrarse/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Mi cuenta/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Cerrar sesión/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Panel admin/)).not.toBeInTheDocument();
  });

  it("shows the '¿Qué es seSALE?' link regardless of session state", async () => {
    renderWithClient(<Navbar />);

    const link = await screen.findByRole("link", { name: /¿Qué es seSALE\?/ });
    expect(link).toHaveAttribute("href", "/que-es-sesale");
  });

  it("shows public_name, 'Publicar evento' and 'Cerrar sesión' for a logged in user", async () => {
    server.use(http.get(`${API_URL}/api/users/me`, () => HttpResponse.json(makeUser({ role: "user" }))));
    setToken("test-token");
    renderWithClient(<Navbar />);

    const accountLink = await screen.findByRole("link", { name: /El Tinglado Bar/ });
    expect(accountLink).toHaveAttribute("href", "/mi-cuenta");

    const publishLink = screen.getByRole("link", { name: /Publicar evento/ });
    expect(publishLink).toHaveAttribute("href", "/publicar");

    expect(screen.getByRole("button", { name: /Cerrar sesión/ })).toBeInTheDocument();
    expect(screen.queryByText(/Ingresar/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Registrarse/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Panel admin/)).not.toBeInTheDocument();
  });

  it("falls back to the email when public_name is empty", async () => {
    server.use(
      http.get(`${API_URL}/api/users/me`, () => HttpResponse.json(makeUser({ role: "user", public_name: "" }))),
    );
    setToken("test-token");
    renderWithClient(<Navbar />);

    const accountLink = await screen.findByRole("link", { name: /organizador@sesale\.com\.ar/ });
    expect(accountLink).toHaveAttribute("href", "/mi-cuenta");
  });

  it("shows 'Panel admin' only for admins", async () => {
    server.use(http.get(`${API_URL}/api/users/me`, () => HttpResponse.json(makeUser({ role: "admin" }))));
    setToken("test-token");
    renderWithClient(<Navbar />);

    const adminLink = await screen.findByRole("link", { name: /Panel admin/ });
    expect(adminLink).toHaveAttribute("href", "/admin");
  });

  it("logs out and redirects to home on 'Cerrar sesión'", async () => {
    server.use(http.get(`${API_URL}/api/users/me`, () => HttpResponse.json(makeUser({ role: "user" }))));
    setToken("test-token");
    const user = userEvent.setup();
    renderWithClient(<Navbar />);

    const logoutButton = await screen.findByRole("button", { name: /Cerrar sesión/ });
    await user.click(logoutButton);

    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/"));
  });

  it("shows a skeleton while detecting the active city, then the city name", async () => {
    renderWithClient(<Navbar />);

    expect(screen.getByTestId("city-selector-skeleton")).toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole("button", { name: /Gral\. Roca/ })).toBeInTheDocument());
    expect(screen.queryByTestId("city-selector-skeleton")).not.toBeInTheDocument();
  });

  const ROCA_ID = "22222222-2222-2222-2222-222222222222";
  const CIPO_ID = "cccccccc-cccc-4ccc-cccc-cccccccccccc";

  async function openSelector(name: RegExp = /Gral\. Roca/) {
    const user = userEvent.setup();
    renderWithClient(<Navbar />);
    const button = await screen.findByRole("button", { name });
    await user.click(button);
    const dialog = screen.getByRole("dialog", { name: "Elegir ciudades" });
    const box = (label: RegExp) => within(dialog).getByRole("checkbox", { name: label });
    return { user, button, dialog, box };
  }

  it("abre casillas con 'Todas' y cada ciudad activa, marcando la actual", async () => {
    const { button, box } = await openSelector();

    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button).toHaveAccessibleName("Ciudades: Gral. Roca");
    expect(box(/Todas las ciudades/)).not.toBeChecked();
    expect(box(/General Roca/)).toBeChecked();
    expect(box(/Cipolletti/)).not.toBeChecked();
    // El foco entra al panel para usarlo con teclado.
    expect(box(/Todas las ciudades/)).toHaveFocus();
  });

  it("suma ciudades sin cerrar el panel y resume la selección en el botón", async () => {
    const { user, button, box } = await openSelector();

    await user.click(box(/Cipolletti/));

    expect(box(/General Roca/)).toBeChecked();
    expect(box(/Cipolletti/)).toBeChecked();
    expect(button).toHaveAccessibleName("Ciudades: Roca + 1");
    expect(JSON.parse(window.localStorage.getItem("sesale_selected_city_ids") as string)).toEqual([ROCA_ID, CIPO_ID]);
  });

  it("'Todas' desmarca el resto; marcar una ciudad desmarca 'Todas'", async () => {
    const { user, button, box } = await openSelector();

    await user.click(box(/Todas las ciudades/));
    expect(box(/Todas las ciudades/)).toBeChecked();
    expect(box(/General Roca/)).not.toBeChecked();
    expect(box(/Cipolletti/)).not.toBeChecked();
    expect(button).toHaveAccessibleName("Ciudades: Todas las ciudades");

    await user.click(box(/Cipolletti/));
    expect(box(/Todas las ciudades/)).not.toBeChecked();
    expect(button).toHaveAccessibleName("Ciudades: Cipolletti");
    expect(window.localStorage.getItem("sesale_selected_city_id")).toBe(CIPO_ID);
  });

  it("desmarcar la última ciudad vuelve a 'Todas'", async () => {
    const { user, box } = await openSelector();

    await user.click(box(/General Roca/));

    expect(box(/Todas las ciudades/)).toBeChecked();
  });

  it("se maneja con teclado: espacio marca, Escape cierra y devuelve el foco", async () => {
    const { user, button, box } = await openSelector();

    await user.tab();
    await user.tab();
    expect(box(/Cipolletti/)).toHaveFocus();
    await user.keyboard(" ");
    expect(box(/Cipolletti/)).toBeChecked();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it("se cierra con 'Listo' y al tocar afuera", async () => {
    const { user, button } = await openSelector();

    await user.click(screen.getByRole("button", { name: "Listo" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(button);
    await user.click(document.body);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("'Detectar mi ubicación' clears the saved city and re-triggers detection", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem("sesale_selected_city_id", "cccccccc-cccc-4ccc-cccc-cccccccccccc");
    renderWithClient(<Navbar />);

    const cityButton = await screen.findByRole("button", { name: /Cipolletti/ });
    await user.click(cityButton);
    await user.click(screen.getByRole("button", { name: /Detectar mi ubicación/ }));

    // Sin GPS disponible en jsdom, vuelve a caer al default (General Roca).
    await waitFor(() => expect(screen.getByRole("button", { name: /Gral\. Roca/ })).toBeInTheDocument());
  });
});
