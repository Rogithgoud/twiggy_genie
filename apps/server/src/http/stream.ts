import type { Response } from "express";

/** Sends events as they happen. no-transform keeps proxies from holding them back. */
export function openStream(res: Response): (event: unknown) => void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no",
  });
  return (event) => {
    if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
}
