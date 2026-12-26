import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import {
  APICallError, isStepCount, jsonSchema, RetryError, streamText, tool, type JSONSchema7, type LanguageModel, type ModelMessage, type ToolSet,
} from "ai";
import { issueToken, removeToken } from "../domain/auth.js";
import type { Context } from "../domain/context.js";
import { getProfile } from "../domain/profile.js";
import { getUsual } from "../domain/usual.js";
import type { McpFetch } from "../mcp/endpoint.js";
import { Gate } from "./gate.js";
import { addLimits, isVague, readLimits } from "./limits.js";
import type { Emit, Part } from "./parts.js";
import { writeInstructions } from "./prompt.js";
import { beginTurn, endTurn, TURN_SECONDS, type ChatState } from "./store.js";

const MAX_STEPS = 10;

export type TurnInput = {
  context: Context;
  model: LanguageModel;
  /** Reaches this server's own /mcp. */
  mcpFetch: McpFetch;
  userId: string;
  conversationId: string;
  text: string;
  /** Set when the Confirm button was pressed instead of typing yes. */
  confirmationId: string | null;
  /** Fires when the user presses Stop. */
  stop: AbortSignal;
};

/**
 * One message and its answer. Throws only before the answer starts (chat not
 * found, busy, too many messages); later problems become a part of the answer.
 */
export async function startTurn(input: TurnInput): Promise<(emit: Emit) => Promise<void>> {
  const { context, userId, conversationId, text } = input;
  const { state, history, recentText } = await beginTurn(context, userId, conversationId, text);
  return (emit) => answer(input, state, history, recentText, emit);
}

async function answer(input: TurnInput, state: ChatState, history: ModelMessage[], recentText: string, emit: Emit): Promise<void> {
  const { context, model, mcpFetch, userId, conversationId, text, confirmationId, stop } = input;
  const parts: Part[] = [];
  let modelMessages: ModelMessage[] = [];
  let gate: Gate | undefined;
  let token: string | undefined;
  const mcp = new Client({ name: "genie", version: "0.1.0" });
  const show = (part: Part) => {
    parts.push(part);
    emit({ type: "part", part });
  };
  const say = (text: string) => {
    show({ type: "text", text });
    modelMessages.push({ role: "assistant", content: text });
  };
  // Tool parts arrive twice, running and finished; keep the finished one.
  const record: Emit = (event) => {
    if (event.type === "part" && !(event.part.type === "tool" && event.part.status === "running")) parts.push(event.part);
    emit(event);
  };

  const write = (text: string) => {
    const last = parts.at(-1);
    if (last?.type === "text") last.text += text;
    else parts.push({ type: "text", text });
    emit({ type: "text", delta: text });
  };
  // After a search without a match the text waits until its suggestions are checked.
  let held = "";
  const corrections = new Map<string, string>();
  const release = async () => {
    if (!held) return;
    const { rows } = await context.db.query<{ cuisine: string }>("SELECT DISTINCT cuisine FROM dishes");
    const text = gate!.checkOffer(held, rows.map((row) => row.cuisine));
    if (text !== held) corrections.set(held, text);
    held = "";
    if (text) write(text);
  };

  let failure: Part | null = null;
  try {
    state.limits = addLimits(state.limits, readLimits(text));
    emit({ type: "limits", limits: state.limits });

    token = await issueToken(context.db, context.now(), userId, "genie");
    await mcp.connect(new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      fetch: mcpFetch,
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }));
    gate = new Gate(mcp, state, { text, recentText, confirmationId }, record);
    const cart = await gate.readCart();
    if (gate.buttonPressed) {
      // The button is a yes to exactly one order, so there is nothing for the
      // model to decide. This also works when the AI limit is used up.
      await gate.call("place_order", {});
    } else {
      const result = await askModel(input, { gate, mcp, cart, state, history });
      for await (const part of result.stream) {
        if (part.type === "text-delta") {
          if (gate.mayOffer) held += part.text;
          else if (part.text) write(part.text);
          continue;
        }
        await release();
        if (part.type === "error") {
          throw part.error;
        } else if (part.type === "abort") {
          throw stop.aborted ? new Stopped() : new DOMException("Timed out", "TimeoutError");
        } else if (part.type === "finish" && part.finishReason === "content-filter") {
          failure = errorPart("BLOCKED", "Genie could not answer that. Please say it in another way.");
        }
      }
      // The next turn has to start from what the user really read.
      modelMessages = (await result.responseMessages).map((message) => (message.role !== "assistant" ? message : {
        ...message,
        content: typeof message.content === "string"
          ? corrections.get(message.content) ?? message.content
          : message.content.map((one) => (one.type === "text" ? { ...one, text: corrections.get(one.text) ?? one.text } : one)),
      }));
    }
    await gate.previewIfNeeded();
    if (!failure && !parts.some((part) => part.type === "text" && part.text.trim())) {
      const said = gate.closing ?? (gate.buttonPressed ? "The order was not placed. Please look at the details above." : null);
      if (said) say(said);
      else failure = errorPart("EMPTY", "Genie gave no answer. Please try again.");
    }
  } catch (error) {
    failure = describeFailure(error, stop.aborted, gate?.orderPlaced ?? false);
    await gate?.settled(); // a running order finishes, and its card is stored
    if (gate && !stop.aborted) {
      await gate.previewIfNeeded().catch(() => {});
      // Changing the cart takes several steps, so it may be half done.
      const said = gate.cartChanged && !gate.orderPlaced
        ? "I was cut off, so the cart may not have everything you asked for. Please check it before you confirm."
        : gate.closing;
      if (said) {
        // The card is there and only the last sentence is missing.
        failure = null;
        modelMessages = [];
        say(said);
      }
    }
  }

  if (failure) {
    show(failure);
    // What the tools did still counts next time, also when the answer broke off.
    const done = parts.flatMap((part) => (part.type === "tool" && part.status === "done" ? [part.label] : []));
    modelMessages = [{
      role: "assistant",
      content: `My answer was interrupted.${done.length > 0 ? ` Done before that: ${done.join("; ")}.` : " Nothing was done."}`,
    }];
  } else {
    const said = parts.some((part) => part.type === "text" && part.text.includes("?"));
    state.open_question = said;
    const acted = parts.some((part) => part.type === "tool");
    // With an order waiting for a yes, a question is about that order.
    state.asked = said && !acted && !state.preview;
  }
  // A typed yes only answers the message right before it. After a failure the
  // old preview is still the last thing shown, so "yes" may be tried again.
  if (state.preview && !gate?.previewed && !failure) state.preview.latest = false;

  try {
    await endTurn(context, conversationId, state, parts, modelMessages);
  } finally {
    await mcp.close().catch(() => {});
    if (token) await removeToken(context, token).catch(() => {});
    emit({ type: "done" });
  }
}

