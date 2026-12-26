import type { Response } from "express";
import { AppError } from "../errors.js";

/** Sends events as they happen. no-transform keeps proxies from holding them back. */
export function openStream(res: Response): (event: unknown) => void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no",
  });
  return (event) => {
    if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
}

const STREAM_MINUTES = 4;

/**
 * Sends something now and after every change, until it is finished. It looks in
 * the database, because the change may happen on another server. Vercel stops a
 * request after 5 minutes, so this ends earlier and the browser connects again.
 */
export async function streamChanges<T>(
  res: Response, read: () => Promise<T>, isFinished: (value: T) => boolean, whenGone?: unknown,
): Promise<void> {
  let value = await read(); // an error here is still a normal error answer
  const send = openStream(res);
  send(value);
  let sent = JSON.stringify(value);
  const until = Date.now() + STREAM_MINUTES * 60_000;
  while (!isFinished(value) && !res.destroyed && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    try {
      value = await read();
    } catch (error) {
      // A database hiccup only ends the stream, and the browser connects again.
      if (whenGone && error instanceof AppError) send(whenGone);
      break;
    }
    const text = JSON.stringify(value);
    if (text !== sent) send(value);
    sent = text;
  }
  res.end();
}
