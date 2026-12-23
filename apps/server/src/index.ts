import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { connectDatabase } from "./db.js";

const config = loadConfig();

createApp().listen(config.PORT, (error?: Error) => {
  if (error) throw error;
  console.log(`Server listening on http://localhost:${config.PORT}`);
});

// The server answers requests while the database is still connecting.
void connectDatabase(config.MONGODB_URI);
