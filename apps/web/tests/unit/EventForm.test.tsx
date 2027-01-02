import { HttpResponse, http } from "msw";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { format } from "date-fns";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EventForm } from "@/features/events/components/EventForm";
import { renderWithActiveCity } from "./test-utils";
import { server } from "./mocks/server";

const API_URL = "http://localhost:8000";

function renderWithClient(onContinue = vi.fn()) {
  renderWithActiveCity(<EventForm onContinue={onContinue} />);
  return onContinue;
}

async function selectTime(user: ReturnType<typeof userEvent.setup>, fieldLabel: string, hour: string, minute: string) {
  await user.click(screen.getByLabelText(`${fieldLabel} — hora`));
  await user.click(await screen.findByRole("option", { name: hour }));
  await user.click(screen.getByLabelText(`${fieldLabel} — minutos`));
  await user.click(await screen.findByRole("option", { name: minute }));
}

/** Elige el día 15 del mes siguiente al actual — siempre en el futuro, sin depender de la fecha del sistema. */
async function pickFutureDate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Fecha inicio" }));
  await user.click(screen.getByRole("button", { name: "Mes siguiente" }));
  const days = screen.getAllByText("15", { selector: "button" });
  await user.click(days[0]);
}

/** Elige el día 1 de dos meses atrás para "Fecha fin" — siempre queda
 * antes que "Fecha inicio" (elegida con pickFutureDate), sin depender de
 * la fecha del sistema. */
async function pickPastEndDate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Fecha fin" }));
  await user.click(screen.getByRole("button", { name: "Mes anterior" }));
  await user.click(screen.getByRole("button", { name: "Mes anterior" }));
  const days = screen.getAllByText("1", { selector: "button" });
  await user.click(days[0]);
}

async function fillRequiredFieldsExceptCategory(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/Nombre del evento/), "Mi evento de prueba");
  await pickFutureDate(user);
  await selectTime(user, "Hora inicio", "21", "00");
  await selectTime(user, "Hora fin", "23", "00");
  await user.click(screen.getByRole("tab", { name: "Indicar en el mapa" }));
  await user.type(screen.getByLabelText("Nombre del lugar"), "El Tinglado Bar");
  await user.type(screen.getByLabelText(/Dirección/), "Av. Roca 1240");
  // Clickear el mapa marca las coordenadas (obligatorias en modo "map" —
  // ver event-schema.ts, bug real reportado: sin esto el evento se
  // guardaba sin latitude/longitude).
  const mapContainer = document.querySelector(".leaflet-container");
  if (mapContainer) await user.click(mapContainer);
}

// Etapa 12a: las categorías se cargan de forma asíncrona (GET
// /api/categories) — CategoryMultiSelect muestra un skeleton hasta que
// resuelve, así que hay que esperar el checkbox con findByLabelText en vez
// de asumirlo presente de entrada. Además, si la categoría tiene emoji, el
// label ahora es "🎵 Música en vivo" (no solo el nombre) — se matchea con
// una regex parcial para no depender del emoji exacto.
async function toggleCategory(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(await screen.findByLabelText(new RegExp(label)));
}

