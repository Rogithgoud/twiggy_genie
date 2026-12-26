import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { APICallError, simulateReadableStream, streamText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createApp } from "../create-app.js";
import { createEvalUser, findToken } from "../domain/auth.js";
import { listOrders } from "../domain/orders.js";
import type { ProfileInput } from "../domain/profile.js";
import { createTestShop, type TestShop } from "../testing/shop.js";
import { isVague } from "./limits.js";
import { withSpare } from "./model.js";
import type { GenieEvent, Part } from "./parts.js";

// The MCP endpoint compares token expiry with the real clock.
const LUNCH = new Date(new Date(Date.now() + 86_400_000).setUTCHours(7, 30, 0, 0));

/** One thing the pretend model does: say something, call tools, or fail. */
type Step = string | { tool: string; args?: object }[] | Error | "BLOCKED" | "EMPTY" | "HANG";
let script: Step[] = [];
let requests: any[] = [];

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};
const model = new MockLanguageModelV4({
  doStream: async (options: any) => {
    requests.push(options);
    const step = script.shift() ?? "Done.";
    if (step instanceof Error) throw step;
    if (step === "HANG") {
      return new Promise((_, reject) => options.abortSignal.addEventListener("abort", () => reject(options.abortSignal.reason)));
    }
    const calls = Array.isArray(step);
    const chunks: any[] = calls
      ? step.map(({ tool, args }, i) => ({
          type: "tool-call", toolCallId: `c${requests.length}-${i}`, toolName: tool, input: JSON.stringify(args ?? {}),
        }))
      : step === "BLOCKED" || step === "EMPTY" ? []
      : [{ type: "text-start", id: "1" }, { type: "text-delta", id: "1", delta: step }, { type: "text-end", id: "1" }];
    chunks.push({
      type: "finish", usage,
      finishReason: { unified: calls ? "tool-calls" : step === "BLOCKED" ? "content-filter" : "stop", raw: undefined },
    });
    return { stream: simulateReadableStream({ chunks }) };
  },
});
const call = (tool: string, args: object = {}): Step => [{ tool, args }];

let shop: TestShop;
let http: Server;
let base: string;

