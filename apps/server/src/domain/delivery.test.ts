import { expect, test } from "vitest";
import { normalizeCity } from "./cities.js";
import { distanceKm, etaMinutes, isOpen, isOpenAt, travelMinutes } from "./delivery.js";

const india = (time: string) => new Date(`2026-01-10T${time}:00+05:30`);

test("distance and travel time", () => {
  const a = { lat: 18.5, lng: 73.8 };
  const b = { lat: 18.5 + 10 / 111.195, lng: 73.8 }; // 10 km further north
  expect(distanceKm(a, b)).toBeCloseTo(10, 2);
  // 10 km x 1.3 at 20 km/h is 39 minutes, plus 3 for the pickup
  expect(travelMinutes(a, b)).toBeCloseTo(42, 1);
  expect(travelMinutes(a, a)).toBe(3);
});

test("the slowest dish decides the cart's ETA, rounded up", () => {
  expect(etaMinutes([10, 40, 25], 12.2)).toBe(53);
});

test.each([
  ["10:00", "22:00", "09:59", false],
  ["10:00", "22:00", "10:00", true],
  ["10:00", "22:00", "21:59", true],
  ["10:00", "22:00", "22:00", false],
  ["18:00", "02:00", "23:30", true], // past midnight
  ["18:00", "02:00", "00:30", true],
  ["18:00", "02:00", "02:00", false],
  ["18:00", "02:00", "12:00", false],
  ["00:00", "00:00", "03:00", true], // open all day
])("open %s to %s, at %s India time: %s", (opens_at, closes_at, time, open) => {
  expect(isOpenAt({ is_open: true, opens_at, closes_at }, india(time))).toBe(open);
  expect(isOpenAt({ is_open: false, opens_at, closes_at }, india(time))).toBe(false);
});

test("with hours only shown, the is_open flag decides alone", () => {
  const at = (is_open: boolean, openingHours: "shown" | "enforced") =>
    isOpen({ now: () => india("03:00"), openingHours }, { is_open, opens_at: "10:00", closes_at: "23:00" });
  expect([at(true, "shown"), at(false, "shown"), at(true, "enforced")]).toEqual([true, false, false]);
});

test("city aliases", () => {
  expect(["Bangalore", " new  DELHI ", "pune"].map(normalizeCity)).toEqual(["Bengaluru", "Delhi", "Pune"]);
  expect(() => normalizeCity("Paris")).toThrow("do not deliver");
});