describe("EventForm", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("renders all the fields from the event model", async () => {
    const user = userEvent.setup();
    renderWithClient();

    expect(screen.getByLabelText(/Nombre del evento/)).toBeInTheDocument();
    expect(screen.getByLabelText("Descripción")).toBeInTheDocument();
    // Etapa 12a: categorías cargadas de forma asíncrona — CategoryMultiSelect
    // muestra un skeleton hasta que resuelve GET /api/categories.
    expect(await screen.findByRole("group", { name: "Categorías" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fecha inicio" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fecha fin" })).toBeInTheDocument();
    expect(screen.getByLabelText("Hora inicio — hora")).toBeInTheDocument();
    expect(screen.getByLabelText("Hora fin — hora")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Elegir lugar" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Indicar en el mapa" })).toBeInTheDocument();
    expect(screen.getByText("Tipo de entrada")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continuar" })).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Indicar en el mapa" }));
    expect(screen.getByLabelText("Nombre del lugar")).toBeInTheDocument();
    expect(screen.getByLabelText(/Dirección/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Pago" }));

    expect(screen.getByText("WhatsApp del organizador")).toBeInTheDocument();
    expect(screen.getByText("Instagram / redes sociales")).toBeInTheDocument();
    expect(screen.getByText("Página web / ticketera externa")).toBeInTheDocument();
    expect(screen.getByText("Email de contacto")).toBeInTheDocument();
    expect(screen.getByText("En el lugar / mapa el día del evento")).toBeInTheDocument();

    await user.click(screen.getByText("Instagram / redes sociales"));
    expect(screen.getByLabelText(/Usuario de Instagram/)).toBeInTheDocument();
  });

  it("shows validation errors when submitting an empty form", async () => {
    const user = userEvent.setup();
    renderWithClient();

    await user.click(screen.getByRole("button", { name: "Continuar" }));

    expect(await screen.findByText("El título es obligatorio")).toBeInTheDocument();
    expect(screen.getByText("La fecha es obligatoria")).toBeInTheDocument();
    expect(screen.getByText("Elegí un lugar de la lista")).toBeInTheDocument();
  });

  it("does not call the API — Continuar pasa los datos cargados a onContinue", async () => {
    const user = userEvent.setup();
    const onContinue = renderWithClient();

    const nextMonthDate = new Date();
    nextMonthDate.setMonth(nextMonthDate.getMonth() + 1);
    nextMonthDate.setDate(15);
    const expectedDate = format(nextMonthDate, "yyyy-MM-dd");

    await fillRequiredFieldsExceptCategory(user);
    await toggleCategory(user, "Música en vivo");

    await user.click(screen.getByRole("button", { name: "Continuar" }));

    expect(onContinue).toHaveBeenCalledTimes(1);
    const [payload] = onContinue.mock.calls[0];
    expect(payload).toMatchObject({
      title: "Mi evento de prueba",
      date: expectedDate,
      time: "21:00",
      time_end: "23:00",
      date_end: expectedDate, // Etapa 10b — auto-completado, mismo día (no cruza medianoche)
      location_data: expect.objectContaining({
        name: "El Tinglado Bar",
        address: "Av. Roca 1240",
      }),
      categories: ["musica"],
    });
  });

  it("con dirección libre manda solo location_text (sin location_id ni location_data)", async () => {
    const user = userEvent.setup();
    const onContinue = renderWithClient();

    await fillRequiredFieldsExceptCategory(user);
    await toggleCategory(user, "Música en vivo");
    // Cambia de "Indicar en el mapa" (ya completado) a dirección libre: lo
    // del mapa no se manda.
    await user.click(screen.getByRole("button", { name: /No encontrás el lugar/ }));
    await user.type(screen.getByLabelText(/Dirección/), "  Mitre 1234, frente a la plaza  ");

    await user.click(screen.getByRole("button", { name: "Continuar" }));

    expect(onContinue).toHaveBeenCalledTimes(1);
    const [payload] = onContinue.mock.calls[0];
    expect(payload.location_text).toBe("Mitre 1234, frente a la plaza");
    expect(payload).not.toHaveProperty("location_id");
    expect(payload).not.toHaveProperty("location_data");
  });

  it("no tiene selector de plan — la visibilidad se elige en el resumen (Etapa 9b)", async () => {
    renderWithClient();

    expect(screen.queryByText("Elegí tu plan")).not.toBeInTheDocument();
    expect(screen.queryByText("Destacado Plus")).not.toBeInTheDocument();
  });

  it("limits category selection to 3 and disables the rest", async () => {
    const user = userEvent.setup();
    renderWithClient();

    await toggleCategory(user, "Música en vivo");
    await toggleCategory(user, "Fiesta / Baile");
    await toggleCategory(user, "Teatro");

    const feriaCheckbox = screen.getByLabelText(/Feria/) as HTMLInputElement;
    expect(feriaCheckbox).toBeDisabled();

    const musicaCheckbox = screen.getByLabelText(/Música en vivo/) as HTMLInputElement;
    expect(musicaCheckbox).not.toBeDisabled();
    expect(musicaCheckbox.checked).toBe(true);
  });

  it("preselecciona la ciudad activa del usuario y solo lista ciudades activas", async () => {
    renderWithClient();

    await waitFor(() => expect(screen.getByRole("combobox", { name: "Ciudad del evento" })).toHaveTextContent("General Roca"));

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "Ciudad del evento" }));

    expect(await screen.findByRole("option", { name: /Cipolletti/ })).toBeInTheDocument();
    // La ciudad mockeada como default de useCities() en los tests solo incluye
    // activas — no hay forma de aserir la ausencia de inactivas sin agregar
    // una al mock global, cubierto en el test del backend (CityRead is_active).
  });

  it("el payload incluye city_id si el organizador elige otra ciudad", async () => {
    const user = userEvent.setup();
    const onContinue = renderWithClient();

    await waitFor(() => expect(screen.getByRole("combobox", { name: "Ciudad del evento" })).toHaveTextContent("General Roca"));
    await user.click(screen.getByRole("combobox", { name: "Ciudad del evento" }));
    await user.click(await screen.findByRole("option", { name: /Cipolletti/ }));

    await fillRequiredFieldsExceptCategory(user);
    await toggleCategory(user, "Música en vivo");
    await user.click(screen.getByRole("button", { name: "Continuar" }));

    expect(onContinue).toHaveBeenCalledTimes(1);
    const [payload] = onContinue.mock.calls[0];
    expect(payload.city_id).toBe("cccccccc-cccc-4ccc-cccc-cccccccccccc");
  });

  // Hora de fin opcional (migración 0036 del backend) — antes Etapa 10a la
  // hacía obligatoria.

  it("permite continuar sin hora de fin y manda time_end null", async () => {
    const user = userEvent.setup();
    const onContinue = renderWithClient();

    await user.type(screen.getByLabelText(/Nombre del evento/), "Mi evento de prueba");
    await pickFutureDate(user);
    await selectTime(user, "Hora inicio", "22", "00");
    await user.click(screen.getByRole("tab", { name: "Indicar en el mapa" }));
    await user.type(screen.getByLabelText("Nombre del lugar"), "El Tinglado Bar");
    await user.type(screen.getByLabelText(/Dirección/), "Av. Roca 1240");
    const mapContainer = document.querySelector(".leaflet-container");
    if (mapContainer) await user.click(mapContainer);
    await toggleCategory(user, "Música en vivo");
    await user.click(screen.getByRole("button", { name: "Continuar" }));

    expect(onContinue).toHaveBeenCalledTimes(1);
    const [payload] = onContinue.mock.calls[0];
    expect(payload.time_end).toBeNull();
    expect(payload.date_end).toBe(payload.date);
  });

  it("no autocompleta la hora de fin al elegir la hora de inicio", async () => {
    const user = userEvent.setup();
    renderWithClient();

    await pickFutureDate(user);
    await selectTime(user, "Hora inicio", "21", "00");

    expect(screen.getByLabelText("Hora fin — hora")).toHaveTextContent("HH");
    // "Fecha fin" igual se completa con la fecha de inicio.
    const startDateText = screen.getByRole("button", { name: "Fecha inicio" }).textContent;
    expect(screen.getByRole("button", { name: "Fecha fin" })).toHaveTextContent(startDateText ?? "");
  });

  it("'Sin hora de fin' borra una hora de fin ya elegida", async () => {
    const user = userEvent.setup();
    renderWithClient();

    await pickFutureDate(user);
    await selectTime(user, "Hora inicio", "21", "00");
    await selectTime(user, "Hora fin", "23", "00");
    await user.click(screen.getByRole("button", { name: "Sin hora de fin" }));

    expect(screen.getByLabelText("Hora fin — hora")).toHaveTextContent("HH");
    expect(screen.queryByRole("button", { name: "Sin hora de fin" })).not.toBeInTheDocument();
  });

  const POSTERIOR_ERROR = "La fecha y hora de fin debe ser posterior al inicio";
  const dateText = (name: string) => screen.getByRole("button", { name }).textContent ?? "";

  it.each([
    ["igual a", "21"],
    ["anterior a", "03"],
  ])("pasa la fecha fin al día siguiente si la hora de fin es %s la de inicio", async (_, endHour) => {
    const user = userEvent.setup();
    renderWithClient();

    await pickFutureDate(user); // día 15
    await selectTime(user, "Hora inicio", "21", "00");
    await selectTime(user, "Hora fin", endHour, "00");

    expect(dateText("Fecha fin")).toMatch(/^16 /);
    expect(screen.getByText("Termina al día siguiente.")).toBeInTheDocument();
    expect(screen.queryByText(POSTERIOR_ERROR)).not.toBeInTheDocument();
  });

  it.each(["cambiar la hora de fin", "quitar la hora de fin"])(
    "devuelve la fecha fin al mismo día al %s",
    async (action) => {
      const user = userEvent.setup();
      renderWithClient();

      await pickFutureDate(user);
      await selectTime(user, "Hora inicio", "21", "00");
      await selectTime(user, "Hora fin", "03", "00");
      if (action === "quitar la hora de fin") {
        await user.click(screen.getByRole("button", { name: "Sin hora de fin" }));
      } else {
        await selectTime(user, "Hora fin", "23", "00");
      }

      expect(dateText("Fecha fin")).toBe(dateText("Fecha inicio"));
    },
  );

  it("muestra error si se vuelve a poner a mano el mismo día con una hora de fin anterior", async () => {
    const user = userEvent.setup();
    renderWithClient();

    await user.type(screen.getByLabelText(/Nombre del evento/), "Mi evento de prueba");
    await pickFutureDate(user);
    await selectTime(user, "Hora inicio", "21", "00");
    await selectTime(user, "Hora fin", "18", "00");
    await user.click(screen.getByRole("button", { name: "Fecha fin" }));
    await user.click(screen.getAllByText("15", { selector: "button" })[0]);
    await user.click(screen.getByRole("button", { name: "Continuar" }));

    expect(await screen.findByText(POSTERIOR_ERROR)).toBeInTheDocument();
  });

  it("no muestra error de hora de fin con una combinación válida", async () => {
    const user = userEvent.setup();
    renderWithClient();

    await fillRequiredFieldsExceptCategory(user);
    await toggleCategory(user, "Música en vivo");
    await user.click(screen.getByRole("button", { name: "Continuar" }));

    expect(screen.queryByText("La fecha y hora de fin debe ser posterior al inicio")).not.toBeInTheDocument();
  });

  // Aviso suave: empieza de noche y no tiene hora de fin.
  const TIME_END_HINT = "¿A qué hora termina? Así lo seguimos mostrando mientras dure.";

  it.each([
    ["19", false],
    ["20", true],
    ["23", true],
  ])("con inicio %s:00 y sin hora de fin, ¿muestra el aviso? %s", async (hour, shown) => {
    const user = userEvent.setup();
    renderWithClient();

    await selectTime(user, "Hora inicio", hour, "00");

    expect(screen.queryByText(TIME_END_HINT) !== null).toBe(shown);
  });

  it("el aviso desaparece al cargar la hora de fin y no impide continuar sin ella", async () => {
    const user = userEvent.setup();
    const onContinue = renderWithClient();

    await fillRequiredFieldsExceptCategory(user);
    expect(screen.queryByText(TIME_END_HINT)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sin hora de fin" }));
    expect(screen.getByText(TIME_END_HINT)).toBeInTheDocument();
    await toggleCategory(user, "Música en vivo");
    await user.click(screen.getByRole("button", { name: "Continuar" }));

    await waitFor(() => expect(onContinue).toHaveBeenCalledTimes(1));
  });

  // Más de 12 h cruzando la medianoche: confirmación.
  async function submitWithEndTime(hour: string) {
    const user = userEvent.setup();
    const onContinue = renderWithClient();
    await fillRequiredFieldsExceptCategory(user); // 21:00 → 23:00
    await selectTime(user, "Hora fin", hour, "00");
    await toggleCategory(user, "Música en vivo");
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    return { user, onContinue };
  }

  it("pide confirmación si el fin al día siguiente da más de 12 horas", async () => {
    const { user, onContinue } = await submitWithEndTime("18");

    expect(await screen.findByRole("alertdialog")).toHaveTextContent("¿El evento dura 21 horas?");
    expect(onContinue).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Sí, dura 21 horas" }));

    await waitFor(() => expect(onContinue).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("'Corregir la hora' cierra la pregunta sin continuar", async () => {
    const { user, onContinue } = await submitWithEndTime("18");

    await user.click(await screen.findByRole("button", { name: "Corregir la hora" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onContinue).not.toHaveBeenCalled();
  });

  it.each(["03", "09"])("no pregunta si cruza la medianoche y dura 12 horas o menos (fin %s:00)", async (hour) => {
    const { onContinue } = await submitWithEndTime(hour);

    await waitFor(() => expect(onContinue).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  // Etapa 10b — date_end se completa con la fecha de inicio

  it("completa la fecha fin si se elige la hora de inicio ANTES que la fecha de inicio", async () => {
    // Bug real reportado: en este orden, "Fecha fin" quedaba vacía para
    // siempre.
    const user = userEvent.setup();
    renderWithClient();

    await selectTime(user, "Hora inicio", "21", "00");
    await pickFutureDate(user);

    const startDateText = screen.getByRole("button", { name: "Fecha inicio" }).textContent;
    expect(screen.getByRole("button", { name: "Fecha fin" })).toHaveTextContent(startDateText ?? "");
  });

  it("completa la fecha fin al día siguiente si la hora de fin (elegida antes que la fecha) cruza medianoche", async () => {
    const user = userEvent.setup();
    renderWithClient();

    await selectTime(user, "Hora inicio", "23", "30");
    await selectTime(user, "Hora fin", "02", "00");
    await pickFutureDate(user);

    const startDateText = screen.getByRole("button", { name: "Fecha inicio" }).textContent;
    expect(screen.getByRole("button", { name: "Fecha fin" })).not.toHaveTextContent(startDateText ?? "");
  });

  it("muestra error si la fecha de fin queda antes que la fecha de inicio", async () => {
    const user = userEvent.setup();
    renderWithClient();

    await user.type(screen.getByLabelText(/Nombre del evento/), "Mi evento de prueba");
    await pickFutureDate(user);
    await selectTime(user, "Hora inicio", "21", "00");
    await selectTime(user, "Hora fin", "23", "00");
    // Fuerza "Fecha fin" a un valor inválido (antes que "Fecha inicio").
    await pickPastEndDate(user);

    await user.click(screen.getByRole("button", { name: "Continuar" }));

    expect(await screen.findByText("La fecha y hora de fin debe ser posterior al inicio")).toBeInTheDocument();
  });

  // Etapa 12a — categorías dinámicas (GET /api/categories).
  it("shows a checkbox skeleton while categories are loading", async () => {
    server.use(
      http.get(`${API_URL}/api/categories`, async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        return HttpResponse.json([{ id: "1", key: "musica", name: "Música en vivo", emoji: "🎵", color: null, sort_order: 1 }]);
      }),
    );
    renderWithClient();

    expect(screen.getByTestId("category-multiselect-loading")).toBeInTheDocument();
    expect(await screen.findByLabelText(/Música en vivo/)).toBeInTheDocument();
  });

  it("falls back to the hardcoded category list if GET /api/categories fails", async () => {
    server.use(http.get(`${API_URL}/api/categories`, () => HttpResponse.json({ detail: "error" }, { status: 500 })));
    renderWithClient();

    expect(await screen.findByLabelText(/Música en vivo/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Deportes/)).toBeInTheDocument();
  });

  // Selector de modo de precio — solo aplica a ticket_type="pago".
  describe("price_mode", () => {
    it("shows the price_mode selector only for 'Pago', not for 'Gratis' nor 'Anticipo'", async () => {
      const user = userEvent.setup();
      renderWithClient();

      expect(screen.queryByText("Monto fijo")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Pago" }));
      expect(screen.getByText("Monto fijo")).toBeInTheDocument();
      expect(screen.getByText("Consultar")).toBeInTheDocument();
      expect(screen.getByText("Ver en descripción")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Entrada anticipada" }));
      expect(screen.queryByText("Monto fijo")).not.toBeInTheDocument();
    });

    it("hides the price input and sends price_mode='consultar' without price_at_door", async () => {
      const user = userEvent.setup();
      const onContinue = renderWithClient();

      await fillRequiredFieldsExceptCategory(user);
      await toggleCategory(user, "Música en vivo");
      await user.click(screen.getByRole("button", { name: "Pago" }));
      expect(screen.getByLabelText("Precio en puerta")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Consultar" }));
      expect(screen.queryByLabelText("Precio en puerta")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Continuar" }));

      expect(onContinue).toHaveBeenCalledTimes(1);
      const [payload] = onContinue.mock.calls[0];
      expect(payload).toMatchObject({
        ticket_type: "pago",
        price_mode: "consultar",
        price_at_door: undefined,
      });
    });

    it("resets price_mode to 'fixed' when switching away from 'Pago'", async () => {
      const user = userEvent.setup();
      const onContinue = renderWithClient();

      await fillRequiredFieldsExceptCategory(user);
      await toggleCategory(user, "Música en vivo");
      await user.click(screen.getByRole("button", { name: "Pago" }));
      await user.click(screen.getByRole("button", { name: "Ver en descripción" }));
      await user.click(screen.getByRole("button", { name: "Entrada anticipada" }));
      await user.type(screen.getByLabelText("Precio en puerta"), "3000");
      await user.type(screen.getByLabelText("Precio entrada anticipada"), "2000");

      await user.click(screen.getByRole("button", { name: "Continuar" }));

      expect(onContinue).toHaveBeenCalledTimes(1);
      const [payload] = onContinue.mock.calls[0];
      expect(payload).toMatchObject({ ticket_type: "anticipo", price_mode: "fixed" });
    });
  });
});
