import { cityCentre } from "./cities.js";
import type { Clock } from "./context.js";

type Point = { lat: number; lng: number };

const ROAD_FACTOR = 1.3; // roads are longer than a straight line
const SPEED_KMH = 20;
const PICKUP_MINUTES = 3;
const INDIA_OFFSET_MINUTES = 330; // UTC+5:30, no daylight saving

/** Straight-line distance (haversine). */
export function distanceKm(a: Point, b: Point): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const h =
    Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export function travelMinutes(restaurant: Point, user: Point): number {
  return ((distanceKm(restaurant, user) * ROAD_FACTOR) / SPEED_KMH) * 60 + PICKUP_MINUTES;
}

/** Dishes are cooked at the same time, so the slowest one counts. */
export function etaMinutes(prepMinutes: number[], travel: number): number {
  return Math.ceil(Math.max(0, ...prepMinutes) + travel);
}

export function userLocation(profile: { city: string; lat: number | null; lng: number | null }): Point {
  if (profile.lat === null || profile.lng === null) return cityCentre(profile.city);
  return { lat: profile.lat, lng: profile.lng };
}

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

type Hours = { is_open: boolean; opens_at: string; closes_at: string };

/** Every open or closed decision comes from here. */
export const isOpen = ({ now, openingHours }: Clock, restaurant: Hours): boolean =>
  openingHours === "enforced" ? isOpenAt(restaurant, now()) : restaurant.is_open;

/** Open by the flag and by the hours. */
export function isOpenAt(
  restaurant: Hours,
  now: Date,
): boolean {
  if (!restaurant.is_open) return false;
  const minute = (Math.floor(now.getTime() / 60_000) + INDIA_OFFSET_MINUTES) % 1440;
  const opens = toMinutes(restaurant.opens_at);
  const closes = toMinutes(restaurant.closes_at);
  if (opens === closes) return true; // open all day
  if (opens < closes) return minute >= opens && minute < closes;
  return minute >= opens || minute < closes; // open past midnight
}
