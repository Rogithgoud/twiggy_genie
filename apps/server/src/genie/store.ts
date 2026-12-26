import type { ModelMessage } from "ai";
import type { Context } from "../domain/context.js";
import type { Queryable } from "../db.js";
import { AppError } from "../errors.js";
import { NO_LIMITS, type Limits } from "./limits.js";
import type { Part } from "./parts.js";

export type ChatState = {
  limits: Limits;
  /** The preview a yes would confirm. latest: nothing was said after it. */
  preview: { confirmation_id: string; latest: boolean } | null;
  /** The last answer was a clarifying question, so the next one must act. */
  asked: boolean;
  /** The last answer had a question in it, so "that one" may refer to it. */
  open_question?: boolean;
  /** The user was just asked whether to drop a cart from another restaurant. */
  may_replace?: boolean;
};
export type ChatMessage = { id: string; role: "user" | "assistant"; parts: Part[]; at: string };
export type Conversation = { id: string; limits: Limits; busy: boolean; preview_id: string | null; messages: ChatMessage[] };

export const TURN_SECONDS = 100;
const MESSAGES_PER_10_MINUTES = 30;
const HISTORY = 16; // messages the model gets; older ones are left out
const FULL_HISTORY = 4; // of these, how many keep their tool calls and results

const json = (value: unknown) => JSON.stringify(value);
const notFound = () => new AppError(404, "CONVERSATION_NOT_FOUND", "There is no such chat.");

export async function createConversation({ db, now }: Context, userId: string): Promise<string> {
  const state: ChatState = { limits: NO_LIMITS, preview: null, asked: false };
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO conversations (user_id, created_at, state) VALUES ($1, $2, $3::jsonb) RETURNING id",
    [userId, now(), json(state)],
  );
  return rows[0]!.id;
}

/** The newest chat with everything the page shows, or null. */
export async function latestConversation({ db, now }: Context, userId: string): Promise<Conversation | null> {
  const { rows } = await db.query<{ id: string; state: ChatState; busy_until: Date | null }>(
    "SELECT id, state, busy_until FROM conversations WHERE user_id = $1 ORDER BY created_at DESC, id LIMIT 1", [userId]);
  const chat = rows[0];
  if (!chat) return null;
  const messages = await db.query<Omit<ChatMessage, "at"> & { at: Date }>(
    `SELECT * FROM (SELECT id::text, role, parts, at FROM chat_messages WHERE conversation_id = $1
       ORDER BY chat_messages.id DESC LIMIT 100) m ORDER BY m.id::bigint`,
    [chat.id],
  );
  return {
    id: chat.id,
    limits: chat.state.limits,
    busy: chat.busy_until !== null && chat.busy_until > now(),
    preview_id: chat.state.preview?.confirmation_id ?? null,
    messages: messages.rows.map((message) => ({ ...message, at: message.at.toISOString() })),
  };
}

const textOf = (parts: Part[]) => parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n").trim();

/** Starts a turn: checks the limits, stores the message, and locks the chat until endTurn. */
export async function beginTurn(
  { db, now }: Context, userId: string, conversationId: string, text: string,
): Promise<{ state: ChatState; history: ModelMessage[]; recentText: string }> {
  return db.transaction(async (tx) => {
    const at = now();
    const { rows } = await tx.query<{ state: ChatState; busy: boolean }>(
      `SELECT state, coalesce(busy_until > $3, false) AS busy FROM conversations
       WHERE id::text = $1 AND user_id = $2 FOR UPDATE`,
      [conversationId, userId, at],
    );
    if (!rows[0]) throw notFound();
    if (rows[0].busy) throw new AppError(409, "GENIE_BUSY", "Genie is still answering your last message.");
    const recent = await tx.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM chat_messages m JOIN conversations c ON c.id = m.conversation_id
       WHERE c.user_id = $1 AND m.role = 'user' AND m.at > $2`,
      [userId, new Date(at.getTime() - 600_000)],
    );
    if (recent.rows[0]!.count >= MESSAGES_PER_10_MINUTES) {
      throw new AppError(429, "TOO_MANY_MESSAGES", "That is a lot of messages. Please wait a few minutes.");
    }

    const past = await tx.query<{ role: string; parts: Part[]; model_messages: ModelMessage[] }>(
      "SELECT role, parts, model_messages FROM chat_messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT $2",
      [conversationId, HISTORY],
    );
    const history = past.rows.reverse().flatMap((message, index, all): ModelMessage[] => {
      if (index >= all.length - FULL_HISTORY) return message.model_messages;
      const said = textOf(message.parts);
      return said ? [{ role: message.role as "user" | "assistant", content: said }] : [];
    });
    // The model's history must start with the user.
    while (history.length > 0 && history[0]!.role !== "user") history.shift();

    await addMessage(tx, conversationId, "user", [{ type: "text", text }], [{ role: "user", content: text }], at);
    await tx.query("UPDATE conversations SET busy_until = $2, stop_requested = false WHERE id = $1", [
      conversationId, new Date(at.getTime() + (TURN_SECONDS + 20) * 1000)]);
    const before = past.rows.filter((message) => message.role === "user").at(-1);
    return { state: rows[0].state, history, recentText: `${before ? textOf(before.parts) : ""}\n${text}` };
  });
}

const addMessage = (db: Queryable, id: string, role: string, parts: Part[], model: ModelMessage[], at: Date) =>
  db.query(
    "INSERT INTO chat_messages (conversation_id, role, parts, model_messages, at) VALUES ($1, $2, $3::jsonb, $4::jsonb, $5)",
    [id, role, json(parts), json(model), at],
  );

/** Asks for the running answer to stop, on whichever server it runs. */
export async function requestStop({ db, now }: Context, userId: string, conversationId: string): Promise<void> {
  await db.query(
    "UPDATE conversations SET stop_requested = true WHERE id::text = $1 AND user_id = $2 AND busy_until > $3",
    [conversationId, userId, now()],
  );
}

export async function stopRequested({ db }: Context, conversationId: string): Promise<boolean> {
  const { rows } = await db.query<{ stop_requested: boolean }>(
    "SELECT stop_requested FROM conversations WHERE id = $1", [conversationId]);
  return rows[0]?.stop_requested ?? false;
}

/** Stores the answer and unlocks the chat. */
export async function endTurn(
  { db, now }: Context, conversationId: string, state: ChatState, parts: Part[], model: ModelMessage[],
): Promise<void> {
  await db.transaction(async (tx) => {
    await addMessage(tx, conversationId, "assistant", parts, model, now());
    await tx.query("UPDATE conversations SET state = $2::jsonb, busy_until = NULL WHERE id = $1", [conversationId, json(state)]);
  });
}
