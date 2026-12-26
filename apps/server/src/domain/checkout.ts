import { randomBytes } from "node:crypto";
import type { Queryable } from "../db.js";
import { AppError } from "../errors.js";
import { lockCart, type CartRow } from "./cart-lock.js";
import { readCart, type CartView } from "./cart.js";
import type { Clock, Context } from "./context.js";
import { FIRST_STAGE_SECONDS, getOrderWith, type OrderView } from "./orders.js";
import { getProfile, type Profile } from "./profile.js";
import { fitShares } from "./shares.js";

export const CONFIRMATION_MINUTES = 10;
export const LARGE_ORDER_RUPEES = 2000;

export type Reason = {
  code: "LARGE_ORDER" | "OVER_BUDGET" | "OVER_MAX_TOTAL";
  message: string;
};

export type Preview = {
  confirmation_id: string;
  expires_at: string;
  cart: CartView;
  address: string;
  /** Not empty: the user will be asked a second time before the order is placed. */
  reasons: Reason[];
};

export type PlaceResult =
  | { status: "placed"; order: OrderView }
  | { status: "needs_second_confirmation"; message: string; preview: Preview };

type Line = { dish_id: string; quantity: number; price: number };

type ConfirmationRow = {
  status: "active" | "replaced" | "profile_changed" | "used";
  cart_version: number;
  lines: Line[];
  total: number;
  address: string;
  max_total: number | null;
  is_second: boolean;
  expires_at: Date;
};

const refuse = (code: string, message: string, details?: Record<string, unknown>) =>
  new AppError(409, code, message, details);

const PREVIEW_AGAIN = "Please look at the order again and confirm it.";

function findReasons(total: number, budget: number | null, maxTotal: number | null): Reason[] {
  const reasons: Reason[] = [];
  if (total > LARGE_ORDER_RUPEES) {
    reasons.push({ code: "LARGE_ORDER", message: `The total ₹${total} is above ₹${LARGE_ORDER_RUPEES}.` });
  }
  if (budget !== null && total > budget) {
    reasons.push({ code: "OVER_BUDGET", message: `The total ₹${total} is above the ₹${budget} budget in your Profile.` });
  }
  if (maxTotal !== null && total > maxTotal) {
    reasons.push({ code: "OVER_MAX_TOTAL", message: `The total ₹${total} is above your limit of ₹${maxTotal}.` });
  }
  return reasons;
}

const toLines = (cart: CartView): Line[] =>
  cart.items.map(({ dish_id, quantity, price }) => ({ dish_id, quantity, price }));

const sameLines = (a: Line[], b: Line[]) =>
  a.length === b.length &&
  a.every((line, i) =>
    line.dish_id === b[i]?.dish_id && line.quantity === b[i]?.quantity && line.price === b[i]?.price);

/** Reads the cart and refuses if it cannot be ordered as it is. */
async function readOrderableCart(
  tx: Queryable, clock: Clock, userId: string, row: CartRow, profile: Profile,
): Promise<{ cart: CartView; address: string }> {
  const cart = await readCart(tx, clock, userId, row, profile);
  if (cart.items.length === 0) throw refuse("CART_EMPTY", "Your cart is empty.");
  if (cart.problems.length > 0) {
    throw refuse("CART_HAS_PROBLEMS", "Some things in your cart need fixing first.", { problems: cart.problems });
  }
  if (!profile.address) throw refuse("ADDRESS_NEEDED", "Add a delivery address to your profile first.");
  return { cart, address: profile.address };
}

async function createConfirmation(
  tx: Queryable, now: Date, userId: string, cart: CartView, address: string,
  budget: number | null, maxTotal: number | null, isSecond: boolean,
): Promise<Preview> {
  const id = randomBytes(24).toString("base64url");
  const expiresAt = new Date(now.getTime() + CONFIRMATION_MINUTES * 60_000);
  await tx.query("UPDATE confirmations SET status = 'replaced' WHERE user_id = $1 AND status = 'active'", [userId]);
  await tx.query(
    `INSERT INTO confirmations
       (id, user_id, status, cart_version, lines, total, address, max_total, is_second, expires_at)
     VALUES ($1, $2, 'active', $3, $4::jsonb, $5, $6, $7, $8, $9)`,
    [id, userId, cart.version, JSON.stringify(toLines(cart)), cart.total, address, maxTotal, isSecond, expiresAt],
  );
  return {
    confirmation_id: id,
    expires_at: expiresAt.toISOString(),
    cart,
    address,
    reasons: findReasons(cart.total, budget, maxTotal),
  };
}

/** Shows what would be ordered and returns the id that place needs. */
export function previewOrder(
  context: Context, userId: string, input: { max_total?: number },
): Promise<Preview> {
  const { db, now } = context;
  return db.transaction(async (tx) => {
    const row = await lockCart(tx, userId);
    const profile = await getProfile(tx, userId);
    const { cart, address } = await readOrderableCart(tx, context, userId, row, profile);
    return createConfirmation(tx, now(), userId, cart, address, profile.budget, input.max_total ?? null, false);
  });
}

