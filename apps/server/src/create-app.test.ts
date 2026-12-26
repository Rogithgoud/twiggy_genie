import request from "supertest";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createApp } from "./create-app.js";
import { createDb, createPool } from "./db.js";
import type { Context } from "./domain/context.js";
import { createTestShop, LUNCH, type TestShop } from "./testing/shop.js";

const unreachable = "postgres://nobody:hunter2@127.0.0.1:1/none";
const EVAL = { diet: "veg", allergens: ["peanut"], city: "Pune", budget: 500 };
const profile = { diet: "veg", allergens: ["groundnut"], city: "Poona", address: "1 Test Road" };

describe("without a working database", () => {
  test("the health check answers", async () => {
    const response = await request(createApp()).get("/api/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, database: "not_configured" });
    expect((await request(createApp()).get("/api/cart")).body.error.code).toBe("DATABASE_UNAVAILABLE");
  });

  test("errors are safe when it cannot be reached", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const pool = createPool(unreachable);
    const app = createApp({ db: createDb(pool), now: () => LUNCH, orderSpeed: 1, openingHours: "enforced" });
    expect((await request(app).get("/api/health")).body).toEqual({ ok: true, database: "disconnected" });
    const response = await request(app).post("/api/eval/token").send(EVAL);
    expect(response.status).toBe(503);
    expect(JSON.stringify(response.body)).not.toMatch(/127\.0\.0\.1|ECONN|hunter2/);
    await pool.end();
    log.mockRestore();
  });

  test("a dropped idle connection does not crash the process", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const pool = createPool(unreachable);
    // An "error" event without a listener would throw here.
    pool.emit("error", new Error("connection dropped"), {} as never);
    expect(log).toHaveBeenCalledOnce();
    await pool.end();
    log.mockRestore();
  });
});

