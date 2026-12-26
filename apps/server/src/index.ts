// Vercel looks for the server in the file that imports express, so this import has to stay.
import type { Express } from "express";
import { createApp } from "./create-app.js";
import { allowedHosts, loadConfig } from "./config.js";
import { applySchema, createDb, createPool } from "./db.js";
import type { Context } from "./domain/context.js";
import { startSimulator } from "./domain/orders.js";
import { createGeminiModel } from "./genie/model.js";

const config = loadConfig();
// On Vercel many copies of this server start and stop at any time. They create no tables
// (npm run db:seed did) and run no timer (orders catch up when they are read).
const onVercel = config.VERCEL !== undefined;
let context: Context | undefined;

if (config.DATABASE_URL) {
  const pool = createPool(config.DATABASE_URL);
  context = { db: createDb(pool), now: () => new Date(), orderSpeed: config.ORDER_SPEED, openingHours: config.OPENING_HOURS };
  if (!onVercel) {
    try {
      await applySchema(pool);
    } catch (error) {
      // Keep running: the health check reports the problem.
      console.error(`Could not prepare the database: ${error instanceof Error ? error.message : error}`);
    }
    startSimulator(context);
  }
} else {
  console.log("DATABASE_URL is not set, starting without a database");
}

const app: Express = createApp(context, {
  secureCookies: onVercel || config.NODE_ENV === "production",
  evalTokens: config.EVAL_TOKENS === "on",
  allowedHosts: allowedHosts(config),
  // Vercel overwrites this header, so a visitor cannot choose it. Anywhere else they could.
  ...(onVercel ? { addressHeader: "x-vercel-forwarded-for" } : {}),
  ...(config.GEMINI_API_KEY
    ? { model: createGeminiModel(config.GEMINI_API_KEY, config.GEMINI_MODEL, config.GEMINI_SPARE_MODEL) }
    : {}),
});
if (!onVercel) {
  app.listen(config.PORT, (error?: Error) => {
    if (error) throw error;
    console.log(`Server listening on http://localhost:${config.PORT}`);
  });
}

/** Vercel imports this file and passes every request to the app. */
export default app;
