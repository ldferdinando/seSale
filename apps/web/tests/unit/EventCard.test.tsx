import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";

import { EventCard } from "@/features/events/components/EventCard";
import { makeEvent } from "./mocks/handlers";

// Etapa 12a: EventCard usa useCategoryCatalog() (TanStack Query) para el
// label de categoría — necesita un QueryClientProvider en el árbol, aunque
// el hook ya devuelve el fallback hardcodeado de forma síncrona mientras la
// query real está en vuelo (ver useCategoryCatalog.ts).
function renderCard(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe("EventCard", () => {
  it("renders title and location", () => {
    const event = makeEvent({ title: "Feria de Artesanos" });

    renderCard(<EventCard event={event} />);

    expect(screen.getByText("Feria de Artesanos")).toBeInTheDocument();
    expect(screen.getByText("El Tinglado Bar")).toBeInTheDocument();
  });

  // Etapa "publicación libre": el plan ya no afecta la card (ni texto ni
  // estilo) — la única variante visual es tener o no un flyer aprobado, y
  // desde "Listado compacto" ni siquiera eso: la miniatura absorbe la
  // diferencia (flyer real o placeholder), la fila es siempre la misma.
  it("does not render any plan text badge, for any plan", () => {
    renderCard(<EventCard event={makeEvent({ plan: "gratis" })} />);
    expect(screen.queryByText("Destacado")).not.toBeInTheDocument();
    expect(screen.queryByText("Destacado Plus")).not.toBeInTheDocument();

    renderCard(<EventCard event={makeEvent({ plan: "dest" })} />);
    expect(screen.queryByText("Destacado")).not.toBeInTheDocument();

    renderCard(<EventCard event={makeEvent({ plan: "pro" })} />);
    expect(screen.queryByText("Destacado Plus")).not.toBeInTheDocument();
  });

  it("renders the category label above the title, in text form", () => {
    const event = makeEvent({ categories: ["musica", "recital"] });

    renderCard(<EventCard event={event} />);

    expect(screen.getByText("Música en vivo")).toBeInTheDocument();
  });

  // Etapa "Listado compacto": una sola fila para todos los eventos, con o
  // sin flyer — ya no hay una card grande de imagen completa para los que
  // tienen flyer. El plan tampoco influye (ver test de arriba).
  it("renders the same flat-row card regardless of plan or flyer", () => {
    const withFlyer = renderCard(
      <EventCard event={makeEvent({ plan: "pro", flyer_url: "/uploads/flyers/1/flyer.jpg" })} />,
    );
    const cardWithFlyer = screen.getByTestId("event-card");
    expect(cardWithFlyer.className).toContain("border-transparent");
    expect(cardWithFlyer.className).toContain("bg-transparent");
    expect(cardWithFlyer.className).not.toContain("aspect-[1080/1350]");
    withFlyer.unmount();

    renderCard(<EventCard event={makeEvent({ plan: "gratis", flyer_url: null })} />);
    const cardWithoutFlyer = screen.getByTestId("event-card");
    expect(cardWithoutFlyer.className).toContain("border-transparent");
    expect(cardWithoutFlyer.className).toContain("bg-transparent");
  });

  // .evi border-bottom en seSALE.html: separador entre filas, sin borde en
  // la última (:last-child) — aplica a todo evento, tenga o no flyer.
  it("draws the row separator on the link, except on the last item, regardless of flyer", () => {
    renderCard(<EventCard event={makeEvent({ flyer_url: null })} />);
    expect(screen.getByTestId("event-card-link").className).toContain("border-eviSep");
    expect(screen.getByTestId("event-card-link").className).toContain("last:border-b-0");
  });

  // Etapa "Listado compacto": la miniatura (4:5) va siempre, con el flyer
  // real si hay uno aprobado, o un placeholder del mismo tamaño si no —
  // así todas las filas quedan alineadas.
  it("with a flyer shows it as a small 4:5 thumbnail, lazy-loaded with a descriptive alt", () => {
    const event = makeEvent({ title: "Show con flyer", flyer_url: "/uploads/flyers/1/flyer.jpg" });

    const { container } = renderCard(<EventCard event={event} />);

    const thumbnail = screen.getByTestId("event-card-thumbnail");
    expect(thumbnail.className).toContain("aspect-[4/5]");
    expect(screen.queryByTestId("event-card-thumbnail-placeholder")).not.toBeInTheDocument();

    const img = container.querySelector("img");
    expect(img).toHaveAttribute("src", expect.stringContaining("flyer.jpg"));
    expect(img).toHaveAttribute("alt", "Show con flyer");
    // URL del backend (/uploads/...) → pasa por el optimizador de next/image.
    expect(img?.getAttribute("src")).toContain("/_next/image?url=");
    // Lazy por defecto: ninguna miniatura se marca `priority`.
    expect(img).toHaveAttribute("loading", "lazy");
  });

  it("without a flyer shows the category-tinted placeholder, same thumbnail size", () => {
    const event = makeEvent({ flyer_url: null, categories: ["musica"] });

    const { container } = renderCard(<EventCard event={event} />);

    expect(container.querySelector("img")).not.toBeInTheDocument();
    const thumbnail = screen.getByTestId("event-card-thumbnail");
    expect(thumbnail.className).toContain("aspect-[4/5]");
    const placeholder = screen.getByTestId("event-card-thumbnail-placeholder");
    expect(placeholder).toBeInTheDocument();
    // Ícono de la categoría (musica → Music2), coloreado con el color de esa
    // categoría (ver CATEGORY_STYLES en categoryStyles.ts).
    expect(placeholder.querySelector("svg")).toBeInTheDocument();
  });

  it("falls back to the default (gray, Ticket icon) placeholder for an unknown category", () => {
    const event = makeEvent({ flyer_url: null, categories: ["categoria-inexistente"] });

    renderCard(<EventCard event={event} />);

    const placeholder = screen.getByTestId("event-card-thumbnail-placeholder");
    expect(placeholder.querySelector("svg")).toBeInTheDocument();
  });

  it("with a flyer shows the event data (date, name, hour/venue) next to the thumbnail", () => {
    const event = makeEvent({
      plan: "gratis",
      title: "Show con flyer",
      flyer_url: "/uploads/flyers/1/flyer.jpg",
      date: "2099-01-01",
      date_end: "2099-01-01",
      time: "21:00:00",
    });

    renderCard(<EventCard event={event} />);

    expect(screen.getByText("Show con flyer")).toBeInTheDocument();
    expect(screen.getByTestId("event-card-hour")).toBeInTheDocument();
    expect(screen.getByText("El Tinglado Bar")).toBeInTheDocument();
  });

  // Etapa "Listado compacto": el título puede ocupar hasta 2 líneas (en vez
  // de truncarse en una sola) — line-clamp-2, sin parche de JS.
  it("allows the title to wrap up to 2 lines instead of truncating to one", () => {
    const event = makeEvent({ title: "Un título de evento bastante largo para forzar el wrap" });

    renderCard(<EventCard event={event} />);

    const title = screen.getByText(event.title);
    expect(title.className).toContain("line-clamp-2");
  });

  // Toda la fila es un único <Link> clickeable, con foco visible por
  // teclado (focus-visible:ring).
  it("is a single clickable link to the event detail, with a visible keyboard focus ring", () => {
    const event = makeEvent({ id: "99999999-9999-9999-9999-999999999999" });

    renderCard(<EventCard event={event} />);

    const link = screen.getByTestId("event-card-link");
    expect(link).toHaveAttribute("href", "/eventos/99999999-9999-9999-9999-999999999999");
    expect(link.className).toContain("focus-visible:ring-2");
    expect(link.className).toContain("focus-visible:ring-primary");
  });

  // Etapa 10a: EventCard antes no mostraba ninguna hora.
  // Etapa 10c: ahora muestra el rango completo (formatEventDateRange), no
  // solo la hora de inicio — makeEvent() por default tiene date === date_end.
  it("shows the start time in 24hs format, converted to hora argentina", () => {
    const event = makeEvent({ date: "2099-01-01", date_end: "2099-01-01", time: "21:00:00" });

    renderCard(<EventCard event={event} />);

    // 21:00 UTC -3h = 18:00 hora Argentina
    expect(screen.getByTestId("event-card").textContent).toContain("18:00");
  });

  // Etapa "Cambios de diseño TIPO B v2.2" (punto 9): la hora se muestra
  // destacada (negrita + color principal), separada del nombre del lugar
  // — antes ambos heredaban el mismo `text-ink-4` del <p> padre. Sin
  // parseo de string: hora y lugar ya son campos estructurados distintos
  // (event.time/location.name), no un texto combinado tipo "21:30 · Bar".
  it("shows the hour in bold and text-primary, separate from the venue name", () => {
    const event = makeEvent({
      date: "2099-01-01",
      date_end: "2099-01-01",
      time: "21:00:00",
      time_end: "23:00:00",
    });

    renderCard(<EventCard event={event} />);

    const hourEl = screen.getByTestId("event-card-hour");
    expect(hourEl.textContent).toContain("18:00 – 20:00");
    expect(hourEl.className).toContain("font-bold");
    expect(hourEl.className).toContain("text-primary");

    const venueText = screen.getByText("El Tinglado Bar");
    expect(venueText.className).not.toContain("font-bold");
  });

  // Etapa 10c: date_end en la card.
  it("with date === date_end, shows only the hour range (no date, no +1)", () => {
    const event = makeEvent({
      date: "2099-01-01",
      date_end: "2099-01-01",
      time: "21:00:00",
      time_end: "23:00:00",
    });

    renderCard(<EventCard event={event} />);

    // 21:00/23:00 UTC -3h = 18:00/20:00 hora Argentina
    expect(screen.getByTestId("event-card").textContent).toContain("18:00 – 20:00 hs");
    expect(screen.queryByText(/\+1/)).not.toBeInTheDocument();
  });

  it("with date_end = date + 1 day, shows the +1 suffix in a smaller, secondary span", () => {
    const event = makeEvent({
      date: "2099-01-01",
      date_end: "2099-01-02",
      time: "22:00:00",
      time_end: "06:00:00",
    });

    renderCard(<EventCard event={event} />);

    const card = screen.getByTestId("event-card");
    expect(card.textContent).toContain("19:00 – 03:00");
    const suffix = card.querySelector(".text-\\[10px\\]");
    expect(suffix).toBeInTheDocument();
    expect(suffix?.textContent).toContain("+1");
  });

  it("with date_end > date + 1 day, shows the range with short dates", () => {
    const event = makeEvent({
      date: "2099-01-01",
      date_end: "2099-01-03",
      time: "23:00:00",
      time_end: "05:00:00",
    });

    renderCard(<EventCard event={event} />);

    expect(screen.getByTestId("event-card").textContent).toContain("20:00 1/1 – 02:00 3/1 hs");
  });

  // Etapa 10b-2: eventos dados de baja por el organizador — solo llegan a
  // esta card vía /mis-eventos (el listado público ya los filtra).
  it("shows a faded card and a badge when is_active is false", () => {
    const event = makeEvent({ is_active: false });

    renderCard(<EventCard event={event} />);

    expect(screen.getByTestId("event-inactive-badge")).toBeInTheDocument();
    expect(screen.getByTestId("event-card").className).toContain("opacity-50");
  });

  it("does not show the inactive badge when is_active is true", () => {
    const event = makeEvent({ is_active: true });

    renderCard(<EventCard event={event} />);

    expect(screen.queryByTestId("event-inactive-badge")).not.toBeInTheDocument();
    expect(screen.getByTestId("event-card").className).not.toContain("opacity-50");
  });
});