describe("API", () => {
  let shop: TestShop;
  let context: Context;
  beforeAll(async () => { shop = await createTestShop(); context = shop.context; });
  afterAll(() => shop.close());

  const signUp = (email: string, app = createApp(context)) =>
    request(app).post("/api/auth/signup").send({ email, password: "long enough", profile });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  test("sign up, use the cookie, log out", async () => {
    const agent = request.agent(createApp(context));
    const response = await agent.post("/api/auth/signup").send({ email: "A@Example.test", password: "long enough", profile });
    expect(response.status).toBe(201);
    expect(response.headers["set-cookie"]?.[0]).toMatch(/HttpOnly; SameSite=Lax/);

    expect((await agent.get("/api/profile")).body).toMatchObject({
      email: "a@example.test", city: "Pune", allergens: ["peanut"], budget: null });
    expect((await agent.post("/api/auth/logout")).status).toBe(200);
    expect((await agent.get("/api/profile")).status).toBe(401);
    // The token itself is dead too, not only the cookie.
    expect((await request(createApp(context)).get("/api/profile").set(bearer(response.body.token))).status).toBe(401);
  });

  test("the cookie is Secure in production", async () => {
    const app = createApp(context, { secureCookies: true, evalTokens: true });
    expect((await signUp("secure@example.test", app)).headers["set-cookie"]?.[0]).toMatch(/Secure/);
  });

  test("login gives the same answer for a wrong password and an unknown email", async () => {
    await signUp("b@example.test");
    const app = createApp(context);
    const logIn = (email: string, password: string) => request(app).post("/api/auth/login").send({ email, password });
    expect((await logIn(" B@example.test", "long enough")).status).toBe(200);
    const wrong = await logIn("b@example.test", "not this one");
    const unknown = await logIn("nobody@example.test", "not this one");
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
    expect((await signUp("b@example.test")).body.error.code).toBe("EMAIL_TAKEN");
  });

  test("passwords and tokens are only stored as hashes", async () => {
    const { token } = (await signUp("c@example.test")).body;
    const { rows } = await context.db.query("SELECT password_hash, hash FROM users JOIN tokens ON user_id = users.id");
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(JSON.stringify(rows)).not.toContain("long enough");
  });

  test("a token expires", async () => {
    const { token } = (await request(createApp(context)).post("/api/eval/token").send(EVAL)).body;
    const read = () => request(createApp(context)).get("/api/cart").set(bearer(token));
    expect((await read()).status).toBe(200);
    shop.wait(24 * 3600);
    expect((await read()).status).toBe(401);
    shop.setTime(LUNCH);
  });

  test("test tokens: a new user each time, exact fields, and an off switch", async () => {
    const app = createApp(context);
    const ask = (body: object) => request(app).post("/api/eval/token").send(body);
    const [one, two] = [await ask({ ...EVAL, city: "Bangalore" }), await ask(EVAL)];
    expect(Object.keys(one.body)).toEqual(["token"]);
    await request(app).post("/api/cart/items").set(bearer(two.body.token)).send({ dish_id: "jaindal", quantity: 1 });
    expect((await request(app).get("/api/cart").set(bearer(one.body.token))).body.items).toEqual([]);

    expect((await ask({ ...EVAL, email: "x" })).status).toBe(400);
    expect((await ask({ diet: "veg" })).status).toBe(400);
    expect((await ask({ diet: "veg", allergens: [], city: "Pune" })).status).toBe(201); // no budget
    const badCity = await ask({ ...EVAL, city: "Paris" });
    expect(badCity.body.error).toMatchObject({ code: "UNKNOWN_CITY", details: { valid_cities: expect.arrayContaining(["Pune"]) } });
    const off = createApp(context, { secureCookies: false, evalTokens: false });
    expect((await request(off).post("/api/eval/token").send(EVAL)).status).toBe(404);
  });

  test("too many tries are slowed down", async () => {
    const app = createApp(context);
    const statuses = [];
    for (let i = 0; i < 21; i++) statuses.push((await request(app).post("/api/auth/login").send({})).status);
    expect(statuses.slice(0, 20)).not.toContain(429);
    expect(statuses[20]).toBe(429);
  });

  test("a visitor cannot choose the address that rate limits count, except where the platform sets it", async () => {
    const lastTry = async (app: ReturnType<typeof createApp>, header: string) => {
      let status = 0;
      for (let i = 0; i < 21; i++) {
        status = (await request(app).post("/api/auth/login").set(header, `203.0.113.${i}`).send({})).status;
      }
      return status;
    };
    expect(await lastTry(createApp(context), "x-vercel-forwarded-for")).toBe(429);
    const onVercel = createApp(context, { secureCookies: true, evalTokens: true, addressHeader: "x-vercel-forwarded-for" });
    expect(await lastTry(onVercel, "x-vercel-forwarded-for")).not.toBe(429);
    expect(await lastTry(onVercel, "x-something-else")).toBe(429);
  });

  test("every answer has the security headers", async () => {
    const { headers } = await request(createApp(context)).get("/api/health");
    expect(headers).toMatchObject({ "x-content-type-options": "nosniff", "x-frame-options": "DENY" });
    expect(headers["x-powered-by"]).toBeUndefined();
  });

  test("a full order over HTTP", async () => {
    const app = createApp(context);
    const headers = bearer((await request(app).post("/api/eval/token").send(EVAL)).body.token);
    const search = await request(app).get("/api/restaurants?text=dal&food_type=jain&max_price=200&min_spice=0&extra_allergens=egg,soy").set(headers);
    expect(search.body.restaurants[0].dishes[0].id).toBe("jaindal");
    expect(search.body.rules.allergens).toEqual(["egg", "peanut", "soy"]);
    expect((await request(app).get("/api/restaurants/alpha/menu").set(headers)).status).toBe(200);

    await request(app).post("/api/cart/items").set(headers).send({ dish_id: "jaindal", quantity: 1 });
    await request(app).put("/api/cart/items/jaindal").set(headers).send({ quantity: 2 });
    const preview = await request(app).post("/api/orders/preview").set(headers);
    expect(preview.body.cart.total).toBe(200);
    const placed = await request(app).post("/api/orders").set(headers).send({ confirmation_id: preview.body.confirmation_id });
    expect(placed.status).toBe(201);
    const { id } = placed.body.order;
    expect((await request(app).get("/api/orders").set(headers)).body.orders).toHaveLength(1);
    expect((await request(app).post(`/api/orders/${id}/cancel`).set(headers)).body.status).toBe("CANCELLED");
  });

  test("a budget can be removed and unsent fields stay", async () => {
    const app = createApp(context);
    const headers = bearer((await request(app).post("/api/eval/token").send(EVAL)).body.token);
    expect((await request(app).patch("/api/profile").set(headers).send({ budget: null })).body)
      .toMatchObject({ budget: null, diet: "veg", allergens: ["peanut"] });
  });

  test("errors have one shape and give nothing away", async () => {
    const app = createApp(context);
    expect((await request(app).get("/api/cart")).body).toEqual({ error: { code: "NOT_SIGNED_IN", message: expect.any(String) } });
    expect((await request(app).get("/nothing")).body.error.code).toBe("NOT_FOUND");
    expect((await request(app).post("/api/auth/login").set("Content-Type", "application/json").send("{bad")).body.error.code).toBe("INVALID_JSON");

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = createApp({ ...context, db: { ...context.db, query: async () => { throw new Error('relation "secret_table" does not exist'); } } });
    const response = await request(broken).get("/api/cart").set(bearer("x"));
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: { code: "INTERNAL", message: "Something went wrong on our side." } });
    log.mockRestore();
  });
});
