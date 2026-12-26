import { loadConfig } from "../config.js";
import { createPool, readSchema } from "../db.js";
import { chooseDataset, loadCatalogue } from "./load.js";
import { seed } from "./seed.js";

const { DATABASE_URL } = loadConfig();
if (!DATABASE_URL) throw new Error("Set DATABASE_URL in the .env file first");

const directory = chooseDataset();
const catalogue = loadCatalogue(directory);
const pool = createPool(DATABASE_URL);
const client = await pool.connect();
try {
  const counts = await seed(
    { query: (sql, params) => client.query(sql, params), exec: (sql) => client.query(sql) },
    readSchema(),
    catalogue,
  );
  console.log(`Loaded ${directory}: ${counts.restaurants} restaurants, ${counts.dishes} dishes`);
} finally {
  client.release();
  await pool.end();
}
