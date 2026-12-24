/**
 * Orders food through a running server's /mcp, the way an AI assistant does.
 * Usage: npm run smoke:mcp [-- http://localhost:4000]
 * It removes only the test users it created.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { loadConfig } from "../config.js";
import { createPool } from "../db.js";

const { DATABASE_URL, PORT } = loadConfig();
if (!DATABASE_URL) throw new Error("Set DATABASE_URL in the .env file first");
const base = (process.argv[2] ?? `http://localhost:${PORT}`).replace(/\/$/, "");
const tokens: string[] = [];

async function connect(profile: object): Promise<Client> {
  const response = await fetch(`${base}/api/eval/token`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(profile),
  });
  assert.equal(response.status, 201, "The server did not give a test token");
  const { token } = (await response.json()) as { token: string };
  tokens.push(token);
  const client = new Client({ name: "smoke-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }));
  return client;
}
async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const result: any = await client.callTool({ name, arguments: args });
  return result.isError ? JSON.parse(result.content[0].text) : result.structuredContent;
}

try {
  const user = await connect({ diet: "veg", allergens: ["peanut"], city: "Bangalore", budget: null });
  assert.equal((await user.listTools()).tools.length, 8);
  console.log("ok: connected, 8 tools");

  const found = await call(user, "search_restaurants", { text: "something spicy", sort: "price" });
  const dish = found.restaurants[0]?.dishes[0];
  assert.ok(dish, "No open restaurant right now; run this during the day in India");
  console.log(`ok: "something spicy" found ${found.total_restaurants} restaurants, ${found.hidden_by_safety} unsafe dishes hidden`);

  const menu = await call(user, "get_menu", { restaurant_id: found.restaurants[0].id });
  assert.ok(menu.dishes.length > 0);
  await call(user, "add_to_cart", { dish_id: dish.id, quantity: 1 });
  assert.equal((await call(user, "view_cart")).total, dish.price);
  assert.equal((await call(user, "place_order", { confirmation_id: "made-up" })).error.code, "CONFIRMATION_UNKNOWN");
  assert.equal((await call(user, "track_order")).error.code, "NO_ORDERS");
  console.log("ok: no order without a preview");

  const preview = await call(user, "preview_order");
  const placed = await Promise.all([1, 2, 3].map(() =>
    call(user, "place_order", { confirmation_id: preview.confirmation_id })));
  assert.equal(placed.filter((answer) => answer.order_placed).length, 1);
  assert.equal((await call(user, "track_order")).status, "PLACED");
  assert.equal((await call(user, "cancel_order")).status, "CANCELLED");
  console.log("ok: 3 parallel place calls made 1 order; tracked and cancelled it");

  const other = await connect({ diet: "nonveg", allergens: [], city: "Bangalore", budget: 1 });
  assert.equal((await call(other, "track_order")).error.code, "NO_ORDERS");
  await call(other, "add_to_cart", { dish_id: dish.id, quantity: 1 });
  const first = await call(other, "place_order", { confirmation_id: (await call(other, "preview_order")).confirmation_id });
  assert.equal(first.order_placed, false);
  assert.equal((await call(other, "track_order")).error.code, "NO_ORDERS");
  assert.equal((await call(other, "place_order", { confirmation_id: first.preview.confirmation_id })).order_placed, true);
  console.log("ok: over budget needs a second yes with a new id");
} finally {
  const pool = createPool(DATABASE_URL);
  const removed = await pool.query(
    "DELETE FROM users WHERE kind = 'eval' AND id IN (SELECT user_id FROM tokens WHERE hash = ANY($1::text[]))",
    [tokens.map((token) => createHash("sha256").update(token).digest("hex"))],
  );
  console.log(`Removed ${removed.rowCount} of ${tokens.length} test users created by this run`);
  await pool.end();
}