/** Starts the model with the tools, all of them behind the gate. */
async function askModel(
  { context, model, userId, text, stop }: TurnInput,
  { gate, mcp, cart, state, history }: {
    gate: Gate; mcp: Client; cart: Awaited<ReturnType<Gate["readCart"]>>; state: ChatState; history: ModelMessage[];
  },
) {
  const [profile, usual, { tools: list }] = await Promise.all([
    getProfile(context.db, userId),
    getUsual(context, userId, { ...(state.limits.diet ? { diet: state.limits.diet } : {}), allergens: state.limits.allergens }),
    mcp.listTools(),
  ]);

  const tools: ToolSet = Object.fromEntries(list.map(({ name, description = "", inputSchema }) => [name, tool({
    description: name === "place_order"
      ? "Place the order from the last preview. Call it only when the user's message is a clear yes to that preview. If " +
        "order_placed is false, nothing is ordered yet."
      : description,
    // The app fills in the confirmation id, so the model is not asked for one.
    inputSchema: jsonSchema<Record<string, unknown>>(
      name === "place_order" ? { type: "object", properties: {} } : (inputSchema as JSONSchema7)),
    execute: (args) => gate.call(name, args ?? {}),
  })]));

  const wasAsked = state.asked;
  // With an empty cart and no question open, "that one" or "two of it" means nothing yet.
  const mustAsk = cart.items.length === 0 && !state.preview && isVague(text) &&
    (history.length === 0 || state.open_question === false);
  return streamText({
    model,
    instructions: writeInstructions({
      now: context.now(), profile, cart, usual, state, confirmable: gate.canPlace, mustAsk,
    }),
    messages: [...history, { role: "user", content: text }],
    tools,
    temperature: 0.3,
    maxOutputTokens: 1500,
    maxRetries: 1,
    stopWhen: isStepCount(MAX_STEPS),
    timeout: { totalMs: TURN_SECONDS * 1000, firstChunkMs: 40_000 },
    abortSignal: stop,
    prepareStep: ({ stepNumber }) => {
      if (mustAsk) return { toolChoice: "none", activeTools: [] };
      // After one answered question Genie has to do something.
      if (stepNumber === 0 && wasAsked) return { toolChoice: "required", activeTools: ["search_restaurants", "get_menu", "view_cart", "track_order"] };
      return {};
    },
    onError: () => {}, // handled below; the default would print the whole request
  });
}

class Stopped extends Error {}

const errorPart = (code: string, message: string): Part => ({ type: "error", code, message });

/** Tells the user what happened. Details go to the log, without the request or the key. */
function describeFailure(error: unknown, stopped: boolean, ordered: boolean): Part {
  const outcome = ordered ? "Your order was placed before that." : "Your cart is safe and nothing was ordered.";
  if (stopped || error instanceof Stopped) return errorPart("STOPPED", `Stopped. ${outcome}`);
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  const status = APICallError.isInstance(cause) ? cause.statusCode : undefined;
  const name = cause instanceof Error ? cause.name : "unknown error";
  console.error(`Genie failed: ${name}${status ? `, Gemini answered ${status}` : ""}`);

  if (status === 429) return errorPart("QUOTA", `Genie has used up its free AI limit for now. ${outcome} Try again in a minute, or order from the Restaurants page.`);
  if (status === 401 || status === 403 || status === 400) return errorPart("SETUP", `Genie cannot reach its AI model because of a setup problem. ${outcome}`);
  if (/timeout|abort/i.test(name)) return errorPart("TIMEOUT", `Genie took too long. ${outcome} Please try again.`);
  if (status && status >= 500) return errorPart("OVERLOADED", `The AI model is overloaded. ${outcome} Please try again in a minute.`);
  return errorPart("FAILED", `Something went wrong. ${outcome} Please try again.`);
}
