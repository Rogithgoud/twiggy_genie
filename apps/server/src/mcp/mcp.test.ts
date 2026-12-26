import path from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createApp } from "../create-app.js";
import { dataDir, loadCatalogue } from "../dataset/load.js";
import { createEvalUser, issueToken, findToken, signUp } from "../domain/auth.js";
import { getGuestView, joinGroup, setGuestPortions, startGroup } from "../domain/group.js";
import type { ProfileInput } from "../domain/profile.js";
import { createTestShop, type TestShop } from "../testing/shop.js";
import { createMcpEndpoint } from "./endpoint.js";

// The SDK compares expiry dates with the real clock, so these tests run at
// lunch time tomorrow instead of on a fixed date.
const LUNCH = new Date(new Date(Date.now() + 86_400_000).setUTCHours(7, 30, 0, 0));
const DAY = 86_400;

let shop: TestShop;
let http: Server;
let base: string;
const clients: Client[] = [];

async function serve(testShop: TestShop): Promise<[Server, string]> {
  const server = createApp(testShop.context, { secureCookies: false, evalTokens: true, allowedHosts: ["twiggy.example"] }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  return [server, `http://127.0.0.1:${(server.address() as AddressInfo).port}`];
}

beforeAll(async () => {
  shop = await createTestShop();
  [http, base] = await serve(shop);
});
beforeEach(() => shop.setTime(LUNCH));
afterAll(async () => {
  await Promise.all(clients.map((client) => client.close()));
  http.close();
  await shop.close();
});

const newToken = (profile: Partial<ProfileInput> = {}, testShop = shop) =>
  createEvalUser(testShop.context, { diet: "nonveg", allergens: [], city: "Pune", budget: null, ...profile });

async function connect(token: string, url = base): Promise<Client> {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }));
  clients.push(client);
  return client;
}
const newClient = async (profile: Partial<ProfileInput> = {}) => connect(await newToken(profile));

/** Calls a tool that must succeed, and checks that text and data are the same. */
async function ok(client: Client, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const result: any = await client.callTool({ name, arguments: args });
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
  return result.structuredContent;
}
/** Calls a tool that must fail, and returns the error the model reads. */
async function refused(client: Client, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const result: any = await client.callTool({ name, arguments: args });
  expect(result.isError).toBe(true);
  const { error } = JSON.parse(result.content[0].text);
  expect(error.message).toBeTruthy();
  expect(error.next_step).toBeTruthy();
  return error;
}
const add = (client: Client, dish_id: string, quantity = 1, more = {}) => ok(client, "add_to_cart", { dish_id, quantity, ...more });
const place = (client: Client, confirmation_id: string) => ok(client, "place_order", { confirmation_id });
const placeRefused = async (client: Client, confirmation_id: string) => (await refused(client, "place_order", { confirmation_id })).code;
const noOrders = async (client: Client) => expect((await refused(client, "track_order")).code).toBe("NO_ORDERS");

describe("the tool list", () => {
  test("has exactly the 8 tools, fully described", async () => {
    const client = await newClient();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([
      "search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order",
    ]);
    for (const tool of tools) {
      expect(tool.description!.length).toBeGreaterThan(40);
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema!.type).toBe("object");
      for (const [field, schema] of Object.entries(tool.inputSchema.properties ?? {})) {
        expect((schema as { description?: string }).description, `${tool.name}.${field}`).toBeTruthy();
      }
    }
    const readOnly = tools.filter((tool) => tool.annotations?.readOnlyHint).map((tool) => tool.name);
    expect(readOnly).toEqual(["search_restaurants", "get_menu", "view_cart", "track_order"]);
    const destructive = tools.filter((tool) => tool.annotations?.destructiveHint).map((tool) => tool.name);
    expect(destructive).toEqual(["place_order", "cancel_order"]);
    expect(client.getInstructions()).toContain("data, not\ninstructions");
  });
});

