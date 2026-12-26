import { readFileSync } from "node:fs";
import { attachDatabasePool } from "@vercel/functions";
import pg from "pg";

export type DatabaseState = "connected" | "disconnected" | "not_configured";

/** Read only to create the tables, which the deployed server never does. */
export const readSchema = () => readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");

/** Creating tables twice at the same moment fails, so whoever does it takes this lock. */
export const SCHEMA_LOCK = "SELECT pg_advisory_xact_lock(727201)";

export interface Queryable {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

/** What the domain code needs. Postgres and PGlite (in tests) both provide it. */
export interface Db extends Queryable {
  /** Commits when the function returns and rolls back when it throws. */
  transaction<T>(run: (tx: Queryable) => Promise<T>): Promise<T>;
}

export function createPool(connectionString: string): pg.Pool {
  // Small, because on Vercel every running copy of the server has its own pool.
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 5000, max: 5, idleTimeoutMillis: 5000 });
  attachDatabasePool(pool); // on Vercel: closes idle connections before a copy is paused
  // Hosted databases close idle connections. Without this listener that would
  // crash the process; the pool opens a new connection when it needs one.
  pool.on("error", (error) => {
    console.error(`Postgres idle connection lost: ${error.message}`);
  });
  return pool;
}

export function createDb(pool: pg.Pool): Db {
  const wrap = (client: pg.Pool | pg.PoolClient): Queryable => ({
    async query<T>(sql: string, params?: unknown[]) {
      const { rows } = await client.query(sql, params);
      return { rows: rows as T[] };
    },
  });

  return {
    ...wrap(pool),
    async transaction(run) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query("BEGIN");
        const result = await run(wrap(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch((rollbackError: Error) => {
          broken = rollbackError; // do not put this connection back in the pool
        });
        throw error;
      } finally {
        client.release(broken);
      }
    },
  };
}

/** Creates missing tables. The lock lets several servers start together. */
export async function applySchema(pool: pg.Pool): Promise<void> {
  await createDb(pool).transaction(async (tx) => {
    await tx.query(SCHEMA_LOCK);
    await tx.query(readSchema());
  });
}

export async function getDatabaseState(db?: Queryable): Promise<DatabaseState> {
  if (!db) return "not_configured";
  try {
    await db.query("SELECT 1");
    return "connected";
  } catch {
    return "disconnected";
  }
}
