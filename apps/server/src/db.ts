import { readFileSync } from "node:fs";
import pg from "pg";

export type DatabaseState = "connected" | "disconnected" | "not_configured";

const schemaFile = new URL("../db/schema.sql", import.meta.url);

export const schemaSql = readFileSync(schemaFile, "utf8");

export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 5000 });
  // Hosted databases close idle connections. Without this listener that would
  // crash the process; the pool opens a new connection when it needs one.
  pool.on("error", (error) => {
    console.error(`Postgres idle connection lost: ${error.message}`);
  });
  return pool;
}

export async function getDatabaseState(pool?: pg.Pool): Promise<DatabaseState> {
  if (!pool) return "not_configured";
  try {
    await pool.query("SELECT 1");
    return "connected";
  } catch {
    return "disconnected";
  }
}
