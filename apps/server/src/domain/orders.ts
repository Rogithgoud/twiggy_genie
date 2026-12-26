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
  next_change_at: Date | null;
  events: { status: OrderStatus; at: string }[];
};

const ORDER_QUERY = `
  SELECT id, restaurant_name, address, status, total, eta_minutes, placed_at, next_change_at,
    (SELECT jsonb_agg(jsonb_build_object('dish_id', dish_id, 'name', name, 'price', price, 'quantity', quantity)
       ORDER BY dish_id) FROM order_items WHERE order_id = orders.id) AS items,
    (SELECT jsonb_agg(jsonb_build_object('status', e.status, 'at', e.at) ORDER BY e.id)
       FROM order_events e WHERE order_id = orders.id) AS events
  FROM orders`;

const toView = ({ next_change_at: _internal, ...row }: OrderRow): OrderView => ({
  ...row,
  placed_at: row.placed_at.toISOString(),
  events: row.events.map((event) => ({ ...event, at: new Date(event.at).toISOString() })),
  can_cancel: CAN_CANCEL.includes(row.status),
});

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function readOrder(db: Queryable, userId: string, orderId: string): Promise<OrderRow> {
  if (!UUID.test(orderId)) throw notFound();
  const { rows } = await db.query<OrderRow>(`${ORDER_QUERY} WHERE id = $1 AND user_id = $2`, [orderId, userId]);
  if (!rows[0]) throw notFound();
  return rows[0];
}

/** The order as it is stored. Inside a transaction; everyone else uses getOrder. */
export const getOrderWith = async (tx: Queryable, userId: string, orderId: string) =>
  toView(await readOrder(tx, userId, orderId));

const isDue = (row: OrderRow, at: Date) => row.next_change_at !== null && row.next_change_at <= at;

export async function getOrder(context: Context, userId: string, orderId: string): Promise<OrderView> {
  const row = await readOrder(context.db, userId, orderId);
  if (!isDue(row, context.now())) return toView(row);
  await catchUp(context, userId);
  return toView(await readOrder(context.db, userId, orderId));
}

/** For "where is my order?", when nobody knows the id. */
export async function latestOrderId({ db }: Context, userId: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "SELECT id FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 1", [userId]);
  if (!rows[0]) throw new AppError(404, "NO_ORDERS", "There are no orders yet.");
  return rows[0].id;
}

export async function listOrders(context: Context, userId: string): Promise<OrderView[]> {
  const read = async () => (await context.db.query<OrderRow>(
    `${ORDER_QUERY} WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 50`, [userId])).rows;
  let rows = await read();
  if (rows.some((row) => isDue(row, context.now()))) {
    await catchUp(context, userId);
    rows = await read();
  }
  return rows.map(toView);
}

export async function cancelOrder({ db, now, orderSpeed }: Context, userId: string, orderId: string): Promise<OrderView> {
  if (!UUID.test(orderId)) throw notFound();
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<DueRow>(
      "SELECT id, status, next_change_at FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE", [orderId, userId]);
    if (!rows[0]) throw notFound();
    const at = now();
    const status = await moveForward(tx, rows[0], at, orderSpeed);
    if (!CAN_CANCEL.includes(status)) {
      throw new AppError(409, "TOO_LATE_TO_CANCEL", "The kitchen has started, so this order can no longer be cancelled.", {
        status,
      });
    }
    await setStatus(tx, orderId, "CANCELLED", at, null);
    return getOrderWith(tx, userId, orderId);
  });
}

async function setStatus(tx: Queryable, orderId: string, status: OrderStatus, at: Date, nextChangeAt: Date | null) {
  await tx.query("UPDATE orders SET status = $2, next_change_at = $3 WHERE id = $1", [orderId, status, nextChangeAt]);
  await tx.query("INSERT INTO order_events (order_id, status, at) VALUES ($1, $2, $3)", [orderId, status, at]);
}

type DueRow = { id: string; status: OrderStatus; next_change_at: Date | null };

/**
 * Takes one locked order through every step that is due, and returns its status.
 * Each step gets the time at which it was due, not the time it was noticed, so
 * the history is the same however late or often this runs.
 */
async function moveForward(tx: Queryable, row: DueRow, at: Date, orderSpeed: number): Promise<OrderStatus> {
  let { status, next_change_at: due } = row;
  while (due !== null && due <= at) {
    const next = NEXT[status];
    if (!next) throw new Error(`Order ${row.id} is finished but still scheduled`);
    const after: Date | null = next.seconds === null ? null : new Date(due.getTime() + (next.seconds * 1000) / orderSpeed);
    await setStatus(tx, row.id, next.status, due, after);
    status = next.status;
    due = after;
  }
  return status;
}

/**
 * Moves the user's due orders forward before they are read. On Vercel nothing
 * runs between requests, so this replaces the timer there. A second reader waits
 * for the lock and then finds that nothing is due any more.
 */
function catchUp({ db, now, orderSpeed }: Context, userId: string): Promise<void> {
  const at = now();
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<DueRow>(
      `SELECT id, status, next_change_at FROM orders
       WHERE user_id = $1 AND next_change_at <= $2 ORDER BY id FOR UPDATE`, [userId, at]);
    for (const row of rows) await moveForward(tx, row, at, orderSpeed);
  });
}

/**
 * Moves the due orders of all users forward and returns how many moved.
 * SKIP LOCKED lets several servers run this without handling an order twice.
 */
export function advanceOrders({ db, now, orderSpeed }: Context): Promise<number> {
  const at = now();
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<DueRow>(
      `SELECT id, status, next_change_at FROM orders WHERE next_change_at <= $1
       ORDER BY next_change_at LIMIT 50 FOR UPDATE SKIP LOCKED`,
      [at],
    );
    for (const row of rows) await moveForward(tx, row, at, orderSpeed);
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
