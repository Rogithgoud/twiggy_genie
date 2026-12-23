import type { Request, RequestHandler, Response } from "express";
import { findUserByToken, TOKEN_LIFETIME_MS } from "../domain/auth.js";
import type { Context } from "../domain/context.js";
import { AppError } from "../errors.js";

const COOKIE = "twiggy_session";

/** Apps send "Authorization: Bearer <token>"; the website uses a cookie. */
export function readToken(req: Request): string | null {
  const bearer = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "");
  if (bearer) return bearer[1]!;
  const cookie = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.cookie ?? "");
  return cookie ? cookie[1]! : null;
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

/** Lets only signed-in users through and puts their id in res.locals. */
export function requireUser(context: Context): RequestHandler {
  return async (req, res, next) => {
    const token = readToken(req);
    const userId = token && (await findUserByToken(context, token));
    if (!userId) throw new AppError(401, "NOT_SIGNED_IN", "Please log in first.");
    res.locals.userId = userId;
    next();
  };
}

export const userIdOf = (res: Response): string => res.locals.userId as string;
