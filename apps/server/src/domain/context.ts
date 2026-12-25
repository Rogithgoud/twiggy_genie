import type { Db } from "../db.js";

/** Passed to every domain function. REST routes and MCP tools share these. */
export type Context = {
  db: Db;
  /** Injected so that tests do not depend on the time of day. */
  now: () => Date;
  /** How fast demo orders move: 1 takes about two and a half minutes. */
  orderSpeed: number;
  /**
   * "shown": a restaurant is open when the dataset says is_open, and its hours are
   * only information. "enforced": it must also be within its hours.
   */
  openingHours: "shown" | "enforced";
};

/** What decides whether a restaurant is open. */
export type Clock = Pick<Context, "now" | "openingHours">;
