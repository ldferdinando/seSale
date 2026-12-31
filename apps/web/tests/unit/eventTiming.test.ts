import { describe, expect, it } from "vitest";

import { isNightTime, isOnTonight, multiDayLabel, ongoingLabel } from "@/features/events/lib/eventTiming";

const art = (iso: string) => new Date(`${iso}:00-03:00`);
const interval = (start: string, end: string) => ({ starts_at: `${start}:00-03:00`, ends_at: `${end}:00-03:00` });

// Sábado 2/1/2027 22:00 → domingo 3:00.
const night = { ...interval("2027-01-02T22:00", "2027-01-03T03:00"), time_end: "06:00:00" };

describe("ongoingLabel", () => {
  it.each([
    ["2027-01-02T21:59", null],
    ["2027-01-02T23:00", "En curso · hasta 03:00"],
    ["2027-01-03T01:00", "En curso · hasta 03:00"],
    ["2027-01-03T03:00", null],
    ["2027-01-03T03:30", null],
  ])("a las %s", (now, expected) => {
    expect(ongoingLabel(night, art(now))).toBe(expected);
  });

  it("sin hora de fin cargada no dice 'hasta'", () => {
    const event = { ...interval("2027-01-02T23:00", "2027-01-03T00:00"), time_end: null };

    expect(ongoingLabel(event, art("2027-01-02T23:30"))).toBe("En curso");
  });

  it("en un festival que termina dentro de varios días no dice 'hasta'", () => {
    const festival = { ...interval("2027-01-01T18:00", "2027-01-03T23:00"), time_end: "02:00:00" };

    expect(ongoingLabel(festival, art("2027-01-02T12:00"))).toBe("En curso");
    expect(ongoingLabel(festival, art("2027-01-03T12:00"))).toBe("En curso · hasta 23:00");
  });
});

describe("filtro Ahora", () => {
  it.each([
    ["2027-01-02T19:59", false],
    ["2027-01-02T20:00", true],
    ["2027-01-03T06:59", true],
    ["2027-01-03T07:00", false],
  ])("isNightTime a las %s", (now, expected) => {
    expect(isNightTime(art(now))).toBe(expected);
  });

  it("incluye lo que está en curso y lo que empieza antes de las 07:00", () => {
    const afterParty = interval("2027-01-03T00:30", "2027-01-03T05:00");
    const sundayNight = interval("2027-01-03T22:00", "2027-01-04T00:00");

    for (const now of [art("2027-01-02T23:00"), art("2027-01-03T01:00")]) {
      expect(isOnTonight(night, now)).toBe(true);
      expect(isOnTonight(afterParty, now)).toBe(true);
      expect(isOnTonight(sundayNight, now)).toBe(false);
    }
    expect(isOnTonight(night, art("2027-01-03T03:30"))).toBe(false);
  });
});

describe("multiDayLabel", () => {
  const festival = { date: "2027-01-01", last_day: "2027-01-03" };

  it("cuenta el día que se está mirando", () => {
    expect(multiDayLabel(festival, "2027-01-02")).toBe("Día 2 de 3");
    expect(multiDayLabel(festival, "2026-12-31")).toBe("3 días");
  });

  it("no etiqueta un evento de un solo día (incluido el que cruza la medianoche)", () => {
    expect(multiDayLabel({ date: "2027-01-02", last_day: "2027-01-02" }, "2027-01-02")).toBeNull();
  });
});
