import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db.js";

const config = loadConfig();
const pool = config.DATABASE_URL ? createPool(config.DATABASE_URL) : undefined;
if (!pool) console.log("DATABASE_URL is not set, starting without a database");

createApp(pool).listen(config.PORT, (error?: Error) => {
  if (error) throw error;
  console.log(`Server listening on http://localhost:${config.PORT}`);
});
