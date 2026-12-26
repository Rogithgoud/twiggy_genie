import type { Queryable } from "../db.js";
import { AppError } from "../errors.js";
import type { CartRow } from "./cart-lock.js";
import type { Clock, Context } from "./context.js";
import { distanceKm, etaMinutes, isOpen, travelMinutes, userLocation } from "./delivery.js";
import { getProfile, type Profile } from "./profile.js";
import { availableKinds, explainNoMatch, type Candidate } from "./no-match.js";
import { matchedWords, scoreMatch, searchWords } from "./search-words.js";
import {
  checkDish, effectiveAllergens, effectiveKind, isJain, normalizeAllergens, normalizeDiet, tighten,
  type Rules, type SafetyFields,
} from "./safety.js";

export type RestaurantRow = {
  id: string;
  name: string;
  cuisines: string[];
  city: string;
  area: string | null;
  lat: number;
  lng: number;
  rating: number;
  is_open: boolean;
  opens_at: string;
  closes_at: string;
};

export type DishRow = SafetyFields & {
  id: string;
  restaurant_id: string;
  cuisine: string;
  spice: number;
  price: number;
  prep_minutes: number;
  rating: number;
  available: boolean;
};

// The description is left out on purpose. Restaurants write it, so it is
// untrusted text that must not reach a decision or the AI assistant.
export const RESTAURANT_COLUMNS =
  "id, name, cuisines, city, area, lat, lng, rating::float8 AS rating, is_open, opens_at::text, closes_at::text";
export const DISH_COLUMNS =
  "id, restaurant_id, name, original_name, cuisine, kind, jain, spice, allergens, price, prep_minutes, rating::float8 AS rating, available";

export type ExtraRules = { extra_diet?: string; extra_allergens?: string[] };

export function cleanExtraRules(input: ExtraRules): Partial<Rules> {
  return {
    ...(input.extra_diet ? { diet: normalizeDiet(input.extra_diet) } : {}),
    allergens: normalizeAllergens(input.extra_allergens ?? []),
  };
}

/** The profile's rules, tightened by the ones added to this order. */
export function orderRules(profile: Profile, cart: Pick<CartRow, "extra_diet" | "extra_allergens">): Rules {
  return tighten(profile, {
    ...(cart.extra_diet ? { diet: cart.extra_diet } : {}),
    allergens: cart.extra_allergens,
  });
}

async function loadRules(db: Queryable, userId: string, extra: ExtraRules) {
  const [profile, cart] = await Promise.all([
    getProfile(db, userId),
    db.query<CartRow>("SELECT extra_diet, extra_allergens FROM carts WHERE user_id = $1", [userId]),
  ]);
  return { profile, rules: tighten(orderRules(profile, cart.rows[0]!), cleanExtraRules(extra)) };
}

export type SearchInput = ExtraRules & {
  text?: string;
  cuisine?: string;
  food_type?: "jain" | "veg" | "egg" | "nonveg";
  max_price?: number;
  min_rating?: number;
  min_spice?: number;
  max_spice?: number;
  max_eta?: number;
  include_closed?: boolean;
  sort?: "rating" | "price" | "eta";
  /** The most restaurants to return. The totals still count all of them. */
  limit?: number;
};

const DISHES_SHOWN = 5;

export const describeDish = (dish: DishRow, eta: number) => ({
  id: dish.id,
  name: dish.name,
  cuisine: dish.cuisine,
  food_type: effectiveKind(dish),
  jain: isJain(dish),
  spice: dish.spice,
  allergens: effectiveAllergens(dish), // null means "not declared"
  price: dish.price,
  rating: dish.rating,
  eta_minutes: eta,
});

function describeRestaurant(restaurant: RestaurantRow, profile: Profile, clock: Clock) {
  const location = userLocation(profile);
  return {
    id: restaurant.id,
    name: restaurant.name,
    cuisines: restaurant.cuisines,
    area: restaurant.area,
    rating: restaurant.rating,
    open_now: isOpen(clock, restaurant),
    opens_at: restaurant.opens_at.slice(0, 5),
    closes_at: restaurant.closes_at.slice(0, 5),
    distance_km: Number(distanceKm(restaurant, location).toFixed(1)),
  };
}

/**
 * Dishes in the user's city that match and are safe, grouped by restaurant.
 * Every filter must fit. For the text, one word is enough, and dishes that
 * match more words come first.
 */
