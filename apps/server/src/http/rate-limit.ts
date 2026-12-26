import type { Request, RequestHandler } from "express";
import { AppError } from "../errors.js";

/** Without the platform's header this is the address that opened the connection. */
function visitorAddress(req: Request): string {
  const header = req.app.get("address header") as string | undefined;
  return (header && req.get(header)) || req.ip || "unknown";
}

/**
 * Allows a number of requests per address in a time window. Counts are kept in
 * memory, so they are per server process and start again after a restart. On
 * Vercel every running copy of the server counts for itself.
 */
export function rateLimit(max: number, windowMinutes: number): RequestHandler {
  const windowMs = windowMinutes * 60_000;
  let counts = new Map<string, number>();
  let windowStart = Date.now();

  return (req, res, next) => {
    const now = Date.now();
    if (now - windowStart >= windowMs) {
      counts = new Map();
      windowStart = now;
    }
    const key = visitorAddress(req);
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count <= max) return next();

    res.setHeader("Retry-After", Math.ceil((windowStart + windowMs - now) / 1000));
    next(new AppError(429, "TOO_MANY_REQUESTS", "Too many tries. Please wait a few minutes."));
  };
}
