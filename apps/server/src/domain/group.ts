import { randomBytes } from "node:crypto";
import { cleanName } from "../dataset/clean.js";
import type { Queryable } from "../db.js";
import { AppError } from "../errors.js";
import { hashToken } from "./auth.js";
import { lockCart, type CartRow } from "./cart-lock.js";
import { applyItem, changeCart, findDish, quantityInCart, writeQuantity } from "./cart.js";
import {
  describeDish, DISH_COLUMNS, orderRules, RESTAURANT_COLUMNS, type DishRow, type RestaurantRow,
} from "./catalogue.js";
import type { Context } from "./context.js";
import { isOpen } from "./delivery.js";
import { getOrder, type OrderStatus } from "./orders.js";
import { getProfile, type Profile } from "./profile.js";
import { allergenWarnings, checkDish, normalizeAllergens, normalizeDiet, type Rules } from "./safety.js";
import { writeShare } from "./shares.js";

/**
 * Ordering with friends. Everything goes into the host's cart, so all rules for
 * carts and orders keep working. Friends can only change their own portions;
 * looking at the order, confirming and paying stay with the host.
 */

export const GROUP_HOURS = 3;
export const MAX_GUESTS = 10;
export const MAX_PORTIONS_PER_GUEST = 10;
export const MAX_PORTIONS = 50;
export const MAX_NAME = 30;
/** How long friends can follow the order, counted from the start of the group. */
const FOLLOW_HOURS = 24;

type GroupRow = {
  id: string; host_id: string; secret: string; restaurant_id: string; status: "open" | "closed" | "ordered";
  order_id: string | null; created_at: Date; expires_at: Date;
};
type GuestRow = Rules & { id: string; name: string };

/** One answer for unknown, closed and expired links, so that a link gives nothing away. */
const ended = () => new AppError(404, "GROUP_ENDED", "This link does not work any more. Ask your friend for a new one.");
const noGroup = () => new AppError(404, "NO_GROUP", "You have no open group. Start a new one from your cart.");

const isLive = (group: GroupRow, at: Date) =>
  (group.status === "open" && group.expires_at > at) ||
  (group.status === "ordered" && group.created_at.getTime() + FOLLOW_HOURS * 3_600_000 > at.getTime());

// ---------------------------------------------------------------- the host

async function openGroup(db: Queryable, hostId: string, at: Date): Promise<GroupRow | undefined> {
  const { rows } = await db.query<GroupRow>(
    "SELECT * FROM group_orders WHERE host_id = $1 AND status = 'open' AND expires_at > $2", [hostId, at]);
  return rows[0];
}

/** Starts a group, or keeps the one that is open. Without a restaurant in the cart, one has to be named. */
export async function startGroup(context: Context, hostId: string, restaurantId?: string): Promise<HostView> {
  const at = context.now();
  await context.db.transaction(async (tx) => {
    const cart = await lockCart(tx, hostId);
    const open = await openGroup(tx, hostId, at);
    const wanted = cart.restaurant_id ?? restaurantId ?? open?.restaurant_id;
    if (!wanted) throw new AppError(409, "RESTAURANT_NEEDED", "Choose a restaurant first. A group orders from one restaurant.");
    if (restaurantId && restaurantId !== wanted) {
      throw new AppError(409, "OTHER_RESTAURANT", "Your cart has food from another restaurant. Empty it first, or start the group from your cart.");
    }
    const { city } = await getProfile(tx, hostId);
    const { rows } = await tx.query<RestaurantRow>(
      `SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE id = $1 AND city = $2`, [wanted, city]);
    if (!rows[0]) throw new AppError(404, "RESTAURANT_NOT_FOUND", "There is no such restaurant in your city.");
    if (!isOpen(context, rows[0])) throw new AppError(409, "RESTAURANT_CLOSED", `${rows[0].name} is closed right now.`);

    if (open) {
      await tx.query("UPDATE group_orders SET restaurant_id = $2 WHERE id = $1", [open.id, wanted]);
      return;
    }
    // What friends of an earlier group left in the cart is the host's own from now on.
    await tx.query(
      `DELETE FROM group_items WHERE guest_id IN (SELECT g.id FROM group_guests g JOIN group_orders o ON o.id = g.group_id
         WHERE o.host_id = $1 AND o.status <> 'ordered')`, [hostId]);
    await tx.query("UPDATE group_orders SET status = 'closed' WHERE host_id = $1 AND status = 'open'", [hostId]);
    await tx.query(
      `INSERT INTO group_orders (host_id, secret, restaurant_id, status, created_at, expires_at)
       VALUES ($1, $2, $3, 'open', $4, $5)`,
      [hostId, randomBytes(24).toString("base64url"), wanted, at, new Date(at.getTime() + GROUP_HOURS * 3_600_000)],
    );
  });
  return (await getHostGroup(context, hostId))!;
}