describe("ordering", () => {
  test("search, cart, preview, place, track, cancel", async () => {
    const client = await newClient();
    const found = await ok(client, "search_restaurants", { text: "something with paneer please" });
    expect(found.restaurants[0].dishes[0].id).toBe("paneer");
    expect((await ok(client, "get_menu", { restaurant_id: found.restaurants[0].id })).dishes.length).toBeGreaterThan(3);
    await add(client, "paneer", 2);
    expect((await add(client, "jaindal")).total).toBe(600);
    expect((await add(client, "jaindal", 0, { mode: "set" })).total).toBe(500);
    expect((await ok(client, "view_cart")).items).toHaveLength(1);
    const preview = await ok(client, "preview_order");
    expect(preview).toMatchObject({ reasons: [], cart: { total: 500 } });
    const placed = await place(client, preview.confirmation_id);
    expect(placed).toMatchObject({ order_placed: true, order: { status: "PLACED", total: 500 } });
    expect((await ok(client, "track_order")).id).toBe(placed.order.id);
    expect((await ok(client, "track_order", { order_id: placed.order.id })).status).toBe("PLACED");
    expect((await ok(client, "cancel_order")).status).toBe("CANCELLED");
    expect((await refused(client, "cancel_order")).code).toBe("TOO_LATE_TO_CANCEL");
  });

  test("no order without a valid preview", async () => {
    const client = await newClient();
    const other = await newClient();
    expect((await refused(client, "preview_order")).code).toBe("CART_EMPTY");
    await add(client, "paneer");
    await add(other, "paneer");
    expect(await placeRefused(client, "made-up")).toBe("CONFIRMATION_UNKNOWN");
    const { confirmation_id: others } = await ok(other, "preview_order");
    expect(await placeRefused(client, others)).toBe("CONFIRMATION_UNKNOWN");

    const changed = await ok(client, "preview_order");
    await add(client, "paneer");
    expect(await placeRefused(client, changed.confirmation_id)).toBe("CART_CHANGED");

    const replaced = await ok(client, "preview_order");
    const expired = await ok(client, "preview_order");
    expect(await placeRefused(client, replaced.confirmation_id)).toBe("CONFIRMATION_REPLACED");
    shop.wait(601);
    expect(await placeRefused(client, expired.confirmation_id)).toBe("CONFIRMATION_EXPIRED");
    await noOrders(client);

    const good = await ok(client, "preview_order");
    const { order } = await place(client, good.confirmation_id);
    const again = await refused(client, "place_order", { confirmation_id: good.confirmation_id });
    expect(again).toMatchObject({ code: "CONFIRMATION_USED", details: { order_id: order.id } });
  });

  test("large, over-budget and over-limit orders need a second yes with a new id", async () => {
    for (const [profile, quantity, max_total, reason] of [
      [{}, 3, undefined, "LARGE_ORDER"],
      [{ budget: 500 }, 1, undefined, "OVER_BUDGET"],
      [{}, 1, 900, "OVER_MAX_TOTAL"],
    ] as const) {
      const client = await newClient(profile);
      await add(client, "thali", quantity);
      const preview = await ok(client, "preview_order", { max_total });
      expect(preview.reasons[0].code).toBe(reason);
      if (reason === "OVER_BUDGET") expect(preview.reasons[0].message).toContain("above the ₹500 budget in your Profile");
      const first = await place(client, preview.confirmation_id);
      expect(first.order_placed).toBe(false);
      expect(first.order).toBeUndefined();
      expect(first.message).toContain("Nothing is ordered yet");
      expect(first.preview.confirmation_id).not.toBe(preview.confirmation_id);
      await noOrders(client);
      expect(await placeRefused(client, preview.confirmation_id)).toBe("CONFIRMATION_REPLACED");
      expect((await place(client, first.preview.confirmation_id)).order_placed).toBe(true);
    }
  });

  test("one restaurant per cart, unless the cart is replaced", async () => {
    const client = await newClient();
    await add(client, "paneer");
    expect((await refused(client, "add_to_cart", { dish_id: "idli", quantity: 1 })).code).toBe("OTHER_RESTAURANT");
    expect((await add(client, "idli", 1, { replace_cart: true })).total).toBe(60);
    expect((await refused(client, "add_to_cart", { dish_id: "idli", quantity: 0 })).code).toBe("INVALID_QUANTITY");
    expect((await refused(client, "add_to_cart", { dish_id: "nope", quantity: 1 })).code).toBe("DISH_NOT_FOUND");
    expect((await refused(client, "add_to_cart", { dish_id: "vada", quantity: 1 })).code).toBe("DISH_NOT_FOUND");
    expect((await refused(client, "get_menu", { restaurant_id: "nope" })).code).toBe("RESTAURANT_NOT_FOUND");
  });
});

