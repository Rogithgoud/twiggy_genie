import type { Queryable } from "../db.js";
import type { Rules } from "./safety.js";

/**
 * Who a portion in the cart belongs to. The host's cart is the only truth about
 * what will be ordered; these rows only say which part of it a friend asked for.
 * So the cart page, Genie and MCP tools can change the cart without knowing
 * about groups, and fitShares puts the rows right afterwards.
 */

/** A placed order keeps its shares, so that everyone can still see who gets what. */
const IN_CART = "o.host_id = $1 AND o.status <> 'ordered'";

/**
 * Makes the friends' portions fit the cart again: never more than it holds. When
 * the cart has fewer, the host's own portions go first, then those of the
 * friend who joined last. Call it with the cart locked.
 */
export async function fitShares(tx: Queryable, hostId: string): Promise<void> {
  const { rows } = await tx.query<{ guest_id: string; dish_id: string; quantity: number; in_cart: number }>(
    `SELECT i.guest_id, i.dish_id, i.quantity, coalesce(c.quantity, 0) AS in_cart
     FROM group_items i JOIN group_guests g ON g.id = i.guest_id JOIN group_orders o ON o.id = g.group_id
     LEFT JOIN cart_items c ON c.user_id = $1 AND c.dish_id = i.dish_id
     WHERE ${IN_CART} ORDER BY g.seat`,
    [hostId],
  );
  const left = new Map(rows.map((row) => [row.dish_id, row.in_cart]));
  for (const { guest_id, dish_id, quantity } of rows) {
    const keeps = Math.min(quantity, left.get(dish_id)!);
    left.set(dish_id, left.get(dish_id)! - keeps);
    if (keeps !== quantity) await writeShare(tx, guest_id, dish_id, keeps);
  }
  // When the host moves on to another restaurant, the group goes along.
  await tx.query(
    `UPDATE group_orders o SET restaurant_id = c.restaurant_id FROM carts c
     WHERE c.user_id = $1 AND o.host_id = $1 AND o.status = 'open'
       AND c.restaurant_id IS NOT NULL AND c.restaurant_id <> o.restaurant_id`,
    [hostId],
  );
}

export async function writeShare(tx: Queryable, guestId: string, dishId: string, quantity: number): Promise<void> {
  if (quantity === 0) {
    await tx.query("DELETE FROM group_items WHERE guest_id = $1 AND dish_id = $2", [guestId, dishId]);
    return;
  }
  await tx.query(
    `INSERT INTO group_items (guest_id, dish_id, quantity) VALUES ($1, $2, $3)
     ON CONFLICT (guest_id, dish_id) DO UPDATE SET quantity = excluded.quantity`,
    [guestId, dishId, quantity],
  );
}

/** The food rules of the friends who asked for each dish. */
export async function friendRules(db: Queryable, hostId: string): Promise<Map<string, Rules[]>> {
  const { rows } = await db.query<Rules & { dish_id: string }>(
    `SELECT i.dish_id, g.diet, g.allergens
     FROM group_items i JOIN group_guests g ON g.id = i.guest_id JOIN group_orders o ON o.id = g.group_id
     WHERE ${IN_CART}`,
    [hostId],
  );
  const rules = new Map<string, Rules[]>();
  for (const { dish_id, ...one } of rows) rules.set(dish_id, [...(rules.get(dish_id) ?? []), one]);
  return rules;
}
