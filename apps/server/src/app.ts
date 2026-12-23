import express, { type Express } from "express";
import { getDatabaseState } from "./db.js";

export function createApp(): Express {
  const app = express();
  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, database: getDatabaseState() });
  });

  return app;
}
