import { z } from "zod";
import { DIETS } from "../domain/safety.js";

/** What the tools return. Strict, so a field nobody planned for can never slip out. */

const rupees = z.number().int();
const allergenList = z.array(z.string());

const rules = z.strictObject({
  diet: z.enum(DIETS).describe("The diet that applies: jain is strictest, then veg, eggetarian, nonveg (eats everything)"),
  allergens: allergenList.describe("Allergens that dishes must not contain"),
}).describe("The food rules used: the user's profile plus any extra rules for this order");

const dish = z.strictObject({
  id: z.string().describe("Pass this as dish_id to add_to_cart"),
  name: z.string(),
  cuisine: z.string(),
  food_type: z.enum(["veg", "egg", "nonveg"]),
  jain: z.boolean(),
  spice: z.number().int().describe("0 = not spicy, 1 = mild, 2 = medium, 3 = spicy, 5 = very hot"),
  allergens: allergenList.nullable().describe("Declared allergens. null means the restaurant did not declare them"),
  price: rupees.describe("Price of one, in rupees"),
  rating: z.number().describe("0 to 5"),
  eta_minutes: z.number().int().describe("Estimated minutes until delivery"),
});

const restaurant = z.strictObject({
  id: z.string().describe("Pass this as restaurant_id to get_menu"),
  name: z.string(),
  cuisines: z.array(z.string()),
  area: z.string().nullable().describe("Part of the city; null when not known"),
  rating: z.number().describe("0 to 5"),
  open_now: z.boolean().describe("Dishes can only be ordered while this is true"),
  opens_at: z.string().describe("Local time in India, HH:MM"),
  closes_at: z.string().describe("Local time in India, HH:MM"),
  distance_km: z.number(),
});

const hiddenBySafety = z.number().int().describe(
  "How many dishes were left out because they do not fit the user's diet or allergies, or did not declare allergens");

export const searchOutput = z.strictObject({
  city: z.string(),
  rules,
  total_restaurants: z.number().int().describe("All restaurants that match, also those not listed here"),
  hidden_by_safety: hiddenBySafety,
  unmatched_words: z.array(z.string()).describe(
    "Words from text that matched nothing. If your main word is here, tell the user it was not found"),
  no_match: z.strictObject({
    code: z.enum(["NOT_SOLD_HERE", "CLOSED", "DIET_OR_ALLERGY", "TOO_EXPENSIVE", "TOO_SLOW", "OTHER_FILTERS"]),
    message: z.string(),
  }).nullable().describe(
    "Not null: no dish fits the whole request, and this is the true reason. Tell the user this reason and no other. Any " +
    "restaurants listed match only a part of the request: offer them as an alternative, and add one only after the user agrees"),
  available_kinds: z.array(z.string()).nullable().describe(
    "Set together with no_match: the kinds of food in this city that are open and fit the user's diet and allergies. " +
    "Suggest no other kind of food"),
  restaurants: z.array(restaurant.extend({
    matching_dishes: z.number().int().describe("All matching dishes here; at most 5 are listed. Use get_menu for the rest"),
    hidden_by_safety: hiddenBySafety,
    dishes: z.array(dish),
  })),
});

export const menuOutput = z.strictObject({
  restaurant,
  rules,
  hidden_by_safety: hiddenBySafety,
  dishes: z.array(dish.extend({ available: z.boolean().describe("false means sold out right now") })),
});

export const cartOutput = z.strictObject({
  restaurant: z.strictObject({
    id: z.string(), name: z.string(), area: z.string().nullable(), open_now: z.boolean(),
  }).nullable().describe("null when the cart is empty"),
  items: z.array(z.strictObject({
    dish_id: z.string(),
    name: z.string(),
    quantity: z.number().int(),
    price: rupees.describe("Price of one, in rupees"),
    line_total: rupees,
  })),
  total: rupees.describe("Total in rupees. There are no delivery fees or taxes"),
  eta_minutes: z.number().int().nullable().describe("Estimated minutes until delivery; null when the cart is empty"),
  rules,
  warnings: z.array(z.string()).describe("Tell these to the user"),
  problems: z.array(z.strictObject({
    code: z.string(),
    message: z.string(),
    dish_id: z.string().optional(),
  })).describe("Must be fixed before the order can be placed"),
});

export const previewOutput = z.strictObject({
  confirmation_id: z.string().describe("Pass this to place_order, but only after the user said yes to this preview"),
  expires_at: z.string().describe("After this time (UTC) a new preview is needed"),
  cart: cartOutput,
  address: z.string().describe("Where the order will be delivered"),
  reasons: z.array(z.strictObject({
    code: z.enum(["LARGE_ORDER", "OVER_BUDGET", "OVER_MAX_TOTAL"]),
    message: z.string(),
  })).describe("Not empty: the order is large or over budget, so the user has to confirm twice. Tell the user why"),
});

const orderStatus = z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]);

export const orderOutput = z.strictObject({
  id: z.string().describe("The order_id for track_order and cancel_order"),
  restaurant_name: z.string(),
  address: z.string(),
  status: orderStatus,
  total: rupees.describe("Total in rupees"),
  eta_minutes: z.number().int().describe("The delivery estimate made when the order was placed, in minutes"),
  placed_at: z.string().describe("UTC"),
  can_cancel: z.boolean().describe("true until the kitchen starts preparing the order"),
  items: z.array(z.strictObject({
    dish_id: z.string(), name: z.string(), price: rupees, quantity: z.number().int(),
  })),
  events: z.array(z.strictObject({ status: orderStatus, at: z.string().describe("UTC") }))
    .describe("Every status so far, oldest first"),
});

export const placeOutput = z.strictObject({
  order_placed: z.boolean().describe("true only when the order really exists now"),
  message: z.string(),
  order: orderOutput.optional().describe("Present when order_placed is true"),
  preview: previewOutput.optional().describe(
    "Present when the user has to confirm a second time. It has a new confirmation_id; the old one no longer works"),
});
