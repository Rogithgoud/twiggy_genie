import express, { type Express } from "express";
import { getDatabaseState } from "./db.js";
import type { Context } from "./domain/context.js";
import { AppError } from "./errors.js";
import type { LanguageModel } from "ai";
import { createGenieRoutes } from "./genie/routes.js";
import { handleErrors, notFound } from "./http/errors.js";
import { createRoutes, type RouteOptions } from "./http/routes.js";
import { createMcpEndpoint } from "./mcp/endpoint.js";

export type AppOptions = RouteOptions & {
  allowedHosts?: string[];
  /** The model behind Genie. Without it the chat says it is switched off. */
  model?: LanguageModel;
};

/** Without a context (no database) only the health check works. */
export function createApp(
  context?: Context,
  options: AppOptions = { secureCookies: false, evalTokens: true },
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
    app.use("/api/genie", createGenieRoutes(context, options.model));
    app.use("/api", createRoutes(context, options));
    app.all("/mcp", createMcpEndpoint(context, options.allowedHosts ?? []));
  } else {
    app.use(["/api", "/mcp"], () => {
      throw new AppError(503, "DATABASE_UNAVAILABLE", "The server has no database. Set DATABASE_URL.");
    });
  }
  app.use(notFound);
  app.use(handleErrors);
  return app;
}
