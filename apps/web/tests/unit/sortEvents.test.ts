import { describe, expect, it } from "vitest";

import { sortEventsForAgenda } from "@/features/events/lib/sortEvents";

interface Row {
  id: string;
  date: string;
  time: string;
}

const row = (id: string, date: string, time: string): Row => ({ id, date, time });

describe("sortEventsForAgenda", () => {
  it("orders by date ascending first", () => {
    const sorted = sortEventsForAgenda([
      row("late", "2026-10-06", "20:00:00"),
      row("early", "2026-10-05", "23:00:00"),
    ]);

    expect(sorted.map((e) => e.id)).toEqual(["early", "late"]);
  });

  it("no longer tie-breaks by plan — Etapa 'publicación libre' sacó esa jerarquía", () => {
    const sorted = sortEventsForAgenda([
      row("first-in", "2026-10-05", "18:00:00"),
      row("second-in", "2026-10-05", "18:00:00"),
    ]);

    // Mismo día y hora: el orden de entrada se preserva (sort estable),
    // no hay ningún desempate por plan.
    expect(sorted.map((e) => e.id)).toEqual(["first-in", "second-in"]);
  });

  it("compares start times in Argentina time, not raw UTC (22:00 ART = 01:00 UTC goes last)", () => {
    const sorted = sortEventsForAgenda([
      row("22hs-art", "2026-10-17", "01:00:00"),
      row("20hs-art", "2026-10-17", "23:00:00"),
    ]);

    expect(sorted.map((e) => e.id)).toEqual(["20hs-art", "22hs-art"]);
  });

  it("within the same day orders by start time", () => {
    const sorted = sortEventsForAgenda([
      row("22", "2026-10-05", "22:00:00"),
      row("19", "2026-10-05", "19:00:00"),
      row("10", "2026-10-05", "10:00:00"),
    ]);

    expect(sorted.map((e) => e.id)).toEqual(["10", "19", "22"]);
  });

  it("keeps the incoming order on full ties and does not mutate the input", () => {
    const input = [
      row("b", "2026-10-05", "20:00:00"),
      row("a", "2026-10-05", "20:00:00"),
      row("z", "2026-10-04", "20:00:00"),
    ];
    const sorted = sortEventsForAgenda(input);

    expect(sorted.map((e) => e.id)).toEqual(["z", "b", "a"]);
    expect(input.map((e) => e.id)).toEqual(["b", "a", "z"]);
  });
});
