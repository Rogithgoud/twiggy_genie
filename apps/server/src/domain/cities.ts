import { AppError } from "../errors.js";

type City = { lat: number; lng: number; aliases: string[] };

/** City centres, used when a user has not given an exact location. */
export const CITIES: Record<string, City> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, aliases: ["bangalore", "blr"] },
  Mumbai: { lat: 19.076, lng: 72.8777, aliases: ["bombay"] },
  Delhi: { lat: 28.6139, lng: 77.209, aliases: ["new delhi"] },
  Hyderabad: { lat: 17.4065, lng: 78.4772, aliases: ["hyd", "secunderabad"] },
  Chennai: { lat: 13.0827, lng: 80.2707, aliases: ["madras"] },
  Pune: { lat: 18.5204, lng: 73.8567, aliases: ["poona"] },
};

export function normalizeCity(input: string): string {
  const wanted = input.trim().toLowerCase().replace(/\s+/g, " ");
  const found = Object.entries(CITIES).find(
    ([name, city]) => name.toLowerCase() === wanted || city.aliases.includes(wanted),
  );
  if (found) return found[0];
  throw new AppError(400, "UNKNOWN_CITY", "We do not deliver in that city.", {
    valid_cities: Object.keys(CITIES),
  });
}

export function cityCentre(name: string): { lat: number; lng: number } {
  const city = CITIES[name];
  if (!city) throw new Error(`No centre for city ${name}`);
  return { lat: city.lat, lng: city.lng };
}
