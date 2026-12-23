import request from "supertest";
import { expect, test } from "vitest";
import { createApp } from "./app.js";

test("GET /api/health works without a database", async () => {
  const response = await request(createApp()).get("/api/health");

  expect(response.status).toBe(200);
  expect(response.body).toEqual({ ok: true, database: "not_configured" });
});