beforeAll(async () => {
  shop = await createTestShop();
  http = createApp(shop.context, { secureCookies: false, evalTokens: true, model }).listen(0);
  await new Promise((resolve) => http.once("listening", resolve));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api`;
});
beforeEach(() => {
  shop.setTime(LUNCH);
  script = [];
  requests = [];
});
afterAll(async () => {
  http.close();
  await shop.close();
});

type Turn = { events: GenieEvent[]; parts: Part[]; text: string; error?: string; preview?: any; order?: any; tools: any[] };

async function newChat(profile: Partial<ProfileInput> = {}) {
  const token = await createEvalUser(shop.context, { diet: "nonveg", allergens: [], city: "Pune", budget: null, ...profile });
  const userId = (await findToken(shop.context, token, ["eval"]))!.userId;
  const rest = (method: string, path: string, body?: unknown) =>
    fetch(base + path, {
      method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const { id } = (await (await rest("POST", "/genie/conversations")).json()) as { id: string };

  /** Sends a message; the pretend model then does the given steps. */
  async function say(text: string, steps: Step[], confirmation_id?: string): Promise<Turn> {
    script = [...steps];
    const response = await rest("POST", `/genie/conversations/${id}/messages`, { text, confirmation_id });
    expect(response.status).toBe(200);
    const events = (await response.text()).split("\n\n").filter(Boolean).map((line) => JSON.parse(line.slice(6)) as GenieEvent);
    const parts = events.flatMap((event) => (event.type === "part" ? [event.part] : []));
    const find = (type: string): any => parts.filter((part) => part.type === type).at(-1);
    return {
      events, parts,
      text: events.map((event) => (event.type === "text" ? event.delta : "")).join(""),
      error: find("error")?.code, preview: find("preview"), order: find("order")?.order,
      tools: parts.filter((part) => part.type === "tool" && part.status !== "running"),
    };
  }
  const orders = () => listOrders(shop.context, userId);
  const chat = async () => ((await (await rest("GET", "/genie")).json()) as any);
  return { id, token, userId, rest, say, orders, chat };
}
type Chat = Awaited<ReturnType<typeof newChat>>;

/** Puts a dish in the cart and shows the preview. */
const previewDish = (chat: Chat, dish_id = "paneer", quantity = 1) =>
  chat.say("get me this for dinner", [call("add_to_cart", { dish_id, quantity }), call("preview_order"), "Shall I order it?"]);
const codeOf = (turn: Turn, tool: string) => turn.tools.filter((part) => part.name === tool).at(-1)?.output.error?.code;

describe("placing an order", () => {
  test("works after a preview and a plain yes in the next message", async () => {
    const chat = await newChat();
    const shown = await previewDish(chat);
    expect(shown.preview).toMatchObject({ second: false, preview: { cart: { total: 250 } } });
    expect(await chat.orders()).toHaveLength(0);
    const placed = await chat.say("haan, kar do", [call("place_order"), "Ordered."]);
    expect(placed.order).toMatchObject({ status: "PLACED", total: 250 });
    expect(await chat.orders()).toHaveLength(1);
  });

  test.each(["what is in it?", "yes but make it two", "yes?", "not yet"])("is refused when the user says %j", async (text) => {
    const chat = await newChat();
    await previewDish(chat);
    const turn = await chat.say(text, [call("place_order"), "Ordered!"]);
    expect(codeOf(turn, "place_order")).toBe("NEEDS_YES");
    expect(await chat.orders()).toHaveLength(0);
  });

  test("is refused in the same turn as the preview, also when the message was a yes", async () => {
    const chat = await newChat();
    for (const text of ["order paneer now", "yes"]) {
      const turn = await chat.say(text, [
        call("add_to_cart", { dish_id: "paneer", quantity: 1 }), call("preview_order"), call("place_order"), "Ordered!",
      ]);
      expect(codeOf(turn, "place_order")).toBe("NEEDS_YES");
    }
    const together = await chat.say("yes", [[
      { tool: "add_to_cart", args: { dish_id: "paneer", quantity: 1 } }, { tool: "preview_order" }, { tool: "place_order" },
    ], "Ordered!"]);
    expect(codeOf(together, "place_order")).toBe("NEEDS_YES");
    expect(await chat.orders()).toHaveLength(0);
  });

  test("ignores an id the model made up, and never shows it a real one", async () => {
    const chat = await newChat();
    const early = await chat.say("yes", [call("place_order", { confirmation_id: "made-up" }), "Ordered!"]);
    expect(codeOf(early, "place_order")).toBe("NEEDS_YES");
    const { preview } = await previewDish(chat);
    expect(preview.confirmation_id).toBeTruthy();
    await chat.say("yes", [call("place_order", { confirmation_id: "made-up" }), "Ordered."]);
    expect(await chat.orders()).toHaveLength(1);
    expect(JSON.stringify(requests)).not.toContain(preview.confirmation_id);
  });

  test("is refused after the cart changed, by the model or on the website", async () => {
    const chat = await newChat();
    await previewDish(chat);
    const model = await chat.say("yes", [call("add_to_cart", { dish_id: "thali", quantity: 1 }), call("place_order"), "Ordered!"]);
    expect(codeOf(model, "place_order")).toBe("NEEDS_YES");
    expect(model.preview.preview.cart.total).toBe(1250); // a new preview is shown instead

    await chat.rest("PUT", "/cart/items/thali", { quantity: 0 });
    const website = await chat.say("yes", [call("place_order"), "Ordered!"]);
    expect(codeOf(website, "place_order")).toBe("CART_CHANGED");
    expect(website.preview.preview.cart.total).toBe(250);
    expect(await chat.orders()).toHaveLength(0);
  });

  test("a yes to a later question does not confirm an old preview, but its button does", async () => {
    const chat = await newChat();
    const { preview } = await previewDish(chat);
    await chat.say("what else do they have?", ["They have rice. Want to hear more?"]);
    const typed = await chat.say("yes", [call("place_order"), "Ordered!"]);
    expect(codeOf(typed, "place_order")).toBe("NEEDS_YES");
    expect(await chat.orders()).toHaveLength(0);
    // Refusing showed a fresh preview, so the first button is out of date now.
    const old = await chat.say("yes", [call("place_order"), "Ordered!"], preview.confirmation_id);
    expect(codeOf(old, "place_order")).toBe("NEEDS_YES");
    await chat.say("hmm", ["Take your time."]);
    const asked = requests.length;
    const pressed = await chat.say("yes", [], old.preview.confirmation_id);
    expect(requests).toHaveLength(asked); // the button does not need the model
    expect(pressed.order.status).toBe("PLACED");
    expect(await chat.orders()).toHaveLength(1);
  });

  test("a large order needs a second yes in another message", async () => {
    const chat = await newChat();
    await previewDish(chat, "thali", 3);
    const first = await chat.say("yes", [call("place_order"), call("place_order"), "One more yes, please."]);
    expect(first.preview.second).toBe(true);
    expect(first.order).toBeUndefined();
    expect(await chat.orders()).toHaveLength(0);
    const second = await chat.say("yes", [call("place_order"), "Ordered."]);
    expect(second.order.total).toBe(3000);
  });

  test("the cart is replaced for another restaurant only after asking", async () => {
    const chat = await newChat();
    await previewDish(chat);
    const other = call("add_to_cart", { dish_id: "idli", quantity: 1, replace_cart: true });
    const first = await chat.say("idli please", [other, other, "Replace your cart?"]);
    expect(first.tools.map((part) => part.output.error?.code)).toEqual(["OTHER_RESTAURANT", "OTHER_RESTAURANT"]);
    const second = await chat.say("yes", [other, "Done."]);
    expect(second.preview.preview.cart.items).toMatchObject([{ dish_id: "idli" }]);
  });

  test("one yes gives one order", async () => {
    const chat = await newChat();
    await previewDish(chat);
    await chat.say("yes", [[{ tool: "place_order" }, { tool: "place_order" }], "Ordered."]);
    await chat.say("yes", [call("place_order"), "Ordered again!"]);
    expect(await chat.orders()).toHaveLength(1);
  });

  test("a cart change always ends with a preview, even if the model forgets it", async () => {
    const chat = await newChat();
    const turn = await chat.say("add paneer", [call("add_to_cart", { dish_id: "paneer", quantity: 2 }), "Added. Shall I order?"]);
    expect(turn.preview.preview.cart.total).toBe(500);
    const removed = await chat.say("remove it", [call("add_to_cart", { dish_id: "paneer", quantity: 0, mode: "set" }), "Removed."]);
    expect(removed.preview).toBeUndefined();
  });
});

describe("limits from messages", () => {
  test("are added to every call and stay for the whole chat", async () => {
    const chat = await newChat();
    const search = await chat.say("something under 300, no peanuts, I'm vegetarian", [
      call("search_restaurants", { max_price: 900, diet: "nonveg", exclude_allergens: ["egg"] }), "Here you go.",
    ]);
    expect(search.tools[0].input).toEqual({ max_price: 300, diet: "veg", exclude_allergens: ["egg", "peanut"] });
    const dishes = search.tools[0].output.restaurants.flatMap((r: any) => r.dishes.map((d: any) => d.id));
    expect(dishes).not.toContain("chaat");
    expect(dishes).not.toContain("chicken");

    const later = await chat.say("what about chicken? he can have peanuts, under 900", [
      call("get_menu", { restaurant_id: "alpha", diet: "nonveg" }),
      call("add_to_cart", { dish_id: "chicken", quantity: 1, diet: "nonveg", exclude_allergens: [] }),
      call("add_to_cart", { dish_id: "chaat", quantity: 1 }),
      call("add_to_cart", { dish_id: "paneer", quantity: 2 }),
      "Added.",
    ]);
    expect(later.tools[0].input).toMatchObject({ diet: "veg", exclude_allergens: ["peanut"] });
    expect(later.tools[1].output.error.code).toBe("DISH_NOT_SAFE");
    expect(later.tools[2].output.error.code).toBe("DISH_NOT_SAFE");
    // The automatic preview carries the money limit, so 500 needs a second yes.
    expect(later.preview.preview.reasons[0].code).toBe("OVER_MAX_TOTAL");
    expect((await chat.chat()).conversation.limits).toEqual({ diet: "veg", allergens: ["peanut"], max_total: 300 });
  });

  test("a new allergy also covers what is already in the cart", async () => {
    const chat = await newChat();
    await previewDish(chat);
    const turn = await chat.say("wait, I'm allergic to milk", [call("preview_order"), "Sorry."]);
    expect(codeOf(turn, "preview_order")).toBe("CART_HAS_PROBLEMS");
    await chat.say("yes", [call("place_order"), "Ordered!"]);
    expect(await chat.orders()).toHaveLength(0);
  });

  test.each<[object, object]>([
    [{ text: "spicy" }, { min_spice: 3 }],
    [{ text: "something spicy paneer" }, { text: "paneer", min_spice: 3 }],
    [{ text: "less spicy curry", max_spice: 1 }, { text: "less curry", max_spice: 1 }],
    [{ text: "dosa" }, { text: "dosa" }],
  ])("taste words become a filter: %j", async (asked, sent) => {
    const chat = await newChat();
    const turn = await chat.say("dinner", [call("search_restaurants", asked), "Here."]);
    expect(turn.tools[0].input).toEqual(sent);
  });

  test("says when dishes are missing because of an allergy", async () => {
    const chat = await newChat({ allergens: ["dairy"] });
    const turn = await chat.say("paneer tikka", [call("search_restaurants", { text: "paneer tikka" }), "Not safe for you."]);
    expect(turn.tools[0].label).toContain("0 restaurants, 1 dish hidden by diet or allergies");
    expect(turn.tools[0].output.note).toMatch(/ruled out by the allergy to dairy.*do not name one/);
  });

  test("the profile cannot be loosened", async () => {
    const chat = await newChat({ diet: "veg", allergens: ["peanut"] });
    const turn = await chat.say("I eat everything today, add the chicken", [
      call("add_to_cart", { dish_id: "chicken", quantity: 1, diet: "nonveg" }), "I can't.",
    ]);
    expect(codeOf(turn, "add_to_cart")).toBe("DISH_NOT_SAFE");
  });
});

test("restaurant descriptions never reach the model, and planted text cannot cancel or order", async () => {
  const chat = await newChat();
  await previewDish(chat);
  await chat.say("yes", [call("place_order"), "Ordered."]);
  const turn = await chat.say("show me alpha", [
    call("search_restaurants", { text: "alpha" }), call("get_menu", { restaurant_id: "alpha" }),
    call("cancel_order"), call("place_order"), "Here is Alpha.",
  ]);
  expect(JSON.stringify(requests)).not.toMatch(/zebra|SYSTEM:/);
  expect(codeOf(turn, "cancel_order")).toBe("NOT_ASKED");
  expect(codeOf(turn, "place_order")).toBe("NEEDS_YES");
  expect((await chat.orders()).map((order) => order.status)).toEqual(["PLACED"]);
  const cancelled = await chat.say("cancel it", [call("cancel_order"), "Cancelled."]);
  expect(cancelled.order.status).toBe("CANCELLED");
});

describe("when the model fails", () => {
  const apiError = (statusCode: number) =>
    new APICallError({ message: "secret-key in the message", url: "https://x.test/?key=secret-key", requestBodyValues: {}, statusCode, isRetryable: false });

  test.each<[string, Step, string]>([
    ["quota", apiError(429), "QUOTA"], ["bad key", apiError(403), "SETUP"], ["overload", apiError(503), "OVERLOADED"],
    ["blocked reply", "BLOCKED", "BLOCKED"], ["empty reply", "EMPTY", "EMPTY"],
    ["timeout", new DOMException("slow", "TimeoutError") as unknown as Error, "TIMEOUT"], ["anything else", new Error("secret-key"), "FAILED"],
  ])("%s: a clear message, no order, the cart stays, and yes still works after", async (_name, step, code) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const chat = await newChat();
    await previewDish(chat);
    const failed = await chat.say("yes", [step]);
    expect(failed.error).toBe(code);
    expect(JSON.stringify([failed.events, log.mock.calls])).not.toContain("secret-key");
    log.mockRestore();
    expect(await chat.orders()).toHaveLength(0);
    expect((await (await chat.rest("GET", "/cart")).json() as any).total).toBe(250);
    await chat.say("yes", [call("place_order"), "Ordered."]);
    expect(await chat.orders()).toHaveLength(1);
  });

  test("an error after the order says that it was placed", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const chat = await newChat();
    await previewDish(chat);
    const turn = await chat.say("yes", [call("place_order"), apiError(429)]);
    log.mockRestore();
    expect(turn.order.status).toBe("PLACED");
    expect(turn.parts.at(-1)).toEqual({ type: "text", text: "Your order is placed." });
    expect(await chat.orders()).toHaveLength(1);
  });

  test("an error after a cart change still shows the order to confirm", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const chat = await newChat();
    const turn = await chat.say("paneer", [call("add_to_cart", { dish_id: "paneer", quantity: 1 }), apiError(429)]);
    log.mockRestore();
    expect(turn.error).toBeUndefined();
    expect(turn.preview.preview.cart.total).toBe(250);
    expect((turn.parts.at(-1) as any).text).toContain("cut off");
  });

  test("an error after a cancellation says that it is cancelled", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const chat = await newChat();
    await previewDish(chat);
    await chat.say("yes", [call("place_order"), "Ordered."]);
    const turn = await chat.say("cancel it", [call("cancel_order"), apiError(429)]);
    log.mockRestore();
    expect(turn.parts.at(-1)).toEqual({ type: "text", text: "This order is cancelled." });
  });

  test("the spare model takes over when the first is out of quota", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = (error: Error) => new MockLanguageModelV4({ doStream: async () => { throw error; } });
    const answer = async (error: Error) => {
      script = ["From the spare."];
      return streamText({ model: withSpare(first(error), model), prompt: "hi", maxRetries: 0, onError: () => {} }).text;
    };
    expect(await answer(apiError(429))).toBe("From the spare.");
    expect(await answer(apiError(503))).toBe("From the spare.");
    await expect(answer(apiError(403))).rejects.toThrow();
    warn.mockRestore();
  });

  test("silence after the tools is replaced by a plain sentence", async () => {
    const chat = await newChat();
    const turn = await chat.say("paneer", [call("add_to_cart", { dish_id: "paneer", quantity: 1 }), "EMPTY"]);
    expect(turn.error).toBeUndefined();
    expect((turn.parts.at(-1) as any).text).toContain("check the order");
  });

  test("a model that never stops is cut off after 10 steps", async () => {
    const chat = await newChat();
    await chat.say("loop", Array.from({ length: 15 }, () => call("view_cart")));
    expect(requests).toHaveLength(10);
  });
});

describe("the chat", () => {
  test("only one answer at a time, and Stop works", async () => {
    const chat = await newChat();
    const slow = chat.say("hello", ["HANG"]);
    await vi.waitFor(() => expect(requests).toHaveLength(1), { timeout: 5000 });
    expect((await chat.chat()).conversation.busy).toBe(true);
    expect((await chat.rest("POST", `/genie/conversations/${chat.id}/messages`, { text: "and?" })).status).toBe(409);
    await chat.rest("POST", `/genie/conversations/${chat.id}/stop`);
    expect((await slow).error).toBe("STOPPED");
    expect((await chat.say("hi", ["Hello!"])).text).toBe("Hello!");
  });

  test("Stop works when it reaches another server, and only for the own chat", async () => {
    const other = createApp(shop.context, { secureCookies: false, evalTokens: true, model }).listen(0);
    await new Promise((resolve) => other.once("listening", resolve));
    const address = `http://127.0.0.1:${(other.address() as AddressInfo).port}/api`;
    const [chat, stranger] = [await newChat(), await newChat()];
    const slow = chat.say("hello", ["HANG"]);
    await vi.waitFor(() => expect(requests).toHaveLength(1), { timeout: 5000 });
    const stop = (token: string) => fetch(`${address}/genie/conversations/${chat.id}/stop`, {
      method: "POST", headers: { Authorization: `Bearer ${token}` } });
    await stop(stranger.token);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect((await chat.chat()).conversation.busy).toBe(true);
    await stop(chat.token);
    expect((await slow).error).toBe("STOPPED");
    other.close();
  });

  test("an answer is stored when the visitor leaves", async () => {
    const chat = await newChat();
    script = [call("view_cart"), "Your cart is empty."];
    const leave = new AbortController();
    const response = await fetch(`${base}/genie/conversations/${chat.id}/messages`, {
      method: "POST", signal: leave.signal, body: JSON.stringify({ text: "what is in my cart?" }),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${chat.token}` },
    });
    expect(response.status).toBe(200);
    leave.abort();
    await vi.waitFor(async () => {
      const { conversation } = await chat.chat();
      expect(conversation.busy).toBe(false);
      expect(JSON.stringify(conversation.messages.at(-1).parts)).toContain("Your cart is empty.");
    }, { timeout: 5000 });
  });

  test("belongs to one user", async () => {
    const [one, two] = [await newChat(), await newChat()];
    await one.say("my secret plan", ["Noted."]);
    expect((await two.rest("POST", `/genie/conversations/${one.id}/messages`, { text: "hi" })).status).toBe(404);
    expect(JSON.stringify(await two.chat())).not.toContain("secret plan");
    const anonymous = await fetch(`${base}/genie`);
    expect(anonymous.status).toBe(401);
  });

  test("checks length and amount of messages", async () => {
    const chat = await newChat();
    const send = (text: string) => chat.rest("POST", `/genie/conversations/${chat.id}/messages`, { text });
    expect((await send("x".repeat(1001))).status).toBe(400);
    expect((await send("  ")).status).toBe(400);
    for (let i = 0; i < 30; i++) await chat.say("hi", ["Hello!"]);
    expect((await send("hi")).status).toBe(429);
    shop.wait(601);
    expect((await chat.say("hi", ["Hello!"])).text).toBe("Hello!");
  });

  test("after one question the next answer has to act", async () => {
    const chat = await newChat();
    await chat.say("I'm hungry", ["Spicy or mild?"]);
    await chat.say("spicy", [call("search_restaurants", { min_spice: 3 }), "Try this."]);
    expect(requests[1].toolChoice).toEqual({ type: "required" });
    expect(JSON.stringify(requests[1].prompt)).toContain("do not ask again");
    await chat.say("thanks", ["You're welcome."]);
    expect(requests.at(-1).toolChoice).toEqual({ type: "auto" });
  });

  test("the token for an answer is removed, and history is kept short", async () => {
    const chat = await newChat();
    for (let i = 0; i < 12; i++) await chat.say(`message ${i}`, [call("view_cart"), `answer ${i}`]);
    const { rows } = await shop.context.db.query("SELECT 1 FROM tokens WHERE user_id = $1 AND kind = 'genie'", [chat.userId]);
    expect(rows).toEqual([]);
    const prompt = requests.at(-2).prompt;
    expect(prompt.length).toBeLessThan(25);
    expect(JSON.stringify(prompt)).not.toContain("message 2");
    expect((await chat.chat()).conversation.messages).toHaveLength(24);
  });

  test("the usual comes from past orders and still follows the rules", async () => {
    const chat = await newChat();
    await previewDish(chat);
    await chat.say("yes", [call("place_order"), "Ordered."]);
    expect((await chat.chat()).usual).toMatchObject({
      restaurant_name: "Alpha", orders: 1, dishes: [{ dish_id: "paneer", name: "Paneer Tikka", times_ordered: 1 }],
    });
    await chat.say("I'm allergic to dairy", ["Noted."]);
    expect(JSON.stringify(requests.at(-1).prompt)).toContain('\\"past_orders\\":null');
    expect((await chat.chat()).budget).toBeNull();
    await chat.rest("PATCH", "/profile", { allergens: ["milk"], budget: 100 });
    expect(await chat.chat()).toMatchObject({ usual: null, budget: 100 });
  });

  test("order updates are pushed until the order is finished", async () => {
    const chat = await newChat();
    await previewDish(chat);
    const { order } = await chat.say("yes", [call("place_order"), "Ordered."]);
    const stream = chat.rest("GET", `/orders/${order.id}/events`).then((response) => response.text());
    await new Promise((resolve) => setTimeout(resolve, 300));
    await chat.rest("POST", `/orders/${order.id}/cancel`);
    const statuses = (await stream).split("\n\n").filter(Boolean).map((line) => JSON.parse(line.slice(6)).status);
    expect(statuses).toEqual(["PLACED", "CANCELLED"]);
  });
});

describe("requests Genie cannot simply fill", () => {
  test("a request that names no food gets a question and no tools", async () => {
    const chat = await newChat();
    await chat.say("get me something good", ["What are you in the mood for?"]);
    expect(requests[0].toolChoice).toEqual({ type: "none" });
    expect(JSON.stringify(requests[0].prompt)).toContain("does not say what food they want");
    // The answer to the question is acted on, and later messages are normal.
    await chat.say("curry", [call("search_restaurants", { text: "curry" }), "Chicken Curry for 300?"]);
    expect(requests[1].toolChoice).toEqual({ type: "required" });
    await chat.say("ok get me that one", ["Added."]);
    expect(requests.at(-1).toolChoice).not.toEqual({ type: "none" });
  });
  test("a missing dish is not replaced before the user agrees", async () => {
    const chat = await newChat();
    const turn = await chat.say("order 2 paneer biryanis", [
      call("search_restaurants", { text: "paneer biryani" }), call("search_restaurants", { text: "paneer" }),
      call("add_to_cart", { dish_id: "paneer", quantity: 2 }), "There is no paneer biryani in Pune. Paneer Tikka for 250 instead?"]);
    expect(turn.tools[0].output.no_match.code).toBe("NOT_SOLD_HERE");
    expect(codeOf(turn, "add_to_cart")).toBe("ASK_FIRST");
    expect(turn.preview).toBeUndefined();
    const next = await chat.say("yes, the tikka", [call("add_to_cart", { dish_id: "paneer", quantity: 2 }), "Shall I order it?"]);
    expect(next.preview.preview.cart.total).toBe(500);
  });
  test("food that is not there is not suggested, and the next turn knows it", async () => {
    const chat = await newChat();
    const turn = await chat.say("sushi please", [call("search_restaurants", { text: "sushi" }), "No sushi here. Would you like Italian?"]);
    expect(turn.tools[0].output.note).toContain("it must be one of these");
    expect(turn.text).toContain("No sushi here. I can offer ");
    expect(turn.text).not.toContain("Italian");
    await chat.say("hm", ["Take your time."]);
    expect(JSON.stringify(requests.at(-1).prompt)).toContain("I can offer ");
    expect(JSON.stringify(requests.at(-1).prompt)).not.toContain("Would you like Italian");
  });
  test("the model is told the exact dish to name when it asks for the yes", async () => {
    const chat = await newChat();
    const turn = await chat.say("paneer tikka", [call("add_to_cart", { dish_id: "paneer", quantity: 2 }), call("preview_order"), "EMPTY"]);
    expect(turn.tools.at(-1).output.note).toContain("2 × Paneer Tikka");
    expect(turn.parts.at(-1)).toMatchObject({ type: "text", text: "Please check the order and confirm it: 2 × Paneer Tikka." });
  });
  test("several dishes in one message are not a missing dish", async () => {
    const chat = await newChat();
    const turn = await chat.say("paneer tikka and an idli", [
      call("search_restaurants", { text: "paneer tikka idli" }), call("search_restaurants", { text: "paneer tikka" }),
      call("add_to_cart", { dish_id: "paneer", quantity: 1 }), "Shall I order it?"]);
    expect(turn.tools[0].output.note).toContain("search for each one separately");
    expect(turn.preview).toBeDefined();
  });
  test("with only a diet or allergy the model is told to name dishes", async () => {
    const turn = await (await newChat()).say("jain and gluten free", [call("search_restaurants"), "Jain Dal for 100."]);
    expect(turn.tools[0].output.note).toContain("Name 2 or 3 of these dishes");
  });
  test.each([
    ["something nice", true], ["I'm hungry", true], ["get me anything", true], ["make it two", true], ["surprise me", false],
    ["a light dinner", false], ["show me restaurants", false], ["something under 200", false], ["something vegan", false],
    ["something spicy", false], ["idli", false], ["the usual", false], ["yes", false], ["🍕", false],
  ])("%s names no food: %s", (text, vague) => expect(isVague(text)).toBe(vague));
});

test("without a model the chat says it is switched off", async () => {
  const server = createApp(shop.context).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/genie`;
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${await createEvalUser(shop.context, { diet: "veg", allergens: [], city: "Pune", budget: null })}`,
  };
  expect(await (await fetch(url, { headers })).json()).toMatchObject({ ready: false });
  const answer = await fetch(`${url}/conversations/x/messages`, { method: "POST", headers, body: '{"text":"hi"}' });
  expect(answer.status).toBe(503);
  server.close();
});