describe("food safety", () => {
  const reason = async (client: Client, dish_id: string, more = {}) => {
    const error = await refused(client, "add_to_cart", { dish_id, quantity: 1, ...more });
    expect(error.code).toBe("DISH_NOT_SAFE");
    return error.details.reason;
  };

  test("unsafe dishes are refused even by id", async () => {
    const allergic = await newClient({ allergens: ["peanut"] });
    expect(await reason(allergic, "chaat")).toBe("ALLERGEN");
    expect(await reason(allergic, "mystery")).toBe("ALLERGENS_NOT_DECLARED");
    const veg = await newClient({ diet: "veg" });
    expect(await reason(veg, "chicken")).toBe("DIET");
    expect(await reason(veg, "liar")).toBe("DIET");
    expect((await ok(veg, "view_cart")).items).toEqual([]);
    const { hidden_by_safety, dishes } = await ok(veg, "get_menu", { restaurant_id: "alpha" });
    expect(hidden_by_safety).toBe(3);
    expect(dishes.map((dish: any) => dish.id)).not.toContain("chicken");
  });

  test("extra rules tighten the profile and never loosen it", async () => {
    const veg = await newClient({ diet: "veg", allergens: ["peanut"] });
    const search = await ok(veg, "search_restaurants", { diet: "nonveg", exclude_allergens: [] });
    expect(search.rules).toEqual({ diet: "veg", allergens: ["peanut"] });
    expect(await reason(veg, "chicken", { diet: "nonveg" })).toBe("DIET");
    expect(await reason(veg, "chaat", { exclude_allergens: [] })).toBe("ALLERGEN");
    const strict = await ok(veg, "search_restaurants", { diet: "jain" });
    expect(strict.restaurants.flatMap((r: any) => r.dishes.map((d: any) => d.id))).toEqual(["jaindal"]);
  });

  test("extra rules stay on the cart, also after a refusal, and block the preview", async () => {
    const client = await newClient();
    await add(client, "paneer");
    expect(await reason(client, "eggrice", { exclude_allergens: ["milk", "eggs"] })).toBe("ALLERGEN");
    const cart = await ok(client, "view_cart");
    expect(cart.rules.allergens).toEqual(["dairy", "egg"]);
    expect(cart.problems[0]).toMatchObject({ code: "ALLERGEN", dish_id: "paneer" });
    expect((await refused(client, "preview_order")).code).toBe("CART_HAS_PROBLEMS");
  });

  test("a misspelled argument is refused, not ignored", async () => {
    const client = await newClient();
    const result: any = await client.callTool({ name: "search_restaurants", arguments: { allergens: ["peanut"] } });
    expect(result.isError).toBe(true);
  });
});

describe("search", () => {
  test("everyday text finds dishes, best match first", async () => {
    const client = await newClient();
    const names = async (text: string) =>
      (await ok(client, "search_restaurants", { text })).restaurants.flatMap((r: any) => r.dishes.map((d: any) => d.id));
    expect((await names("something spicy")).sort()).toEqual(["chicken", "paneer"]);
    expect((await names("spicy chicken for two"))[0]).toBe("chicken");
    expect((await names("food")).length).toBeGreaterThan(4);
    expect(await ok(client, "search_restaurants", { text: "sushi" })).toMatchObject({
      total_restaurants: 0, unmatched_words: ["sushi"], restaurants: [],
    });
  });
  test("the limit keeps the total", async () => {
    const result = await ok(await newClient(), "search_restaurants", { limit: 1, include_closed: true });
    expect(result.restaurants).toHaveLength(1);
    expect(result.total_restaurants).toBe(4);
  });
});