/**
 * Places the order the user confirmed, or refuses. Everything happens in one
 * transaction with the cart row locked, so two calls with the same id run one
 * after the other and the second one finds the id already used.
 */
export function placeOrder(
  context: Context, userId: string, input: { confirmation_id: string },
): Promise<PlaceResult> {
  const { db, now, orderSpeed } = context;
  return db.transaction(async (tx) => {
    const row = await lockCart(tx, userId);
    const at = now();

    // An id of another user is reported exactly like one that does not exist.
    const { rows } = await tx.query<ConfirmationRow>(
      `SELECT status, cart_version, lines, total, address, max_total, is_second, expires_at
       FROM confirmations WHERE id = $1 AND user_id = $2`,
      [input.confirmation_id, userId],
    );
    const confirmation = rows[0];
    if (!confirmation) throw new AppError(404, "CONFIRMATION_UNKNOWN", `That confirmation does not exist. ${PREVIEW_AGAIN}`);
    if (confirmation.status === "used") {
      const order = await tx.query<{ id: string }>(
        "SELECT id FROM orders WHERE confirmation_id = $1 AND user_id = $2", [input.confirmation_id, userId]);
      throw refuse("CONFIRMATION_USED", "This order was already placed.", { order_id: order.rows[0]?.id });
    }
    if (confirmation.status === "profile_changed") {
      throw refuse("PROFILE_CHANGED", `Your profile changed. ${PREVIEW_AGAIN}`);
    }
    if (confirmation.status === "replaced") {
      throw refuse("CONFIRMATION_REPLACED", "There is a newer confirmation for this order. Use that one.");
    }
    if (confirmation.expires_at <= at) {
      throw refuse("CONFIRMATION_EXPIRED", `The confirmation has expired. ${PREVIEW_AGAIN}`);
    }
    if (confirmation.cart_version !== row.version) {
      throw refuse("CART_CHANGED", `Your cart changed. ${PREVIEW_AGAIN}`);
    }

    const profile = await getProfile(tx, userId);
    const { cart, address } = await readOrderableCart(tx, context, userId, row, profile);
    if (address !== confirmation.address) throw refuse("ADDRESS_CHANGED", `Your address changed. ${PREVIEW_AGAIN}`);
    if (cart.total !== confirmation.total || !sameLines(toLines(cart), confirmation.lines)) {
      throw refuse("PRICE_CHANGED", `A price changed. ${PREVIEW_AGAIN}`);
    }

    const reasons = findReasons(cart.total, profile.budget, confirmation.max_total);
    if (reasons.length > 0 && !confirmation.is_second) {
      const preview = await createConfirmation(
        tx, at, userId, cart, address, profile.budget, confirmation.max_total, true);
      return {
        status: "needs_second_confirmation",
        message: `Nothing is ordered yet. ${reasons.map((r) => r.message).join(" ")} Confirm again to place the order.`,
        preview,
      };
    }

    const order = await tx.query<{ id: string }>(
      `INSERT INTO orders (user_id, confirmation_id, restaurant_id, restaurant_name, address, total,
                           eta_minutes, status, placed_at, next_change_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'PLACED', $8, $9) RETURNING id`,
      [
        userId, input.confirmation_id, cart.restaurant!.id, cart.restaurant!.name, address, cart.total,
        cart.eta_minutes, at, new Date(at.getTime() + (FIRST_STAGE_SECONDS * 1000) / orderSpeed),
      ],
    );
    const orderId = order.rows[0]!.id;
    await tx.query(
      `INSERT INTO order_items (order_id, dish_id, name, price, quantity)
       SELECT $1, dish_id, name, price, quantity
       FROM jsonb_to_recordset($2::jsonb) AS x (dish_id text, name text, price integer, quantity integer)`,
      [orderId, JSON.stringify(cart.items)],
    );
    await tx.query("INSERT INTO order_events (order_id, status, at) VALUES ($1, 'PLACED', $2)", [orderId, at]);
    await tx.query("UPDATE confirmations SET status = 'used' WHERE id = $1 AND user_id = $2", [
      input.confirmation_id, userId]);
    await tx.query("DELETE FROM cart_items WHERE user_id = $1", [userId]);
    await tx.query(
      `UPDATE carts SET version = version + 1, restaurant_id = NULL, extra_diet = NULL, extra_allergens = '[]'
       WHERE user_id = $1`,
      [userId],
    );
    // The group is over: friends can follow this order, but change nothing any more.
    await tx.query(
      "UPDATE group_orders SET status = 'ordered', order_id = $2 WHERE host_id = $1 AND status = 'open' AND expires_at > $3",
      [userId, orderId, at],
    );
    await fitShares(tx, userId); // the cart is empty now, so nothing of an older group may stay
    return { status: "placed", order: await getOrderWith(tx, userId, orderId) };
  });
}
