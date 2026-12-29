import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EventFilters, SEARCH_DEBOUNCE_MS } from "@/features/events/components/EventFilters";
import type { EventFiltersState } from "@/features/events/types";

describe("EventFilters", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 1)); // domingo 2026-03-01
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the day/night moment pills inside the filters section", () => {
    render(<EventFilters filters={{}} onChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: /De día/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /De noche/ })).toBeInTheDocument();
  });

  it("calls onChange with moment='nocturno' when clicking 'De noche'", () => {
    const onChange = vi.fn();
    render(<EventFilters filters={{}} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: /De noche/ }));

    expect(onChange).toHaveBeenCalledWith({ moment: "nocturno" });
  });

  it("calls onChange with the search term only after the debounce", () => {
    const onChange = vi.fn();
    render(<EventFilters filters={{}} onChange={onChange} />);

    fireEvent.change(screen.getByLabelText("Buscar"), { target: { value: "jazz" } });
    expect(onChange).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));

    expect(onChange).toHaveBeenCalledWith({ search: "jazz" });
  });

  it("emits a single onChange when typing several keys quickly", () => {
    const onChange = vi.fn();
    render(<EventFilters filters={{}} onChange={onChange} />);
    const input = screen.getByLabelText("Buscar");

    for (const value of ["r", "ro", "roc", "rock"]) {
      fireEvent.change(input, { target: { value } });
      act(() => vi.advanceTimersByTime(100));
    }
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ search: "rock" });
  });

  it("does not emit a search with fewer than 3 characters", () => {
    const onChange = vi.fn();
    render(<EventFilters filters={{}} onChange={onChange} />);

    fireEvent.change(screen.getByLabelText("Buscar"), { target: { value: "ja" } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS * 2));

    expect(onChange).not.toHaveBeenCalled();
  });

  it("clears an active search when the text drops below 3 characters", () => {
    const onChange = vi.fn();
    render(<EventFilters filters={{ search: "jazz" }} onChange={onChange} />);

    fireEvent.change(screen.getByLabelText("Buscar"), { target: { value: "ja" } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));

    expect(onChange).toHaveBeenCalledWith({ search: undefined });
  });

  it("trims the search term and skips emitting when it did not change", () => {
    const onChange = vi.fn();
    render(<EventFilters filters={{ search: "jazz" }} onChange={onChange} />);

    fireEvent.change(screen.getByLabelText("Buscar"), { target: { value: "jazz " } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));

    expect(onChange).not.toHaveBeenCalled();
  });

  it("calls onChange with tomorrow's date when clicking 'Mañana'", () => {
    const onChange = vi.fn();
    render(<EventFilters filters={{}} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: /Mañana/ }));

    expect(onChange).toHaveBeenCalledWith({ dateFrom: "2026-03-02", dateTo: "2026-03-02" });
  });

  it("clears the date range from the 'Limpiar' button in the calendar panel header", () => {
    const onChange = vi.fn();
    render(<EventFilters filters={{ dateFrom: "2026-03-01", dateTo: "2026-03-01" }} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: /Elegir fecha/ }));
    fireEvent.click(screen.getByRole("button", { name: "Limpiar" }));

    expect(onChange).toHaveBeenCalledWith({ dateFrom: undefined, dateTo: undefined });
  });

  it("opens the calendar and selects a day", () => {
    const onChange = vi.fn();
    render(<EventFilters filters={{}} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: /Elegir fecha/ }));
    fireEvent.click(screen.getByRole("button", { name: "15" }));
    fireEvent.click(screen.getByRole("button", { name: /Ver eventos/ }));

    expect(onChange).toHaveBeenCalledWith({ dateFrom: "2026-03-15", dateTo: "2026-03-15" });
  });

  it("does not show 'Limpiar filtros' with no active filter", () => {
    render(<EventFilters filters={{}} onChange={vi.fn()} />);

    expect(screen.queryByRole("button", { name: /Limpiar filtros/ })).not.toBeInTheDocument();
  });

  it("shows 'Limpiar filtros' with only the category filter active, and the count is 1", () => {
    render(<EventFilters filters={{ category: "musica" }} onChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Limpiar filtros (1)" })).toBeInTheDocument();
  });

  it("shows 'Limpiar filtros' with only the moment filter active", () => {
    render(<EventFilters filters={{ moment: "nocturno" }} onChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Limpiar filtros (1)" })).toBeInTheDocument();
  });

  it("shows 'Limpiar filtros' with only the date filter active", () => {
    render(<EventFilters filters={{ dateFrom: "2026-03-01", dateTo: "2026-03-01" }} onChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Limpiar filtros (1)" })).toBeInTheDocument();
  });

  // Etapa "Listado compacto + limpiar filtros": el texto del botón muestra
  // la cantidad de filtros activos — dateFrom/dateTo cuentan como un solo
  // filtro (countActiveFilters), así que con los 4 activos el total es 4.
  it("shows 'Limpiar filtros (4)' with every filter active, and resets category, date, moment and ticketType", () => {
    const onChange = vi.fn();
    render(
      <EventFilters
        filters={{ category: "musica", dateFrom: "2026-03-01", dateTo: "2026-03-01", moment: "nocturno", ticketType: "pago" }}
        onChange={onChange}
      />,
    );

    const clearButton = screen.getByRole("button", { name: "Limpiar filtros (4)" });
    fireEvent.click(clearButton);

    expect(onChange).toHaveBeenCalledWith({
      category: undefined,
      dateFrom: undefined,
      dateTo: undefined,
      moment: undefined,
      ticketType: undefined,
    });
  });

  // Etapa 12b — filtro de tipo de entrada
  it("passes ticketType='gratis' when clicking the 'Gratis' chip", () => {
    const onChange = vi.fn();
    render(<EventFilters filters={{}} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Gratis" }));

    expect(onChange).toHaveBeenCalledWith({ ticketType: "gratis" });
  });

  it("passes ticketType=undefined when clicking 'Todos'", () => {
    const onChange = vi.fn();
    render(<EventFilters filters={{ ticketType: "pago" }} onChange={onChange} />);

    const ticketGroup = screen.getByRole("group", { name: "Tipo de entrada" });
    fireEvent.click(within(ticketGroup).getByRole("button", { name: "Todos" }));

    expect(onChange).toHaveBeenCalledWith({ ticketType: undefined });
  });

  it("marks the active ticket-type chip as pressed", () => {
    render(<EventFilters filters={{ ticketType: "pago" }} onChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Pago" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Gratis" })).toHaveAttribute("aria-pressed", "false");
  });

  it("counts ticketType as an active filter for 'Limpiar filtros'", () => {
    render(<EventFilters filters={{ category: "musica", ticketType: "gratis" }} onChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Limpiar filtros (2)" })).toBeInTheDocument();
  });

  // Etapa "Listado compacto + limpiar filtros": botón con área táctil mínima
  // (40px) y contraste AA en los dos temas (border-primary/text-primary
  // sobre bg-card, no más bg-surface-5/text-white).
  it("gives 'Limpiar filtros' a 40px-tall touch target and primary-colored outline", () => {
    render(<EventFilters filters={{ category: "musica" }} onChange={vi.fn()} />);

    const clearButton = screen.getByRole("button", { name: "Limpiar filtros (1)" });
    expect(clearButton.className).toContain("min-h-10");
    expect(clearButton.className).toContain("border-primary");
    expect(clearButton.className).toContain("text-primary");
    expect(clearButton.className).not.toContain("bg-surface-5");
  });

  // Etapa 11b — Parte 3c: DateFilter guardaba el preset activo ("Este finde",
  // etc.) en estado local — si el padre limpiaba el filtro de fecha desde
  // afuera (ej. "Limpiar filtros"), el botón del preset seguía marcado como
  // activo aunque dateFrom/dateTo ya estuvieran vacíos.
  it("un-marks the active date preset when the parent clears the filter externally", () => {
    function Wrapper() {
      const [filters, setFilters] = useState<EventFiltersState>({});
      return (
        <>
          <EventFilters filters={filters} onChange={setFilters} />
          <button type="button" onClick={() => setFilters({})}>
            reset-externo
          </button>
        </>
      );
    }
    render(<Wrapper />);

    fireEvent.click(screen.getByRole("button", { name: /Este finde/ }));
    expect(screen.getByRole("button", { name: /Este finde/ })).toHaveClass("bg-primary");

    fireEvent.click(screen.getByRole("button", { name: "reset-externo" }));

    expect(screen.getByRole("button", { name: /Este finde/ })).not.toHaveClass("bg-primary");
  });
});
