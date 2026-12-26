import type { Queryable } from "../db.js";
import { AppError } from "../errors.js";
import { lockCart, type CartRow } from "./cart-lock.js";
import {
  cleanExtraRules, DISH_COLUMNS, orderRules, RESTAURANT_COLUMNS,
  type DishRow, type ExtraRules, type RestaurantRow,
} from "./catalogue.js";
import type { Clock, Context } from "./context.js";
import { etaMinutes, isOpen, travelMinutes, userLocation } from "./delivery.js";
import { getProfile, type Profile } from "./profile.js";
import { allergenWarnings, checkDish, tighten, type Rules } from "./safety.js";
import { fitShares, friendRules } from "./shares.js";

export const MAX_QUANTITY = 20;

export type CartProblem = { code: string; message: string; dish_id?: string };

export type CartView = {
  version: number;
  restaurant: { id: string; name: string; area: string | null; open_now: boolean } | null;
  items: { dish_id: string; name: string; quantity: number; price: number; line_total: number }[];
  /** Item prices only. There are no delivery fees or taxes in this project. */
  total: number;
  eta_minutes: number | null;
  rules: Rules;
  warnings: string[];
  /** Anything here must be fixed before the order can be placed. */
  problems: CartProblem[];
};

/** Works out the cart from current prices, opening hours and safety rules. */
export async function readCart(
  db: Queryable, clock: Clock, userId: string, cart: CartRow, profile: Profile,
): Promise<CartView> {
  const rules = orderRules(profile, cart);
  const { rows } = await db.query<DishRow & { quantity: number }>(
    `SELECT d.*, i.quantity FROM cart_items i
     JOIN (SELECT ${DISH_COLUMNS} FROM dishes) d ON d.id = i.dish_id
     WHERE i.user_id = $1 ORDER BY d.id`,
    [userId],
  );
  const restaurant = cart.restaurant_id
    ? (await db.query<RestaurantRow>(
        `SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE id = $1`, [cart.restaurant_id],
      )).rows[0]
    : undefined;

  const friends = await friendRules(db, userId);
  const problems: CartProblem[] = [];
  if (restaurant && restaurant.city !== profile.city) {
    problems.push({ code: "OTHER_CITY", message: `${restaurant.name} does not deliver to ${profile.city}.` });
  }
  if (restaurant && !isOpen(clock, restaurant)) {
    problems.push({ code: "RESTAURANT_CLOSED", message: `${restaurant.name} is closed right now.` });
  }
  for (const dish of rows) {
    const unsafe = checkDish(dish, rules);
    if (unsafe) problems.push({ ...unsafe, dish_id: dish.id });
    else if (friends.get(dish.id)?.some((friend) => checkDish(dish, friend))) {
      problems.push({
        code: "FRIEND_RULES", message: `${dish.name} does not fit the food rules of the friend who added it.`, dish_id: dish.id,
      });
    }
    if (!dish.available) {
      problems.push({ code: "DISH_UNAVAILABLE", message: `${dish.name} is not available.`, dish_id: dish.id });
    }
  }

  return {
    version: cart.version,
    restaurant: restaurant
      ? { id: restaurant.id, name: restaurant.name, area: restaurant.area, open_now: isOpen(clock, restaurant) }
      : null,
    items: rows.map((dish) => ({
      dish_id: dish.id,
      name: dish.name,
      quantity: dish.quantity,
      price: dish.price,
      line_total: dish.price * dish.quantity,
    })),
    total: rows.reduce((sum, dish) => sum + dish.price * dish.quantity, 0),
    eta_minutes: restaurant && rows.length > 0
      ? etaMinutes(rows.map((d) => d.prep_minutes), travelMinutes(restaurant, userLocation(profile)))
      : null,
    rules,
    warnings: allergenWarnings(rules),
    problems,
  };
}

/** Runs a change with the cart locked, then returns the new cart. */
export async function changeCart(
  context: Context,
  userId: string,
  change: (tx: Queryable, cart: CartRow, profile: Profile) => Promise<void>,
): Promise<CartView> {
  return context.db.transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    const profile = await getProfile(tx, userId);
    await change(tx, cart, profile);
    const { rows } = await tx.query<CartRow>(
      `UPDATE carts SET version = version + 1,
         restaurant_id = CASE WHEN EXISTS (SELECT 1 FROM cart_items WHERE user_id = $1) THEN restaurant_id END
       WHERE user_id = $1 RETURNING version, restaurant_id, extra_diet, extra_allergens`,
      [userId],
    );
    await fitShares(tx, userId);
    return readCart(tx, context, userId, rows[0]!, profile);
  });
}

