import express, { type Express } from "express";
import { getDatabaseState } from "./db.js";
import type { Context } from "./domain/context.js";
import { AppError } from "./errors.js";
import { handleErrors, notFound } from "./http/errors.js";
import { createRoutes, type RouteOptions } from "./http/routes.js";

/** Without a context (no database) only the health check works. */
export function createApp(
  context?: Context,
  options: RouteOptions = { secureCookies: false, evalTokens: true },
): Express {
  const app = express();
  app.disable("x-powered-by");
  // The web app runs on the same machine and passes the visitor's address on.
  app.set("trust proxy", "loopback");
  app.use(express.json({ limit: "20kb" }));

  app.get("/api/health", async (_req, res) => {
    res.json({ ok: true, database: await getDatabaseState(context?.db) });
  });

  if (context) {
    app.use("/api", createRoutes(context, options));
  } else {
    app.use("/api", () => {
      throw new AppError(503, "DATABASE_UNAVAILABLE", "The server has no database. Set DATABASE_URL.");
    });
  }
  app.use(notFound);
  app.use(handleErrors);
  return app;
}