/** Friends can change nothing any more. Their dishes stay in the host's cart. */
export async function closeGroup({ db }: Context, hostId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockCart(tx, hostId);
    await tx.query("UPDATE group_orders SET status = 'closed' WHERE host_id = $1 AND status = 'open'", [hostId]);
  });
}

export type HostView = {
  secret: string;
  expires_at: string;
  restaurant: { id: string; name: string };
  people: (Omit<Person, "guest_id"> & { guest_id: string | null })[];
  total: number;
};

export async function getHostGroup(context: Context, hostId: string): Promise<HostView | null> {
  const { db, now } = context;
  const group = await openGroup(db, hostId, now());
  if (!group) return null;
  const people = await readPeople(db, group);
  return {
    secret: group.secret,
    expires_at: group.expires_at.toISOString(),
    restaurant: await restaurantOf(db, group),
    people,
    total: totalOf(people),
  };
}

/** Sets how many of a dish the host wants personally. Friends' portions do not change. */
export async function setOwnPortions(context: Context, hostId: string, dishId: string, quantity: number): Promise<void> {
  await changeCart(context, hostId, async (tx, cart, profile) => {
    const group = await openGroup(tx, hostId, context.now());
    if (!group) throw noGroup();
    const { rows } = await tx.query<{ portions: number }>(
      `SELECT coalesce(sum(i.quantity), 0)::int AS portions FROM group_items i JOIN group_guests g ON g.id = i.guest_id
       WHERE g.group_id = $1 AND i.dish_id = $2`, [group.id, dishId]);
    const friends = rows[0]!.portions;
    // Fewer is always possible, also when the restaurant has closed meanwhile.
    if (friends + quantity <= (await quantityInCart(tx, hostId, dishId))) {
      return writeQuantity(tx, hostId, dishId, friends + quantity);
    }
    await applyItem(tx, context, hostId, cart, profile, { dish_id: dishId, quantity: friends + quantity, mode: "set" });
  });
}

/** The host takes a friend's dish out of the order. */
export async function removeFriendDish(context: Context, hostId: string, guestId: string, dishId: string): Promise<void> {
  await changeCart(context, hostId, async (tx) => {
    const group = await openGroup(tx, hostId, context.now());
    if (!group) throw noGroup();
    const { rows } = await tx.query<{ quantity: number }>(
      `SELECT i.quantity FROM group_items i JOIN group_guests g ON g.id = i.guest_id
       WHERE g.group_id = $1 AND g.id::text = $2 AND i.dish_id = $3`, [group.id, guestId, dishId]);
    if (rows[0]) await movePortions(tx, hostId, guestId, dishId, rows[0].quantity, 0);
  });
}

// ---------------------------------------------------------------- friends

/** What anyone with the link may know before joining. */
export async function lookAtLink({ db, now }: Context, secret: string) {
  const group = await findGroup(db, secret, now());
  if (group.status !== "open") throw ended();
  return { restaurant: await restaurantOf(db, group), expires_at: group.expires_at.toISOString() };
}

async function findGroup(db: Queryable, secret: string, at: Date): Promise<GroupRow> {
  const { rows } = await db.query<GroupRow>("SELECT * FROM group_orders WHERE secret = $1", [secret]);
  if (!rows[0] || !isLive(rows[0], at)) throw ended();
  return rows[0];
}

export type GuestInput = { name: string; diet: string; allergens: string[] };

