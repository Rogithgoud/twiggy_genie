import type { Queryable } from "../db.js";
import { AppError } from "../errors.js";
import { lockCart } from "./cart-lock.js";
import { cityCentre, normalizeCity } from "./cities.js";
import type { Context } from "./context.js";
import { distanceKm } from "./delivery.js";
import { normalizeAllergens, normalizeDiet, type Diet } from "./safety.js";

export type Profile = {
  diet: Diet;
  allergens: string[];
  city: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  budget: number | null;
};

export type ProfileInput = {
  diet: string;
  allergens: string[];
  city: string;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  budget?: number | null;
};

const MAX_KM_FROM_CENTRE = 50;

export async function getProfile(db: Queryable, userId: string): Promise<Profile> {
  const { rows } = await db.query<Profile>(
    "SELECT diet, allergens, city, address, lat, lng, budget FROM profiles WHERE user_id = $1",
    [userId],
  );
  if (!rows[0]) throw new Error("User has no profile");
  return rows[0];
}

/** Cleans up user input. Every path that writes a profile goes through here. */
export function cleanProfile(input: ProfileInput): Profile {
  const city = normalizeCity(input.city);
  const lat = input.lat ?? null;
  const lng = input.lng ?? null;
  if ((lat === null) !== (lng === null)) {
    throw new AppError(400, "INVALID_LOCATION", "Give both lat and lng, or neither.");
  }
  if (lat !== null && lng !== null && distanceKm({ lat, lng }, cityCentre(city)) > MAX_KM_FROM_CENTRE) {
    throw new AppError(400, "INVALID_LOCATION", `That location is not in ${city}.`);
  }
  return {
    diet: normalizeDiet(input.diet),
    allergens: normalizeAllergens(input.allergens),
    city,
    address: input.address?.trim() || null,
    lat,
    lng,
    budget: input.budget ?? null,
  };
}

export async function saveProfile(db: Queryable, userId: string, profile: Profile): Promise<void> {
  await db.query(
    `INSERT INTO profiles (user_id, diet, allergens, city, address, lat, lng, budget)
     VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8)
     ON CONFLICT (user_id) DO UPDATE SET diet = excluded.diet, allergens = excluded.allergens,
       city = excluded.city, address = excluded.address, lat = excluded.lat, lng = excluded.lng,
       budget = excluded.budget`,
    [
      userId, profile.diet, JSON.stringify(profile.allergens), profile.city,
      profile.address, profile.lat, profile.lng, profile.budget,
    ],
  );
}

export async function updateProfile(
  { db }: Context,
  userId: string,
  changes: Partial<ProfileInput>,
): Promise<Profile> {
  return db.transaction(async (tx) => {
    await lockCart(tx, userId); // so that no order is being placed meanwhile
    const current = await getProfile(tx, userId);
    const moved = changes.city !== undefined && normalizeCity(changes.city) !== current.city;
    // An address in the old city makes no sense in the new one.
    const base = moved ? { ...current, address: null, lat: null, lng: null } : current;
    const profile = cleanProfile({ ...base, ...changes });

    await saveProfile(tx, userId, profile);
    await tx.query(
      "UPDATE confirmations SET status = 'profile_changed' WHERE user_id = $1 AND status = 'active'",
      [userId],
    );
    return profile;
  });
}