/** Finds a dish that can be ordered now, or refuses. "check" decides whether it is safe. */
export async function findDish(
  tx: Queryable, clock: Clock, city: string, dishId: string, check: (dish: DishRow) => void,
): Promise<{ dish: DishRow; restaurant: RestaurantRow }> {
  const dish = (await tx.query<DishRow>(`SELECT ${DISH_COLUMNS} FROM dishes WHERE id = $1`, [dishId])).rows[0];
  const restaurant = dish && (await tx.query<RestaurantRow>(
    `SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE id = $1 AND city = $2`, [dish.restaurant_id, city],
  )).rows[0];
  if (!dish || !restaurant) throw new AppError(404, "DISH_NOT_FOUND", "There is no such dish in your city.");
  check(dish);
  if (!isOpen(clock, restaurant)) throw new AppError(409, "RESTAURANT_CLOSED", `${restaurant.name} is closed right now.`);
  if (!dish.available) throw new AppError(409, "DISH_UNAVAILABLE", `${dish.name} is not available.`);
  return { dish, restaurant };
}

export async function quantityInCart(tx: Queryable, userId: string, dishId: string): Promise<number> {
  const { rows } = await tx.query<{ quantity: number }>(
    "SELECT quantity FROM cart_items WHERE user_id = $1 AND dish_id = $2", [userId, dishId]);
  return rows[0]?.quantity ?? 0;
}

/** Writes the whole quantity of one dish. 0 removes it. */
export async function writeQuantity(tx: Queryable, userId: string, dishId: string, quantity: number): Promise<void> {
  if (quantity === 0) {
    await tx.query("DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2", [userId, dishId]);
    return;
  }
  if (quantity > MAX_QUANTITY) throw new AppError(422, "TOO_MANY", `You can order at most ${MAX_QUANTITY} of one dish.`);
  await tx.query(
    `INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = excluded.quantity`,
    [userId, dishId, quantity],
  );
}

export async function getCart(context: Context, userId: string): Promise<CartView> {
  const { db } = context;
  const [profile, cart] = await Promise.all([
    getProfile(db, userId),
    db.query<CartRow>(
      "SELECT version, restaurant_id, extra_diet, extra_allergens FROM carts WHERE user_id = $1", [userId],
    ),
  ]);
  return readCart(db, context, userId, cart.rows[0]!, profile);
}

export type ItemInput = {
  dish_id: string;
  quantity: number;
  /** "add" raises the quantity, "set" replaces it. Setting 0 removes the dish. */
  mode: "add" | "set";
  /** Empty the cart first when it holds food from another restaurant. */
  replace_cart?: boolean;
};

export function changeItem(context: Context, userId: string, input: ItemInput): Promise<CartView> {
  if (input.mode === "add" && input.quantity < 1) {
    throw new AppError(422, "INVALID_QUANTITY", "Add at least 1. To remove a dish, set its quantity to 0.");
  }
  return changeCart(context, userId, (tx, cart, profile) => applyItem(tx, context, userId, cart, profile, input));
}

/** The change itself, for code that already holds the cart lock. */
export async function applyItem(
  tx: Queryable, clock: Clock, userId: string, cart: CartRow, profile: Profile, input: ItemInput,
): Promise<void> {
  if (input.mode === "set" && input.quantity === 0) return writeQuantity(tx, userId, input.dish_id, 0);

  const { dish, restaurant } = await findDish(tx, clock, profile.city, input.dish_id, (found) => {
    const problem = checkDish(found, orderRules(profile, cart));
    if (problem) throw new AppError(422, "DISH_NOT_SAFE", problem.message, { reason: problem.code });
  });
  if (cart.restaurant_id && cart.restaurant_id !== restaurant.id) {
    if (!input.replace_cart) {
      throw new AppError(409, "OTHER_RESTAURANT",
        "Your cart has food from another restaurant. Send replace_cart to empty it first.");
    }
    await tx.query("DELETE FROM cart_items WHERE user_id = $1", [userId]);
  }
  const existing = input.mode === "add" ? await quantityInCart(tx, userId, dish.id) : 0;
  await writeQuantity(tx, userId, dish.id, existing + input.quantity);
  await tx.query("UPDATE carts SET restaurant_id = $2 WHERE user_id = $1", [userId, restaurant.id]);
}

/** Empties the cart. Extra rules stay until an order is placed. */
export function clearCart(context: Context, userId: string): Promise<CartView> {
  return changeCart(context, userId, async (tx) => {
    await tx.query("DELETE FROM cart_items WHERE user_id = $1", [userId]);
  });
}

/** Adds rules for this order only. They can tighten what applies, never loosen it. */
export function addOrderRules(context: Context, userId: string, input: ExtraRules): Promise<CartView> {
  return changeCart(context, userId, async (tx, cart, profile) => {
    const rules = tighten(orderRules(profile, cart), cleanExtraRules(input));
    await tx.query("UPDATE carts SET extra_diet = $2, extra_allergens = $3::jsonb WHERE user_id = $1", [
      userId,
      rules.diet === profile.diet ? cart.extra_diet : rules.diet,
      JSON.stringify(rules.allergens.filter((a) => !profile.allergens.includes(a) || cart.extra_allergens.includes(a))),
    ]);
  });
}
