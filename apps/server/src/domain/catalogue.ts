import type { Queryable } from "../db.js";
import { AppError } from "../errors.js";
import type { CartRow } from "./cart-lock.js";
import type { Context } from "./context.js";
import { distanceKm, etaMinutes, isOpenAt, travelMinutes, userLocation } from "./delivery.js";
import { getProfile, type Profile } from "./profile.js";
import {
  checkDish, effectiveKind, isJain, normalizeAllergens, normalizeDiet, tighten,
  type Rules, type SafetyFields,
} from "./safety.js";

export type RestaurantRow = {
  id: string;
  name: string;
  cuisines: string[];
  city: string;
  area: string;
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
  "id, restaurant_id, name, cuisine, kind, jain, spice, allergens, price, prep_minutes, rating::float8 AS rating, available";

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
};

const DISHES_SHOWN = 5;

const describeDish = (dish: DishRow, eta: number) => ({
  id: dish.id,
  name: dish.name,
  cuisine: dish.cuisine,
  food_type: effectiveKind(dish),
  jain: isJain(dish),
  spice: dish.spice,
  allergens: dish.allergens, // null means "not declared"
  price: dish.price,
  rating: dish.rating,
  eta_minutes: eta,
});

function describeRestaurant(restaurant: RestaurantRow, profile: Profile, now: Date) {
  const location = userLocation(profile);
  return {
    id: restaurant.id,
    name: restaurant.name,
    cuisines: restaurant.cuisines,
    area: restaurant.area,
    rating: restaurant.rating,
    open_now: isOpenAt(restaurant, now),
    opens_at: restaurant.opens_at.slice(0, 5),
    closes_at: restaurant.closes_at.slice(0, 5),
    distance_km: Number(distanceKm(restaurant, location).toFixed(1)),
  };
}

/** Dishes in the user's city that match and are safe, grouped by restaurant. */
export async function searchDishes({ db, now }: Context, userId: string, input: SearchInput) {
  const { profile, rules } = await loadRules(db, userId, input);
  const [restaurants, dishes] = await Promise.all([
    db.query<RestaurantRow>(`SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE city = $1`, [profile.city]),
    db.query<DishRow>(
      `SELECT ${DISH_COLUMNS} FROM dishes WHERE available
         AND restaurant_id IN (SELECT id FROM restaurants WHERE city = $1)`,
      [profile.city],
    ),
  ]);

  const words = (input.text ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const cuisine = input.cuisine?.trim().toLowerCase();
  const at = now();
  let hidden = 0;

  const results = restaurants.rows.flatMap((row) => {
    const restaurant = describeRestaurant(row, profile, at);
    if (!restaurant.open_now && !input.include_closed) return [];
    if (row.rating < (input.min_rating ?? 0)) return [];
    const travel = travelMinutes(row, userLocation(profile));
    let hiddenHere = 0;

    const matching = dishes.rows.flatMap((dish) => {
      if (dish.restaurant_id !== row.id) return [];
      const searchable = `${dish.name} ${dish.cuisine} ${row.name}`.toLowerCase();
      const eta = etaMinutes([dish.prep_minutes], travel);
      const matches =
        words.every((word) => searchable.includes(word)) &&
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
      return [describeDish(dish, eta)];
    });
    hidden += hiddenHere;
    if (matching.length === 0) return [];

    if (input.sort === "price") matching.sort((a, b) => a.price - b.price);
    else if (input.sort === "eta") matching.sort((a, b) => a.eta_minutes - b.eta_minutes);
    else matching.sort((a, b) => b.rating - a.rating);
    return [{
      ...restaurant,
      matching_dishes: matching.length,
      hidden_by_safety: hiddenHere,
      dishes: matching.slice(0, DISHES_SHOWN),
    }];
  });

  results.sort((a, b) => {
    if (input.sort === "price") return a.dishes[0]!.price - b.dishes[0]!.price;
    if (input.sort === "eta") return a.dishes[0]!.eta_minutes - b.dishes[0]!.eta_minutes;
    return b.rating - a.rating;
  });
  return { city: profile.city, rules, hidden_by_safety: hidden, restaurants: results };
}

export async function getMenu({ db, now }: Context, userId: string, restaurantId: string, extra: ExtraRules = {}) {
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
    restaurant: describeRestaurant(restaurant, profile, now()),
    rules,
    hidden_by_safety: dishes.rows.length - safe.length,
    dishes: safe.map((dish) => ({
      ...describeDish(dish, etaMinutes([dish.prep_minutes], travel)),
      available: dish.available,
    })),
  };
}

