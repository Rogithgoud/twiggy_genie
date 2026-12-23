import express, { type Express } from "express";
import type { Pool } from "pg";
import { getDatabaseState } from "./db.js";

export function createApp(pool?: Pool): Express {
  const app = express();
  app.use(express.json());

  app.get("/api/health", async (_req, res) => {
    res.json({ ok: true, database: await getDatabaseState(pool) });
  });

  return app;
}
