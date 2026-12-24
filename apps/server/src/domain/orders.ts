import type { Queryable } from "../db.js";
import { AppError } from "../errors.js";
import type { Context } from "./context.js";

export type OrderStatus =
  | "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";

export type OrderView = {
  id: string;
  restaurant_name: string;
  address: string;
  status: OrderStatus;
  total: number;
  /** The estimate a real delivery would have. The simulator is much faster. */
  eta_minutes: number;
  placed_at: string;
  can_cancel: boolean;
  items: { dish_id: string; name: string; price: number; quantity: number }[];
  events: { status: OrderStatus; at: string }[];
};

/** What comes after each status, and how long that next status lasts (seconds). */
export const FIRST_STAGE_SECONDS = 20;
const NEXT: Partial<Record<OrderStatus, { status: OrderStatus; seconds: number | null }>> = {
  PLACED: { status: "ACCEPTED", seconds: 20 },
  ACCEPTED: { status: "PREPARING", seconds: 50 },
  PREPARING: { status: "OUT_FOR_DELIVERY", seconds: 60 },
  OUT_FOR_DELIVERY: { status: "DELIVERED", seconds: null },
};

const CAN_CANCEL: OrderStatus[] = ["PLACED", "ACCEPTED"];

const notFound = () => new AppError(404, "ORDER_NOT_FOUND", "There is no such order.");

type OrderRow = Omit<OrderView, "can_cancel" | "placed_at" | "events"> & {
  placed_at: Date;
  events: { status: OrderStatus; at: string }[];
};

const ORDER_QUERY = `
  SELECT id, restaurant_name, address, status, total, eta_minutes, placed_at,
    (SELECT jsonb_agg(jsonb_build_object('dish_id', dish_id, 'name', name, 'price', price, 'quantity', quantity)
       ORDER BY dish_id) FROM order_items WHERE order_id = orders.id) AS items,
    (SELECT jsonb_agg(jsonb_build_object('status', e.status, 'at', e.at) ORDER BY e.id)
       FROM order_events e WHERE order_id = orders.id) AS events
  FROM orders`;

const toView = (row: OrderRow): OrderView => ({
  ...row,
  placed_at: row.placed_at.toISOString(),
  events: row.events.map((event) => ({ ...event, at: new Date(event.at).toISOString() })),
  can_cancel: CAN_CANCEL.includes(row.status),
});

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function getOrderWith(db: Queryable, userId: string, orderId: string): Promise<OrderView> {
  if (!UUID.test(orderId)) throw notFound();
  const { rows } = await db.query<OrderRow>(`${ORDER_QUERY} WHERE id = $1 AND user_id = $2`, [orderId, userId]);
  if (!rows[0]) throw notFound();
  return toView(rows[0]);
}

export const getOrder = ({ db }: Context, userId: string, orderId: string) => getOrderWith(db, userId, orderId);

/** For "where is my order?", when nobody knows the id. */
export async function latestOrderId({ db }: Context, userId: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "SELECT id FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 1", [userId]);
  if (!rows[0]) throw new AppError(404, "NO_ORDERS", "There are no orders yet.");
  return rows[0].id;
}

export async function listOrders({ db }: Context, userId: string): Promise<OrderView[]> {
  const { rows } = await db.query<OrderRow>(
    `${ORDER_QUERY} WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 50`, [userId]);
  return rows.map(toView);
}

export async function cancelOrder({ db, now }: Context, userId: string, orderId: string): Promise<OrderView> {
  if (!UUID.test(orderId)) throw notFound();
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<{ status: OrderStatus }>(
      "SELECT status FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE", [orderId, userId]);
    if (!rows[0]) throw notFound();
    if (!CAN_CANCEL.includes(rows[0].status)) {
      throw new AppError(409, "TOO_LATE_TO_CANCEL", "The kitchen has started, so this order can no longer be cancelled.", {
        status: rows[0].status,
      });
    }
    await setStatus(tx, orderId, "CANCELLED", now(), null);
    return getOrderWith(tx, userId, orderId);
  });
}

async function setStatus(tx: Queryable, orderId: string, status: OrderStatus, at: Date, nextChangeAt: Date | null) {
  await tx.query("UPDATE orders SET status = $2, next_change_at = $3 WHERE id = $1", [orderId, status, nextChangeAt]);
  await tx.query("INSERT INTO order_events (order_id, status, at) VALUES ($1, $2, $3)", [orderId, status, at]);
}

/**
 * Moves every order that is due one step forward and returns how many moved.
 * SKIP LOCKED lets several servers run this without handling an order twice.
 */
export function advanceOrders({ db, now, orderSpeed }: Context): Promise<number> {
  const at = now();
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<{ id: string; status: OrderStatus }>(
      `SELECT id, status FROM orders WHERE next_change_at <= $1
       ORDER BY next_change_at LIMIT 50 FOR UPDATE SKIP LOCKED`,
      [at],
    );
    for (const { id, status } of rows) {
      const next = NEXT[status];
      if (!next) throw new Error(`Order ${id} is finished but still scheduled`);
      const nextChangeAt = next.seconds === null ? null : new Date(at.getTime() + (next.seconds * 1000) / orderSpeed);
      await setStatus(tx, id, next.status, at, nextChangeAt);
    }
    return rows.length;
  });
}

/** Checks for due orders every two seconds. Returns a function that stops it. */
export function startSimulator(context: Context): () => void {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await advanceOrders(context);
    } catch (error) {
      console.error(`Order simulator: ${error instanceof Error ? error.message : error}`);
    } finally {
      busy = false;
    }
  }, 2000);
  return () => clearInterval(timer);
}
