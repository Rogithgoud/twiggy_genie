import { z } from "zod";
import { ALLERGENS, dishSchema, restaurantSchema, type Dish, type Restaurant } from "./types.js";

/**
 * The organisers' files, with their own field names. Strict: an unknown or
 * missing field stops the load, so that a safety field is never guessed.
 */

const hours = z.string().regex(/^\d\d:\d\d-\d\d:\d\d$/);

export const officialRestaurant = z.strictObject({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: hours,
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});
export const officialDish = z.strictObject({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.enum(ALLERGENS)),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
});

export function readRestaurant(row: z.infer<typeof officialRestaurant>): Restaurant {
  const { cuisine, open_hours, price_band: _notUsed, ...same } = row;
  const [opens_at, closes_at] = open_hours.split("-");
  return restaurantSchema.parse({ ...same, cuisines: [cuisine], area: null, opens_at, closes_at });
}

/** Dishes have no cuisine of their own there, so they get the restaurant's. */
export function readDish(row: z.infer<typeof officialDish>, cuisine: string): Dish {
  const { veg_type, jain_friendly, spice_level, ...same } = row;
  return dishSchema.parse({ ...same, kind: veg_type, jain: jain_friendly, spice: spice_level, cuisine, available: true });
}
