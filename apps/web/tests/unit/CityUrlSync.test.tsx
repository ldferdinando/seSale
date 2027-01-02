import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

import { CityUrlSync } from "@/features/cities/components/CityUrlSync";
import { useActiveCity } from "@/hooks/useActiveCity";
import { renderWithActiveCity } from "./test-utils";

function Controls() {
  const { selectAll, isReady } = useActiveCity();
  return (
    <button type="button" onClick={selectAll}>
      {isReady ? "todas" : "cargando"}
    </button>
  );
}

async function renderAt(url: string) {
  window.history.replaceState(null, "", url);
  nav.pathname = window.location.pathname;
  const user = userEvent.setup();
  renderWithActiveCity(
    <>
      <CityUrlSync />
      <Controls />
    </>,
  );
  await screen.findByRole("button", { name: "todas" });
  return user;
}

describe("CityUrlSync", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("no toca la URL si nadie eligió ciudades", async () => {
    await renderAt("/");

    expect(window.location.search).toBe("");
  });

  it("refleja lo que se elige, conservando otros parámetros", async () => {
    const user = await renderAt("/categorias/musica?utm=x");

    await user.click(screen.getByRole("button", { name: "todas" }));

    expect(window.location.pathname).toBe("/categorias/musica");
    expect(window.location.search).toBe("?utm=x&ciudades=todas");
  });

  it("vuelve a poner la selección guardada al navegar a un listado", async () => {
    window.localStorage.setItem("sesale_selected_city_ids", '"all"');

    await renderAt("/lugares");

    await waitFor(() => expect(window.location.search).toBe("?ciudades=todas"));
  });

  it("no agrega nada en páginas que no dependen de la ciudad", async () => {
    window.localStorage.setItem("sesale_selected_city_ids", '"all"');

    await renderAt("/eventos/123");

    expect(window.location.search).toBe("");
  });
});
