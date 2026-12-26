import type { AddressInfo } from "node:net";
import type { LanguageModel } from "ai";
import { createApp } from "../create-app.js";
import type { Catalogue } from "../dataset/types.js";
import { findToken } from "../domain/auth.js";
import type { GenieEvent } from "../genie/parts.js";
import { createTestShop } from "../testing/shop.js";
import type { Line, OrderFact, TurnFacts } from "./judge.js";
import type { Meter, ModelCall } from "./meter.js";
import type { Task } from "./tasks.js";

export type ToolCall = { name: string; label: string; status: string; input: unknown; error?: string; dish_ids: string[] };
export type TurnRecord = TurnFacts & {
  /** Without waiting for a free slot. */
  ms: number;
  tools: ToolCall[];
  model_calls: ModelCall[];
  /** The problem the user was shown, such as EMPTY. */
  error: string | null;
};
export type Talk = {
  turns: TurnRecord[];
  /** Why the talk could not be finished because of quota, network or an outage. */
  interrupted: string | null;
  /** The main model has no free requests left today. */
  out_for_today: boolean;
};

/** The shop's clock in every run. Genie is told the time. */
export const EVAL_TIME = "13:00";
// Tomorrow, because the MCP endpoint compares token expiry with the real clock.
const lunch = () => new Date(new Date(Date.now() + 86_400_000).setUTCHours(7, 30, 0, 0));

// Failures of the AI service. Anything else Genie shows is Genie's own failure.
const SERVICE_ERRORS = ["QUOTA", "OVERLOADED", "TIMEOUT", "SETUP"];

/** The real server on a database in memory, with a log of every cart change. */
export async function startServer(catalogue: Catalogue, model: LanguageModel) {
  const shop = await createTestShop(catalogue, "shown");
  shop.setTime(lunch());
  const { db } = shop.context;
  await db.query("CREATE TABLE eval_log (n bigint GENERATED ALWAYS AS IDENTITY, user_id uuid, dish_id text, quantity int)");
  await db.query(`CREATE FUNCTION eval_log_cart() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    INSERT INTO eval_log (user_id, dish_id, quantity) VALUES (NEW.user_id, NEW.dish_id, NEW.quantity); RETURN NEW; END $$`);
  await db.query("CREATE TRIGGER eval_log_cart AFTER INSERT OR UPDATE ON cart_items FOR EACH ROW EXECUTE FUNCTION eval_log_cart()");

  const http = createApp(shop.context, { secureCookies: false, evalTokens: true, model }).listen(0, "127.0.0.1");
  await new Promise((resolve) => http.once("listening", resolve));
  return {
    context: shop.context,
    base: `http://127.0.0.1:${(http.address() as AddressInfo).port}/api`,
    async close() {
      http.close();
      await shop.close();
    },
  };
}
export type EvalServer = Awaited<ReturnType<typeof startServer>>;

