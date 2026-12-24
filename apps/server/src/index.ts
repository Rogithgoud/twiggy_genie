import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { applySchema, createDb, createPool } from "./db.js";
import type { Context } from "./domain/context.js";
import { startSimulator } from "./domain/orders.js";

const config = loadConfig();
let context: Context | undefined;

if (config.DATABASE_URL) {
  const pool = createPool(config.DATABASE_URL);
  context = { db: createDb(pool), now: () => new Date(), orderSpeed: config.ORDER_SPEED };
  try {
    await applySchema(pool);
  } catch (error) {
    // Keep running: the health check reports the problem.
    console.error(`Could not prepare the database: ${error instanceof Error ? error.message : error}`);
  }
  startSimulator(context);
} else {
  console.log("DATABASE_URL is not set, starting without a database");
}

const app = createApp(context, {
  secureCookies: config.NODE_ENV === "production",
  evalTokens: config.EVAL_TOKENS === "on",
  allowedHosts: config.ALLOWED_HOSTS,
});
app.listen(config.PORT, (error?: Error) => {
  if (error) throw error;
  console.log(`Server listening on http://localhost:${config.PORT}`);
});
