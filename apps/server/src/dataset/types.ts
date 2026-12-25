import { z } from "zod";
import { MAX_SPICE } from "../domain/spice.js";

export const ALLERGENS = [
  "peanut", "tree_nut", "dairy", "gluten", "egg",
  "soy", "fish", "shellfish", "sesame", "mustard",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
// Ids are shown to AI assistants too, so they cannot hold a sentence.
const id = z.string().regex(/^[\w.:-]{1,64}$/);
const rating = z.number().min(0).max(5);

export const restaurantSchema = z.object({
  id,
  name: z.string().min(1),
  cuisines: z.array(z.string().min(1)).min(1),
  city: z.string().min(1),
  /** null when the dataset does not say. */
  area: z.string().min(1).nullable(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating,
  is_open: z.boolean(),
  opens_at: time,
  closes_at: time,
  description: z.string(),
});

export const dishSchema = z.object({
  id,
  restaurant_id: id,
  name: z.string().min(1),
  cuisine: z.string().min(1),
  // Safety fields. None has a default, so a file without them is rejected.
  kind: z.enum(["veg", "egg", "nonveg"]),
  jain: z.boolean(),
  /** null means "not declared", which is not the same as an empty list. */
  allergens: z.array(z.enum(ALLERGENS)).nullable(),
  spice: z.number().int().min(0).max(MAX_SPICE),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating,
  available: z.boolean(),
});

export type Restaurant = z.infer<typeof restaurantSchema>;
export type Dish = z.infer<typeof dishSchema>;
export type Catalogue = { restaurants: Restaurant[]; dishes: Dish[] };
