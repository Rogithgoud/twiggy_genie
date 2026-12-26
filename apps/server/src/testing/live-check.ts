/**
 * Runs a full order through the HTTP API against the database in .env, with
 * real parallel requests. It removes only the test users it created.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createApp } from "../create-app.js";
import { loadConfig } from "../config.js";
import { applySchema, createDb, createPool } from "../db.js";
import type { Context } from "../domain/context.js";
import { startSimulator } from "../domain/orders.js";

const { DATABASE_URL } = loadConfig();
if (!DATABASE_URL) throw new Error("Set DATABASE_URL in the .env file first");

const pool = createPool(DATABASE_URL);
await applySchema(pool);
const context: Context = { db: createDb(pool), now: () => new Date(), orderSpeed: 20, openingHours: "shown" };
const server = createApp(context).listen(0);
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
const tokens: string[] = [];

type Answer = { status: number; body: any };
async function call(token: string | null, method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
}
async function newUser(budget: number | null): Promise<string> {
  const { status, body } = await call(null, "POST", "/eval/token",
    { diet: "veg", allergens: ["peanut"], city: "Bangalore", budget });
  assert.equal(status, 201);
  tokens.push(body.token);
  return body.token;
}
async function fillCart(token: string, quantity: number): Promise<number> {
  const { body } = await call(token, "GET", "/restaurants?sort=price&food_type=veg");
  const dish = body.restaurants?.[0]?.dishes[0];
  assert.ok(dish, "No open restaurant right now; run this during the day in India");
  const cart = await call(token, "POST", "/cart/items", { dish_id: dish.id, quantity });
  assert.equal(cart.status, 200);
  return cart.body.total;
}
const preview = async (token: string) => (await call(token, "POST", "/orders/preview", {})).body;
const placeTogether = (token: string, confirmation_id: string, times: number) =>
  Promise.all(Array.from({ length: times }, () => call(token, "POST", "/orders", { confirmation_id })));
const orders = async (token: string) => (await call(token, "GET", "/orders")).body.orders;

try {
  const user = await newUser(null);
  const other = await newUser(1);

  await fillCart(user, 1);
  const first = await preview(user);
  const answers = await placeTogether(user, first.confirmation_id, 5);
  assert.deepEqual(answers.map((a) => a.status).sort(), [201, 409, 409, 409, 409]);
  assert.equal((await orders(user)).length, 1);
  console.log("ok: 5 parallel place calls with one id made 1 order");

  await fillCart(user, 1);
  const two = await Promise.all([preview(user), preview(user)]);
  const mixed = await Promise.all(two.map((p) => call(user, "POST", "/orders", { confirmation_id: p.confirmation_id })));
  assert.deepEqual(mixed.map((a) => a.status).sort(), [201, 409]);
  assert.equal((await orders(user)).length, 2);
  console.log("ok: 2 parallel previews left 1 valid confirmation");

  await fillCart(other, 1); // the budget is 1 rupee, so a second yes is needed
  const asked = await placeTogether(other, (await preview(other)).confirmation_id, 2);
  assert.equal((await orders(other)).length, 0);
  const again = asked.find((a) => a.body.status === "needs_second_confirmation");
  assert.ok(again);
  const second = again.body.preview.confirmation_id;
  assert.equal((await call(user, "POST", "/orders", { confirmation_id: second })).status, 404);
  assert.equal((await call(other, "POST", "/orders", { confirmation_id: second })).status, 201);
  console.log("ok: over budget needs a second yes, and another user cannot give it");

  const { id } = (await orders(user))[0];
  assert.equal((await call(other, "GET", `/orders/${id}`)).status, 404);
  console.log("ok: users cannot see each other's orders");

  // Two simulators at once, as with two servers.
  const stops = [startSimulator(context), startSimulator(context)];
  let order: any;
  for (let i = 0; i < 40 && order?.status !== "DELIVERED"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    order = (await call(user, "GET", `/orders/${id}`)).body;
  }
  stops.forEach((stop) => stop());
  await new Promise((resolve) => setTimeout(resolve, 1000)); // let a running step finish
  assert.deepEqual(order.events.map((e: { status: string }) => e.status),
    ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
  assert.equal((await call(user, "POST", `/orders/${id}/cancel`)).body.error.code, "TOO_LATE_TO_CANCEL");
  console.log("ok: 2 simulators delivered the order with each step once");
} finally {
  const hashes = tokens.map((token) => createHash("sha256").update(token).digest("hex"));
  const removed = await pool.query(
    "DELETE FROM users WHERE kind = 'eval' AND id IN (SELECT user_id FROM tokens WHERE hash = ANY($1::text[]))",
    [hashes],
  );
  console.log(`Removed ${removed.rowCount} of ${tokens.length} test users created by this run`);
  server.close();
  await pool.end();
}
