import type { Context } from "./context.js";
import { isOpen } from "./delivery.js";
import { getProfile } from "./profile.js";
import { checkDish, tighten, type Rules } from "./safety.js";
import { DISH_COLUMNS, RESTAURANT_COLUMNS, type DishRow, type RestaurantRow } from "./catalogue.js";

export type Usual = {
  restaurant_id: string;
  restaurant_name: string;
  open_now: boolean;
  /** How many past orders this is based on. */
  orders: number;
  dishes: { dish_id: string; name: string; price: number; times_ordered: number }[];
};

/**
 * The restaurant the user ordered from most, with the dishes they took there.
 * Only dishes that are safe and available today, so an old order cannot bring
 * back something a newer allergy forbids. This is a suggestion, never an order.
 */
export async function getUsual(context: Context, userId: string, extra: Partial<Rules> = {}): Promise<Usual | null> {
  const { db } = context;
  const profile = await getProfile(db, userId);
  const { rows: restaurants } = await db.query<RestaurantRow & { orders: number }>(
    `SELECT r.*, o.orders FROM (SELECT ${RESTAURANT_COLUMNS} FROM restaurants) r
     JOIN (SELECT restaurant_id, count(*)::int AS orders, max(placed_at) AS latest FROM orders
           WHERE user_id = $1 AND status <> 'CANCELLED' GROUP BY restaurant_id) o ON o.restaurant_id = r.id
     WHERE r.city = $2 ORDER BY o.orders DESC, o.latest DESC LIMIT 1`,
    [userId, profile.city],
  );
  const restaurant = restaurants[0];
  if (!restaurant) return null;

  const { rows } = await db.query<DishRow & { times_ordered: number }>(
    `SELECT d.*, i.times_ordered FROM (SELECT ${DISH_COLUMNS} FROM dishes) d
     JOIN (SELECT dish_id, count(*)::int AS times_ordered FROM order_items
           JOIN orders ON orders.id = order_id
           WHERE user_id = $1 AND restaurant_id = $2 AND status <> 'CANCELLED' GROUP BY dish_id) i ON i.dish_id = d.id
     WHERE d.available ORDER BY i.times_ordered DESC, d.id`,
    [userId, restaurant.id],
  );
  const rules = tighten(profile, extra);
  const dishes = rows.filter((dish) => checkDish(dish, rules) === null).slice(0, 3);
  if (dishes.length === 0) return null;
  return {
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    open_now: isOpen(context, restaurant),
    orders: restaurant.orders,
    dishes: dishes.map(({ id, name, price, times_ordered }) => ({ dish_id: id, name, price, times_ordered })),
  };
}
