import request from "supertest";
import { expect, test, vi } from "vitest";
import { createApp } from "./app.js";
import { createPool } from "./db.js";

test("GET /api/health works without a database", async () => {
  const response = await request(createApp()).get("/api/health");

  expect(response.status).toBe(200);
  expect(response.body).toEqual({ ok: true, database: "not_configured" });
});

test("GET /api/health reports a database that cannot be reached", async () => {
  const pool = createPool("postgres://nobody@127.0.0.1:1/none");
  const response = await request(createApp(pool)).get("/api/health");
  await pool.end();

  expect(response.body).toEqual({ ok: true, database: "disconnected" });
});

test("GET /api/health reports a working database", async () => {
  const pool = createPool("postgres://nobody@127.0.0.1:1/none");
  vi.spyOn(pool, "query").mockImplementation(async () => ({ rows: [] }));
  const response = await request(createApp(pool)).get("/api/health");
  await pool.end();

  expect(response.body).toEqual({ ok: true, database: "connected" });
});

test("a dropped idle connection does not crash the process", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const pool = createPool("postgres://nobody@127.0.0.1:1/none");

  // An "error" event without a listener would throw here.
  pool.emit("error", new Error("connection dropped"), {} as never);

  expect(log).toHaveBeenCalledOnce();
  await pool.end();
});
