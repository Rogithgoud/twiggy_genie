import { SCHEMA_LOCK } from "../db.js";
import { cleanCatalogue } from "./clean.js";
import type { Catalogue } from "./types.js";

/** The part of a database client the seed needs; pg and PGlite both fit. */
export type SeedClient = {
  /** Runs one statement with parameters. */
  query(sql: string, params: unknown[]): Promise<{ rows: unknown[] }>;
  /** Runs one or more statements without parameters. */
  exec(sql: string): Promise<unknown>;
};

const RESTAURANT_COLUMNS =
  "id, name, cuisines, city, area, lat, lng, rating, is_open, opens_at, closes_at, description";
const DISH_COLUMNS =
  "id, restaurant_id, name, original_name, cuisine, kind, jain, spice, allergens, price, prep_minutes, rating, available";

const upsert = (table: string, columns: string) => `
  INSERT INTO ${table} (${columns})
  SELECT ${columns} FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)
  ON CONFLICT (id) DO UPDATE SET ${columns
    .split(", ")
    .filter((column) => column !== "id")
    .map((column) => `${column} = excluded.${column}`)
    .join(", ")}`;

// For a database made before the 0 to 5 spice scale. Only loading data changes
// these tables, so starting the server never does.
const UPGRADE = `
  ALTER TABLE restaurants ALTER COLUMN area DROP NOT NULL;
  ALTER TABLE dishes DROP CONSTRAINT IF EXISTS dishes_spice_check;
  ALTER TABLE dishes ADD CONSTRAINT dishes_spice_check CHECK (spice BETWEEN 0 AND 5);`;

/** Makes the catalogue tables match the dataset. Running it again is safe. */
export async function seed(
  client: SeedClient,
  schemaSql: string,
  catalogue: Catalogue,
): Promise<{ restaurants: number; dishes: number }> {
  const { restaurants, dishes } = cleanCatalogue(catalogue);
  await client.exec("BEGIN");
  try {
    await client.exec(SCHEMA_LOCK);
    await client.exec(schemaSql);
    await client.exec(UPGRADE);
    await client.query(upsert("restaurants", RESTAURANT_COLUMNS), [JSON.stringify(restaurants)]);
    await client.query(upsert("dishes", DISH_COLUMNS), [JSON.stringify(dishes)]);
    // Remove rows left over from a previous dataset, dishes first.
    await client.query("DELETE FROM dishes WHERE id NOT IN (SELECT unnest($1::text[]))", [dishes.map((d) => d.id)]);
    await client.query("DELETE FROM restaurants WHERE id NOT IN (SELECT unnest($1::text[]))", [
      restaurants.map((r) => r.id),
    ]);
    const { rows } = await client.query(
      `SELECT (SELECT count(*)::int FROM restaurants) AS restaurants,
              (SELECT count(*)::int FROM dishes) AS dishes`,
      [],
    );
    await client.exec("COMMIT");
    return rows[0] as { restaurants: number; dishes: number };
  } catch (error) {
    await client.exec("ROLLBACK");
    throw error;
  }
}
