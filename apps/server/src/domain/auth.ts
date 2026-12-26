import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Queryable } from "../db.js";
import { AppError } from "../errors.js";
import { lockCart } from "./cart-lock.js";
import type { Context } from "./context.js";
import { cleanProfile, saveProfile, type Profile, type ProfileInput } from "./profile.js";

export type TokenKind = "session" | "mcp" | "eval" | "genie";

const HOUR = 3_600_000;
export const TOKEN_LIFETIME_MS: Record<TokenKind, number> = {
  session: 30 * 24 * HOUR,
  mcp: 30 * 24 * HOUR,
  eval: 24 * HOUR,
  genie: HOUR / 12, // one answer; it is removed as soon as the answer is done
};

const derive = promisify(scrypt) as (
  password: string, salt: Buffer, length: number, options: object,
) => Promise<Buffer>;
const SCRYPT = { N: 16384, r: 8, p: 5 };

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, 32, SCRYPT);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [salt = "", hash = ""] = stored.split(":");
  const expected = Buffer.from(hash, "hex");
  const actual = await derive(password, Buffer.from(salt, "hex"), 32, SCRYPT);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// Compared against when the email is unknown, so both cases take equally long.
const decoyHash = hashPassword(randomBytes(16).toString("hex"));

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function issueToken(
  db: Queryable, now: Date, userId: string, kind: TokenKind,
): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO tokens (hash, user_id, kind, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)", [
    hashToken(token), userId, kind, now, new Date(now.getTime() + TOKEN_LIFETIME_MS[kind]),
  ]);
  return token;
}

async function createUser(
  tx: Queryable, kind: "person" | "eval", profile: Profile, email: string | null, passwordHash: string | null,
): Promise<string | null> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO users (kind, email, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING RETURNING id`,
    [kind, email, passwordHash],
  );
  const id = rows[0]?.id;
  if (!id) return null;
  await saveProfile(tx, id, profile);
  await tx.query("INSERT INTO carts (user_id) VALUES ($1)", [id]);
  return id;
}

const cleanEmail = (email: string) => email.trim().toLowerCase();

export async function signUp(
  { db, now }: Context,
  input: { email: string; password: string; profile: ProfileInput },
): Promise<string> {
  const profile = cleanProfile(input.profile);
  const passwordHash = await hashPassword(input.password);
  return db.transaction(async (tx) => {
    const userId = await createUser(tx, "person", profile, cleanEmail(input.email), passwordHash);
    if (!userId) throw new AppError(409, "EMAIL_TAKEN", "There is already an account with that email.");
    return issueToken(tx, now(), userId, "session");
  });
}

export async function logIn(
  { db, now }: Context,
  input: { email: string; password: string },
): Promise<string> {
  const { rows } = await db.query<{ id: string; password_hash: string }>(
    "SELECT id, password_hash FROM users WHERE email = $1 AND kind = 'person'",
    [cleanEmail(input.email)],
  );
  const user = rows[0];
  const matches = await passwordMatches(input.password, user?.password_hash ?? (await decoyHash));
  if (!user || !matches) {
    throw new AppError(401, "WRONG_LOGIN", "The email or password is wrong.");
  }
  return issueToken(db, now(), user.id, "session");
}

export async function removeToken({ db }: Context, token: string): Promise<void> {
  await db.query("DELETE FROM tokens WHERE hash = $1", [hashToken(token)]);
}

/** Who a token belongs to, or null when it is unknown, expired or of another kind. */
export async function findToken(
  { db, now }: Context, token: string, kinds: TokenKind[],
): Promise<{ userId: string; expiresAt: Date } | null> {
  const { rows } = await db.query<{ user_id: string; expires_at: Date }>(
    "SELECT user_id, expires_at FROM tokens WHERE hash = $1 AND expires_at > $2 AND kind = ANY($3::text[])",
    [hashToken(token), now(), kinds],
  );
  return rows[0] ? { userId: rows[0].user_id, expiresAt: rows[0].expires_at } : null;
}

export const MAX_ASSISTANT_TOKENS = 10;

export type AssistantToken = { id: string; created_at: string; expires_at: string };

/** The user's tokens for AI assistants. The tokens themselves are not stored. */
export async function listAssistantTokens({ db, now }: Context, userId: string): Promise<AssistantToken[]> {
  const { rows } = await db.query<{ id: string; created_at: Date; expires_at: Date }>(
    `SELECT id, created_at, expires_at FROM tokens
     WHERE user_id = $1 AND kind = 'mcp' AND expires_at > $2 ORDER BY created_at DESC, id`,
    [userId, now()],
  );
  return rows.map((row) => ({
    id: row.id, created_at: row.created_at.toISOString(), expires_at: row.expires_at.toISOString(),
  }));
}

export async function createAssistantToken(context: Context, userId: string): Promise<string> {
  return context.db.transaction(async (tx) => {
    await lockCart(tx, userId); // so that parallel requests cannot pass the limit
    const { rows } = await tx.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM tokens WHERE user_id = $1 AND kind = 'mcp' AND expires_at > $2",
      [userId, context.now()],
    );
    if (rows[0]!.count >= MAX_ASSISTANT_TOKENS) {
      throw new AppError(409, "TOO_MANY_TOKENS", `You can have at most ${MAX_ASSISTANT_TOKENS} tokens. Remove one first.`);
    }
    return issueToken(tx, context.now(), userId, "mcp");
  });
}

export async function revokeAssistantToken({ db }: Context, userId: string, id: string): Promise<void> {
  const { rows } = await db.query(
    "DELETE FROM tokens WHERE id::text = $1 AND user_id = $2 AND kind = 'mcp' RETURNING id", [id, userId]);
  if (rows.length === 0) throw new AppError(404, "TOKEN_NOT_FOUND", "There is no such token.");
}

/** Makes a fresh test user, so that test runs never share a cart or orders. */
export async function createEvalUser(
  { db, now }: Context,
  input: Pick<ProfileInput, "diet" | "allergens" | "city" | "budget">,
): Promise<string> {
  const profile = cleanProfile(input);
  return db.transaction(async (tx) => {
    // Test users cannot type an address, and an order needs one.
    const address = `Test address, ${profile.city}`;
    const userId = await createUser(tx, "eval", { ...profile, address }, null, null);
    return issueToken(tx, now(), userId!, "eval");
  });
}

export async function getEmail({ db }: Context, userId: string): Promise<string | null> {
  const { rows } = await db.query<{ email: string | null }>("SELECT email FROM users WHERE id = $1", [userId]);
  return rows[0]?.email ?? null;
}