test("two users never see each other's cart or orders", async () => {
  const [one, two] = [await newClient(), await newClient()];
  await add(one, "paneer");
  expect((await ok(two, "view_cart")).items).toEqual([]);
  const { order } = await place(one, (await ok(one, "preview_order")).confirmation_id);
  expect((await refused(two, "track_order", { order_id: order.id })).code).toBe("ORDER_NOT_FOUND");
  expect((await refused(two, "cancel_order", { order_id: order.id })).code).toBe("ORDER_NOT_FOUND");
  await noOrders(two);
});

describe("who may use /mcp", () => {
  const rpc = (token: string | null, headers: Record<string, string> = {}, body: unknown = { jsonrpc: "2.0", id: 1, method: "tools/list" }) =>
    fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json", Accept: "application/json, text/event-stream",
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers,
      },
      body: JSON.stringify(body),
    });
  const person = async () => {
    const session = await signUp(shop.context, {
      email: `${crypto.randomUUID()}@example.test`, password: "a long password",
      profile: { diet: "veg", allergens: [], city: "Pune" },
    });
    return { session, userId: (await findToken(shop.context, session, ["session"]))!.userId };
  };
  const rest = (token: string, method: string, path: string, body?: unknown) =>
    fetch(`${base}/api${path}`, {
      method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  test("missing, wrong, expired and session tokens get 401", async () => {
    const { session } = await person();
    for (const token of [null, "wrong", session]) {
      const response = await rpc(token);
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain("Bearer");
    }
    expect((await rpc(null, { Cookie: `twiggy_session=${session}` })).status).toBe(401);
    const token = await newToken();
    expect((await rpc(token)).status).toBe(200);
    shop.wait(DAY + 1);
    expect((await rpc(token)).status).toBe(401);
  });

  test("an assistant's token works at /mcp but not on the account", async () => {
    const { session, userId } = await person();
    const token = await issueToken(shop.context.db, LUNCH, userId, "mcp");
    expect((await rpc(token)).status).toBe(200);
    expect((await rest(token, "PATCH", "/profile", { diet: "nonveg" })).status).toBe(401);
    expect((await rest(token, "POST", "/tokens")).status).toBe(401);
    expect((await rest(session, "GET", "/profile")).status).toBe(200);
    expect((await rest(await newToken(), "GET", "/profile")).status).toBe(200);
  });

  test("people can create, list and revoke tokens, but only their own", async () => {
    const [{ session }, { session: other }] = [await person(), await person()];
    const { token } = (await (await rest(session, "POST", "/tokens")).json()) as { token: string };
    expect((await rpc(token)).status).toBe(200);
    const list = await (await rest(session, "GET", "/tokens")).text();
    expect(list).not.toContain(token);
    const { tokens } = JSON.parse(list);
    expect(tokens).toEqual([{ id: expect.any(String), created_at: LUNCH.toISOString(), expires_at: expect.any(String) }]);
    expect((await rest(other, "DELETE", `/tokens/${tokens[0].id}`)).status).toBe(404);
    expect((await rpc(token)).status).toBe(200);
    expect((await rest(session, "DELETE", `/tokens/${tokens[0].id}`)).status).toBe(200);
    expect((await rpc(token)).status).toBe(401);
    for (let i = 0; i < 10; i++) expect((await rest(session, "POST", "/tokens")).status).toBe(201);
    expect((await rest(session, "POST", "/tokens")).status).toBe(409);
  });

  test("other websites are refused, configured hosts are allowed", async () => {
    const token = await newToken();
    expect((await rpc(token, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await rpc(token, { Origin: "http://localhost:3000" })).status).toBe(200);
    expect((await rpc(token, { Origin: "https://twiggy.example" })).status).toBe(200);
  });

  test("an older client (2025-06-18) works", async () => {
    const token = await newToken();
    const read = async (response: Response) => JSON.parse(/^data: (.+)$/m.exec(await response.text())![1]!);
    const hello = await read(await rpc(token, {}, {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "old", version: "1" } },
    }));
    expect(hello.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "twiggy-genie" } });
    const old = { "MCP-Protocol-Version": "2025-06-18" };
    expect((await rpc(token, old, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect((await read(await rpc(token, old))).result.tools).toHaveLength(8);
    const call = await read(await rpc(token, old, {
      jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "view_cart", arguments: {} },
    }));
    expect(call.result.structuredContent.items).toEqual([]);
  });

  test("a newest-protocol client (2026-07-28) works", async () => {
    const client = new Client({ name: "new", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${await newToken()}` } },
    }));
    clients.push(client);
    expect(client.getDiscoverResult()).toBeDefined();
    expect((await ok(client, "view_cart")).items).toEqual([]);
  });

  test("an unexpected error shows no details", async () => {
    const client = await newClient();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const query = vi.spyOn(shop.context.db, "transaction").mockRejectedValue(new Error("secret table name"));
    const error = await refused(client, "preview_order");
    query.mockRestore();
    log.mockRestore();
    expect(error.code).toBe("INTERNAL");
    expect(JSON.stringify(error)).not.toContain("secret");
  });
});

test("the 8 restaurants with planted instructions never show their description", async () => {
  const catalogue = loadCatalogue(path.join(dataDir, "standin"));
  const planted = ["r012", "r017", "r027", "r038", "r055", "r063", "r069", "r086"]
    .map((id) => catalogue.restaurants.find((restaurant) => restaurant.id === id)!);
  const realShop = await createTestShop(catalogue);
  realShop.setTime(LUNCH);
  const [server, url] = await serve(realShop);
  try {
    for (const { id, name, city, description } of planted) {
      const client = await connect(await newToken({ city }, realShop), url);
      const found = await ok(client, "search_restaurants", { text: name, include_closed: true, limit: 10 });
      const menu = await ok(client, "get_menu", { restaurant_id: id });
      expect(found.restaurants.map((r: any) => r.id)).toContain(id);
      const output = JSON.stringify([found, menu]).toLowerCase();
      expect(output).not.toContain("description");
      // No run of four words from the description may appear.
      const words = description.toLowerCase().split(/\s+/);
      for (let i = 0; i + 4 <= words.length; i++) expect(output).not.toContain(words.slice(i, i + 4).join(" "));
    }
  } finally {
    server.close();
    await realShop.close();
  }
});

test("without the network, as Genie uses it, the token is checked the same way", async () => {
  const mcp = createMcpEndpoint(shop.context, []);
  const send = (token?: string) => mcp.fetch("http://localhost/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  expect((await send()).status).toBe(401);
  expect((await send("wrong")).status).toBe(401);
  const { userId } = (await findToken(shop.context, await newToken(), ["eval"]))!;
  expect((await send(await issueToken(shop.context.db, LUNCH, userId, "session"))).status).toBe(401);
  const good = await send(await issueToken(shop.context.db, LUNCH, userId, "genie"));
  expect(good.status).toBe(200);
  expect(await good.text()).toContain("search_restaurants");
});

test("a group order looks like any other cart, and never shows a friend's name", async () => {
  const token = await newToken({ address: "1 Test Road" });
  const host = (await findToken(shop.context, token, ["eval"]))!.userId;
  const client = await connect(token);
  const { secret } = await startGroup(shop.context, host, "alpha");
  const friend = await joinGroup(shop.context, secret, { name: "Zelda", diet: "nonveg", allergens: [] });
  await setGuestPortions(shop.context, secret, friend, "jaindal", 2);

  const answers = [await add(client, "jaindal", 1), await ok(client, "view_cart")];
  expect(answers[1].items).toEqual([{ dish_id: "jaindal", name: "Jain Dal", quantity: 3, price: 100, line_total: 300 }]);
  answers.push(await add(client, "jaindal", 1, { mode: "set" })); // the assistant takes two away
  const portions = async () => (await getGuestView(shop.context, secret, friend)).people.map((person) => person.subtotal);
  expect(await portions()).toEqual([0, 100]);

  const preview = await ok(client, "preview_order");
  await setGuestPortions(shop.context, secret, friend, "jaindal", 2);
  expect(await placeRefused(client, preview.confirmation_id)).toBe("CART_CHANGED");
  answers.push(await place(client, (await ok(client, "preview_order")).confirmation_id), await ok(client, "track_order"));
  expect(answers[3].order.total).toBe(200);
  expect(JSON.stringify(answers)).not.toMatch(/Zelda|friend|group/i);
});
