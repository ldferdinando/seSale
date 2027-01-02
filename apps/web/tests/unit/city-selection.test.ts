import { describe, expect, it } from "vitest";

import type { City } from "@/features/auth/types";
import {
  citiesPhrase,
  citiesSummary,
  cityQueryParams,
  citySlug,
  selectionFromUrl,
  selectionToUrlValue,
} from "@/lib/city-selection";

function city(id: string, name: string): City {
  return { id, name, province: "x", emoji: "🏙️", is_active: true, sort_order: 0, latitude: null, longitude: null };
}

const ROCA = city("r", "General Roca");
const CIPO = city("c", "Cipolletti");
const NQN = city("n", "Neuquén");
const ORO = city("o", "General Fernández Oro");
const ALL = [ROCA, CIPO, NQN, ORO];

describe("city-selection", () => {
  it("arma slugs sin tildes ni espacios", () => {
    expect(ALL.map((c) => citySlug(c.name))).toEqual([
      "general-roca",
      "cipolletti",
      "neuquen",
      "general-fernandez-oro",
    ]);
  });

  it("va y vuelve entre la selección y la URL", () => {
    const value = selectionToUrlValue(["n", "r"], ALL);

    expect(value).toBe("general-roca,neuquen");
    expect(selectionFromUrl(`?ciudades=${value}`, ALL)).toEqual(["r", "n"]);
    expect(selectionFromUrl(`?ciudades=${selectionToUrlValue("all", ALL)}`, ALL)).toBe("all");
    expect(selectionFromUrl("", ALL)).toBeNull();
    expect(selectionFromUrl("?ciudades=", ALL)).toBeNull();
  });

  it("manda city_id con una ciudad (backends viejos) y city_ids con varias", () => {
    expect(cityQueryParams(undefined)).toEqual({});
    expect(cityQueryParams(["r"])).toEqual({ city_id: "r" });
    expect(cityQueryParams(["r", "c"])).toEqual({ city_ids: "r,c" });
  });

  it.each([
    [[ROCA], false, "Gral. Roca"],
    [[ROCA, CIPO, NQN], false, "Roca + 2"],
    [[CIPO, NQN], false, "Cipolletti + 1"],
    [ALL, true, "Todas las ciudades"],
  ])("resume el botón (%#)", (selected, isAll, expected) => {
    expect(citiesSummary(selected, isAll)).toBe(expected);
  });

  it.each([
    [[ROCA], false, "General Roca"],
    [[ROCA, CIPO], false, "General Roca y Cipolletti"],
    [[ROCA, CIPO, NQN], false, "General Roca, Cipolletti y Neuquén"],
    [ALL, false, "4 ciudades"],
    [ALL, true, "todas las ciudades"],
    [[], false, "tu ciudad"],
  ])("nombra las ciudades en una frase (%#)", (selected, isAll, expected) => {
    expect(citiesPhrase(selected, isAll)).toBe(expected);
  });
});