export async function searchDishes(context: Context, userId: string, input: SearchInput) {
  const { db } = context;
  const { profile, rules } = await loadRules(db, userId, input);
  const [restaurants, dishes] = await Promise.all([
    db.query<RestaurantRow>(`SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE city = $1`, [profile.city]),
    db.query<DishRow>(
      `SELECT ${DISH_COLUMNS} FROM dishes WHERE available
         AND restaurant_id IN (SELECT id FROM restaurants WHERE city = $1)`,
      [profile.city],
    ),
  ]);

  const words = searchWords(input.text ?? "");
  const unmatched = new Set(words);
  const cuisine = input.cuisine?.trim().toLowerCase();
  let hidden = 0;
  const candidates: Candidate[] = restaurants.rows.flatMap((restaurant) => {
    const travel = travelMinutes(restaurant, userLocation(profile));
    return dishes.rows.filter((dish) => dish.restaurant_id === restaurant.id).map((dish) => (
      { dish, restaurant, open: isOpen(context, restaurant), eta: etaMinutes([dish.prep_minutes], travel) }));
  });
  type Shown = ReturnType<typeof describeDish>;
  const bySort = (a: Shown, b: Shown) =>
    input.sort === "price" ? a.price - b.price
    : input.sort === "eta" ? a.eta_minutes - b.eta_minutes
    : b.rating - a.rating;

  const results = restaurants.rows.flatMap((row) => {
    const restaurant = describeRestaurant(row, profile, context);
    if (!restaurant.open_now && !input.include_closed) return [];
    if (row.rating < (input.min_rating ?? 0)) return [];
    const travel = travelMinutes(row, userLocation(profile));
    let hiddenHere = 0;

    const matching = dishes.rows.flatMap((dish) => {
      if (dish.restaurant_id !== row.id) return [];
      const target = { ...dish, food_type: effectiveKind(dish), jain: isJain(dish), restaurant_name: row.name };
      const found = matchedWords(words, target);
      for (const word of found) unmatched.delete(word);
      const eta = etaMinutes([dish.prep_minutes], travel);
      const matches =
        (words.length === 0 || found.length > 0) &&
        (!cuisine || dish.cuisine.toLowerCase() === cuisine) &&
        (!input.food_type ||
          (input.food_type === "jain" ? isJain(dish) : effectiveKind(dish) === input.food_type)) &&
        dish.price <= (input.max_price ?? Infinity) &&
        dish.spice >= (input.min_spice ?? 0) &&
        dish.spice <= (input.max_spice ?? Infinity) &&
        eta <= (input.max_eta ?? Infinity);
      if (!matches) return [];
      if (checkDish(dish, rules)) {
        hiddenHere++;
        return [];
      }
      return [{ words: found.length, score: scoreMatch(words, target), dish: describeDish(dish, eta) }];
    });
    hidden += hiddenHere;
    if (matching.length === 0) return [];

    // The best text match first; the chosen order decides between equals.
    matching.sort((a, b) => b.words - a.words || bySort(a.dish, b.dish) || b.score - a.score);
    const best = matching[0]!;
    return [{
      best,
      restaurant: {
        ...restaurant,
        matching_dishes: matching.length,
        hidden_by_safety: hiddenHere,
        dishes: matching.slice(0, DISHES_SHOWN).map((match) => match.dish),
      },
    }];
  });

  const no_match = explainNoMatch(input, words, candidates, rules, profile.city);
  results.sort((a, b) =>
    b.best.words - a.best.words ||
    (input.sort === "price" || input.sort === "eta"
      ? bySort(a.best.dish, b.best.dish)
      : b.restaurant.rating - a.restaurant.rating));
  return {
    city: profile.city,
    rules,
    total_restaurants: results.length,
    hidden_by_safety: hidden,
    /** Words from the text that none of the dishes looked at match. */
    unmatched_words: [...unmatched],
    /** Set when no dish fits the whole request. Then the restaurants only match a part of it, or are none. */
    no_match,
    /** With no_match: the kinds of food that may be suggested instead. */
    available_kinds: no_match ? availableKinds(candidates, rules) : null,
    restaurants: results.slice(0, input.limit).map((result) => result.restaurant),
  };
}

export async function getMenu(context: Context, userId: string, restaurantId: string, extra: ExtraRules = {}) {
  const { db } = context;
  const { profile, rules } = await loadRules(db, userId, extra);
  const { rows } = await db.query<RestaurantRow>(
    `SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE id = $1 AND city = $2`,
    [restaurantId, profile.city],
  );
  const restaurant = rows[0];
  if (!restaurant) {
    throw new AppError(404, "RESTAURANT_NOT_FOUND", "There is no such restaurant in your city.");
  }
  const dishes = await db.query<DishRow>(
    `SELECT ${DISH_COLUMNS} FROM dishes WHERE restaurant_id = $1 ORDER BY id`,
    [restaurantId],
  );
  const travel = travelMinutes(restaurant, userLocation(profile));
  const safe = dishes.rows.filter((dish) => checkDish(dish, rules) === null);
  return {
    restaurant: describeRestaurant(restaurant, profile, context),
    rules,
    hidden_by_safety: dishes.rows.length - safe.length,
    dishes: safe.map((dish) => ({
      ...describeDish(dish, etaMinutes([dish.prep_minutes], travel)),
      available: dish.available,
    })),
  };
}

