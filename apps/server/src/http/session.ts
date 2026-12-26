import type { Request, RequestHandler, Response } from "express";
import { findToken, TOKEN_LIFETIME_MS } from "../domain/auth.js";
import type { Context } from "../domain/context.js";
import { AppError } from "../errors.js";

const COOKIE = "twiggy_session";

export function readCookie(req: Request, name: string): string | null {
  return new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie ?? "")?.[1] ?? null;
}

/** Apps send "Authorization: Bearer <token>"; the website uses a cookie. */
export function readToken(req: Request): string | null {
  const bearer = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "");
  return bearer ? bearer[1]! : readCookie(req, COOKIE);
}

/** Browser code cannot read the cookie, and other sites cannot post with it. */
export function setSessionCookie(res: Response, token: string, secure: boolean): void {
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: TOKEN_LIFETIME_MS.session,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(COOKIE, { path: "/" });
}

/**
 * Lets only signed-in users through and puts their id in res.locals. A token
 * made for an AI assistant works at /mcp only, so it cannot change the account.
 */
export function requireUser(context: Context): RequestHandler {
  return async (req, res, next) => {
    const token = readToken(req);
    const found = token && (await findToken(context, token, ["session", "eval"]));
    if (!found) throw new AppError(401, "NOT_SIGNED_IN", "Please log in first.");
    res.locals.userId = found.userId;
    next();
  };
}

export const userIdOf = (res: Response): string => res.locals.userId as string;