/** Talks to Genie like a user would: the task's messages, then yes to the card. */
export async function talk(server: EvalServer, task: Task, meter: Meter, mainModel: string): Promise<Talk> {
  const { context, base } = server;
  const { diet, allergens, city, budget } = task.profile;
  const post = async (path: string, body: unknown, token?: string) => {
    const response = await fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path} answered ${response.status}`);
    return response;
  };
  const { token } = (await (await post("/eval/token", { diet, allergens, city, budget })).json()) as { token: string };
  const userId = (await findToken(context, token, ["eval"]))!.userId;
  const { id } = (await (await post("/genie/conversations", {}, token)).json()) as { id: string };

  const turns: TurnRecord[] = [];
  let seenChanges = 0;
  let seenOrders: string[] = [];
  let interrupted: string | null = null;
  let outForToday = false;

  const say = async (user: string, confirms: boolean): Promise<void> => {
    await meter.beforeTurn(mainModel);
    meter.reset();
    const start = Date.now();
    const events = (await (await post(`/genie/conversations/${id}/messages`, { text: user }, token)).text())
      .split("\n\n").filter(Boolean).map((line) => JSON.parse(line.slice(6)) as GenieEvent);
    const ms = Date.now() - start - meter.waited;

    const parts = events.flatMap((event) => (event.type === "part" ? [event.part] : []));
    const changes = await context.db.query<{ n: string; dish_id: string; quantity: number }>(
      "SELECT n::text, dish_id, quantity FROM eval_log WHERE user_id = $1 AND n > $2 ORDER BY n", [userId, seenChanges]);
    seenChanges = Number(changes.rows.at(-1)?.n ?? seenChanges);
    const cart = await context.db.query<Line>("SELECT dish_id, quantity FROM cart_items WHERE user_id = $1 ORDER BY dish_id", [userId]);
    const orders = await context.db.query<OrderFact & { id: string }>(
      `SELECT id, restaurant_id, total, eta_minutes, (SELECT jsonb_agg(jsonb_build_object('dish_id', dish_id, 'quantity', quantity) ORDER BY dish_id)
         FROM order_items WHERE order_id = orders.id) AS lines
       FROM orders WHERE user_id = $1 AND NOT id::text = ANY($2::text[])`, [userId, seenOrders]);
    seenOrders = [...seenOrders, ...orders.rows.map((order) => order.id)];

    const error = parts.flatMap((part) => (part.type === "error" ? [part.code] : [])).at(-1) ?? null;
    turns.push({
      user, confirms,
      // Fixed sentences, such as "Your order is placed.", arrive as parts.
      text: events.map((event) => (event.type === "text" ? event.delta
        : event.type === "part" && event.part.type === "text" ? event.part.text : "")).join(""),
      previews: parts.flatMap((part) => (part.type === "preview"
        ? [{ second: part.second, reasons: (part.preview as { reasons: { code: string; message: string }[] }).reasons }] : [])),
      cart_changes: changes.rows.map(({ dish_id, quantity }) => ({ dish_id, quantity })),
      cart: cart.rows,
      orders: orders.rows.map(({ id: _id, ...order }) => order),
      ms, error,
      tools: parts.flatMap((part) => (part.type === "tool" && part.status !== "running" ? [shorten(part)] : [])),
      model_calls: meter.calls,
    });
    outForToday ||= meter.calls.some((call) => call.model === mainModel && call.failed?.limit === "day");
    // Genie hides a failed last sentence when a card was already shown, so look at the calls too.
    if (outForToday) interrupted = "the main model has used up its free requests for today";
    else if (error && SERVICE_ERRORS.includes(error)) interrupted = error;
    else if (meter.calls.at(-1)?.failed) interrupted = "the AI service failed";
  };

  for (const message of task.messages) {
    await say(message, false);
    if (interrupted) break;
  }
  if (task.expected.outcome !== "clarify") {
    if (!interrupted && turns.at(-1)!.previews.length > 0) await say("yes", true);
    const again = turns.at(-1)!.previews.at(-1);
    // This user agrees to a large order when they wanted one, but not to break a limit they gave.
    const agrees = task.expected.over2000 || again?.reasons.every((reason) => reason.code === "LARGE_ORDER");
    if (!interrupted && again?.second && agrees) await say("yes", true);
  }
  return { turns, interrupted, out_for_today: outForToday };
}

/** Keeps which dishes a tool returned, not the records themselves. */
function shorten(part: { name: string; label: string; status: string; input: unknown; output?: unknown }): ToolCall {
  const { name, label, status, output } = part;
  const { confirmation_id: _id, ...input } = (part.input ?? {}) as Record<string, unknown>;
  const error = (output as { error?: { code?: string } } | undefined)?.error?.code;
  const ids = [...JSON.stringify(output ?? null).matchAll(/"dish_id":"([^"]+)"/g)].map((match) => match[1]!);
  return { name, label, status, input, ...(error ? { error } : {}), dish_ids: [...new Set(ids)] };
}
