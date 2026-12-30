import { screen } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

/** Elige el día 15 del mes siguiente al actual — siempre en el futuro, sin depender de la fecha del sistema. */
async function pickFutureDate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Fecha inicio" }));
  await user.click(screen.getByRole("button", { name: "Mes siguiente" }));
  const days = screen.getAllByText("15", { selector: "button" });
  await user.click(days[0]);
}

async function selectTime(user: ReturnType<typeof userEvent.setup>, fieldLabel: string, hour: string, minute: string) {
  await user.click(screen.getByLabelText(`${fieldLabel} — hora`));
  await user.click(await screen.findByRole("option", { name: hour }));
  await user.click(screen.getByLabelText(`${fieldLabel} — minutos`));
  await user.click(await screen.findByRole("option", { name: minute }));
}

export async function fillRequiredFields(user: ReturnType<typeof userEvent.setup>) {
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
  // Etapa 12a: categorías dinámicas — CategoryMultiSelect muestra un
  // skeleton hasta que resuelve GET /api/categories, y el label incluye el
  // emoji ("🎵 Música en vivo") — se espera y matchea parcial.
  await user.click(await screen.findByLabelText(/Música en vivo/));
}
