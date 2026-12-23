import type { Queryable } from "../db.js";
import type { Diet } from "./safety.js";

export type CartRow = {
  version: number;
  restaurant_id: string | null;
  extra_diet: Diet | null;
  extra_allergens: string[];
};

/**
 * Locks the user's cart row until the transaction ends. Cart changes, profile
 * changes, preview and place all take this lock first, so for one user they
 * run one after the other.
 */
export async function lockCart(tx: Queryable, userId: string): Promise<CartRow> {
  const { rows } = await tx.query<CartRow>(
    `SELECT version, restaurant_id, extra_diet, extra_allergens
     FROM carts WHERE user_id = $1 FOR UPDATE`,
    [userId],
  );
  if (!rows[0]) throw new Error("User has no cart");
  return rows[0];
}