/** Returns the friend's token. Only its hash is stored. */
export async function joinGroup({ db, now }: Context, secret: string, input: GuestInput): Promise<string> {
  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const token = randomBytes(32).toString("base64url");
  const { host_id } = await findGroup(db, secret, now());
  await db.transaction(async (tx) => {
    await lockCart(tx, host_id);
    const group = await findGroup(tx, secret, now()); // it may have ended while waiting for the lock
    if (group.status !== "open") throw ended();
    const { rows } = await tx.query<{ name: string }>("SELECT name FROM group_guests WHERE group_id = $1", [group.id]);
    if (rows.length >= MAX_GUESTS) throw new AppError(409, "GROUP_FULL", `This group is full. ${MAX_GUESTS} friends can join.`);
    await tx.query(
      `INSERT INTO group_guests (group_id, name, diet, allergens, token_hash, joined_at, seat)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
      [group.id, freeName(input.name, rows.map((row) => row.name)), diet, JSON.stringify(allergens), hashToken(token), now(), rows.length + 1],
    );
  });
  return token;
}

/** Names are untrusted text: one short plain line, and never two the same. */
function freeName(input: string, taken: string[]): string {
  const cleaned = cleanName(input, "Friend").slice(0, MAX_NAME).trim();
  const base = /^(host|you)$/i.test(cleaned) ? "Friend" : cleaned;
  const isTaken = (name: string) => taken.some((other) => other.toLowerCase() === name.toLowerCase());
  let name = base;
  for (let n = 2; isTaken(name); n++) name = `${base} ${n}`;
  return name;
}

type Seat = { group: GroupRow; guest: GuestRow };

/** Whoever asks needs the link and the token that belongs to it. */
async function findSeat(db: Queryable, at: Date, secret: string, token: string | null): Promise<Seat> {
  const group = await findGroup(db, secret, at);
  const { rows } = await db.query<GuestRow>(
    "SELECT id, name, diet, allergens FROM group_guests WHERE group_id = $1 AND token_hash = $2",
    [group.id, hashToken(token ?? "")],
  );
  if (rows[0]) return { group, guest: rows[0] };
  if (group.status !== "open") throw ended();
  throw new AppError(401, "NOT_JOINED", "Please join the group first.");
}

/** Runs a friend's change on the host's cart, with the cart locked. */
async function changeAsGuest(
  context: Context, secret: string, token: string | null,
  change: (tx: Queryable, seat: Seat, cart: CartRow, profile: Profile) => Promise<void>,
): Promise<void> {
  const { group } = await findSeat(context.db, context.now(), secret, token);
  await changeCart(context, group.host_id, async (tx, cart, profile) => {
    const seat = await findSeat(tx, context.now(), secret, token); // again, now that nothing can change
    if (seat.group.status !== "open") throw new AppError(409, "GROUP_ORDERED", "The order is already placed.");
    await change(tx, seat, cart, profile);
  });
}

async function movePortions(
  tx: Queryable, hostId: string, guestId: string, dishId: string, from: number, to: number,
): Promise<void> {
  await writeQuantity(tx, hostId, dishId, (await quantityInCart(tx, hostId, dishId)) - from + to);
  await writeShare(tx, guestId, dishId, to);
}

const portionsOf = async (tx: Queryable, guestId: string) =>
  (await tx.query<{ dish_id: string; quantity: number }>(
    "SELECT dish_id, quantity FROM group_items WHERE guest_id = $1", [guestId])).rows;

/** Sets how many of a dish this friend wants. 0 removes it. */
export function setGuestPortions(
  context: Context, secret: string, token: string | null, dishId: string, quantity: number,
): Promise<void> {
  return changeAsGuest(context, secret, token, async (tx, { group, guest }, cart, profile) => {
    const mine = await portionsOf(tx, guest.id);
    const before = mine.find((item) => item.dish_id === dishId)?.quantity ?? 0;
    if (quantity > before) {
      const { restaurant } = await findDish(tx, context, profile.city, dishId, (dish) => {
        // Both have to be able to eat it: it is this friend's food, in the host's cart.
        const forGuest = checkDish(dish, guest);
        if (forGuest) throw new AppError(422, "DISH_NOT_SAFE", forGuest.message, { reason: forGuest.code });
        if (checkDish(dish, orderRules(profile, cart))) throw notForHost(dish.name);
      });
      if (restaurant.id !== group.restaurant_id) {
        throw new AppError(409, "OTHER_RESTAURANT", "This group orders from another restaurant now.");
      }
      const total = mine.reduce((sum, item) => sum + item.quantity, 0) - before + quantity;
      if (total > MAX_PORTIONS_PER_GUEST) {
        throw new AppError(422, "TOO_MANY", `Each friend can add at most ${MAX_PORTIONS_PER_GUEST} portions.`);
      }
      const { rows } = await tx.query<{ portions: number }>(
        "SELECT coalesce(sum(quantity), 0)::int AS portions FROM cart_items WHERE user_id = $1", [group.host_id]);
      if (rows[0]!.portions - before + quantity > MAX_PORTIONS) {
        throw new AppError(422, "TOO_MANY", `A group order can have at most ${MAX_PORTIONS} portions.`);
      }
      await tx.query("UPDATE carts SET restaurant_id = $2 WHERE user_id = $1", [group.host_id, restaurant.id]);
    }
    await movePortions(tx, group.host_id, guest.id, dishId, before, quantity);
  });
}

// Says that the host's rules are the reason, but not what the host avoids.
const notForHost = (name: string) => new AppError(422, "DISH_NOT_SAFE",
  `${name} does not fit the food rules of the person who ordered with you. Every dish has to suit both of you.`, { reason: "HOST_RULES" });

/** Changes a friend's diet and allergies, and takes out their dishes that no longer fit. */
export async function setGuestRules(
  context: Context, secret: string, token: string | null, input: Pick<GuestInput, "diet" | "allergens">,
): Promise<{ removed: string[] }> {
  const rules: Rules = { diet: normalizeDiet(input.diet), allergens: normalizeAllergens(input.allergens) };
  const removed: string[] = [];
  await changeAsGuest(context, secret, token, async (tx, { group, guest }) => {
    await tx.query("UPDATE group_guests SET diet = $2, allergens = $3::jsonb WHERE id = $1", [
      guest.id, rules.diet, JSON.stringify(rules.allergens)]);
    const mine = await portionsOf(tx, guest.id);
    const { rows } = await tx.query<DishRow>(
      `SELECT ${DISH_COLUMNS} FROM dishes WHERE id = ANY($1::text[])`, [mine.map((item) => item.dish_id)]);
    for (const dish of rows.filter((row) => checkDish(row, rules))) {
      await movePortions(tx, group.host_id, guest.id, dish.id, mine.find((item) => item.dish_id === dish.id)!.quantity, 0);
      removed.push(dish.name);
    }
  });
  return { removed };
}

/** The dishes that suit both this friend and the host. */
export async function getGuestMenu(context: Context, secret: string, token: string | null) {
  const { db } = context;
  const { group, guest } = await findSeat(db, context.now(), secret, token);
  if (group.status !== "open") throw ended();
  const [profile, cart, restaurants, dishes] = await Promise.all([
    getProfile(db, group.host_id),
    db.query<CartRow>("SELECT extra_diet, extra_allergens FROM carts WHERE user_id = $1", [group.host_id]),
    db.query<RestaurantRow>(`SELECT ${RESTAURANT_COLUMNS} FROM restaurants WHERE id = $1`, [group.restaurant_id]),
    db.query<DishRow>(`SELECT ${DISH_COLUMNS} FROM dishes WHERE restaurant_id = $1 ORDER BY id`, [group.restaurant_id]),
  ]);
  const hostRules = orderRules(profile, cart.rows[0]!);
  const forGuest = dishes.rows.filter((dish) => !checkDish(dish, guest));
  const forBoth = forGuest.filter((dish) => !checkDish(dish, hostRules));
  const restaurant = restaurants.rows[0]!;
  return {
    restaurant: { id: restaurant.id, name: restaurant.name, cuisines: restaurant.cuisines, open_now: isOpen(context, restaurant) },
    hidden_for_you: dishes.rows.length - forGuest.length,
    hidden_for_host: forGuest.length - forBoth.length,
    warnings: allergenWarnings(guest),
    // No delivery time: it would tell how far away the host lives.
    dishes: forBoth.map((dish) => {
      const { eta_minutes: _eta, ...shown } = describeDish(dish, 0);
      return { ...shown, available: dish.available };
    }),
  };
}

export type GuestView = {
  me: Rules & { name: string };
  restaurant: { id: string; name: string };
  expires_at: string;
  people: (Omit<Person, "guest_id"> & { you: boolean })[];
  total: number;
  /** Set once the host has placed the order. */
  order: { status: OrderStatus; events: { status: OrderStatus; at: string }[] } | null;
};

/** What a friend sees: names, dishes and prices. Never the address, the budget or anything else of the host. */
export async function getGuestView(context: Context, secret: string, token: string | null): Promise<GuestView> {
  const { db } = context;
  const { group, guest } = await findSeat(db, context.now(), secret, token);
  const people = await readPeople(db, group);
  const order = group.order_id ? await getOrder(context, group.host_id, group.order_id) : null;
  return {
    me: { name: guest.name, diet: guest.diet, allergens: guest.allergens },
    restaurant: await restaurantOf(db, group),
    expires_at: group.expires_at.toISOString(),
    people: people.map(({ guest_id, ...person }) => ({ ...person, you: guest_id === guest.id })),
    total: totalOf(people),
    order: order && { status: order.status, events: order.events },
  };
}

// ---------------------------------------------------------------- who gets what

export type Person = {
  /** null is the host. */
  guest_id: string | null;
  name: string;
  items: { dish_id: string; name: string; price: number; quantity: number; line_total: number }[];
  subtotal: number;
};

const totalOf = (people: { subtotal: number }[]) => people.reduce((sum, person) => sum + person.subtotal, 0);

async function restaurantOf(db: Queryable, group: GroupRow): Promise<{ id: string; name: string }> {
  const { rows } = await db.query<{ id: string; name: string }>(
    "SELECT id, name FROM restaurants WHERE id = $1", [group.restaurant_id]);
  return rows[0]!;
}

/** The cart, or the order once it is placed, split by person. One query, so the parts always fit together. */
async function readPeople(db: Queryable, group: Pick<GroupRow, "id" | "host_id" | "order_id">): Promise<Person[]> {
  const source = group.order_id
    ? "(SELECT dish_id, name, price, quantity FROM order_items WHERE order_id = $2) t"
    : `(SELECT c.dish_id, d.name, d.price, c.quantity FROM cart_items c JOIN dishes d ON d.id = c.dish_id WHERE c.user_id = $2) t`;
  const [guests, dishes] = [
    await db.query<{ id: string; name: string }>(
      "SELECT id, name FROM group_guests WHERE group_id = $1 ORDER BY seat", [group.id]),
    await db.query<{ dish_id: string; name: string; price: number; quantity: number; shares: Record<string, number> }>(
      `SELECT t.*, (SELECT coalesce(jsonb_object_agg(i.guest_id, i.quantity), '{}') FROM group_items i
          JOIN group_guests g ON g.id = i.guest_id WHERE g.group_id = $1 AND i.dish_id = t.dish_id) AS shares
       FROM ${source} ORDER BY t.dish_id`, [group.id, group.order_id ?? group.host_id]),
  ];
  const person = (guest_id: string | null, name: string, portions: (dish: (typeof dishes.rows)[number]) => number): Person => {
    const items = dishes.rows.flatMap(({ shares: _shares, ...dish }, index) => {
      const quantity = portions(dishes.rows[index]!);
      return quantity > 0 ? [{ ...dish, quantity, line_total: dish.price * quantity }] : [];
    });
    return { guest_id, name, items, subtotal: items.reduce((sum, item) => sum + item.line_total, 0) };
  };
  return [
    person(null, "Host", (dish) => dish.quantity - Object.values(dish.shares).reduce((sum, n) => sum + n, 0)),
    ...guests.rows.map((guest) => person(guest.id, guest.name, (dish) => dish.shares[guest.id] ?? 0)),
  ];
}

/** Who gets what of a placed order. Empty when it was not a group order. */
export async function peopleOfOrder(context: Context, userId: string, orderId: string): Promise<Person[]> {
  const order = await getOrder(context, userId, orderId); // refuses an order of someone else
  const { rows } = await context.db.query<GroupRow>("SELECT * FROM group_orders WHERE order_id = $1", [order.id]);
  return rows[0] ? readPeople(context.db, rows[0]) : [];
}
