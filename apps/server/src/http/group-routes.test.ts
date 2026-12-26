import request from "supertest";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createApp } from "../create-app.js";
import { createTestShop, type TestShop } from "../testing/shop.js";

let shop: TestShop;
let app: ReturnType<typeof createApp>;
beforeAll(async () => { shop = await createTestShop(); app = createApp(shop.context); });
afterAll(() => shop.close());

const RIA = { name: "Ria", diet: "veg", allergens: ["peanuts"] };

async function newHost() {
  const agent = request.agent(app);
  await agent.post("/api/auth/signup").send({
    email: `${Math.random()}@example.test`, password: "long enough",
    profile: { diet: "nonveg", allergens: [], city: "Pune", address: "1 Secret Street" },
  });
  const { secret } = (await agent.post("/api/group").send({ restaurant_id: "alpha" })).body.group;
  return { agent, secret, join: `/api/join/${secret}` };
}

/** Reads the first events of a stream, while "act" makes changes. */
async function readStream(path: string, cookie: string, act: () => Promise<unknown>, enough: (text: string) => boolean) {
  const server = app.listen(0);
  try {
    const { port } = server.address() as { port: number };
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { Cookie: cookie } });
    const reader = response.body!.getReader();
    let text = new TextDecoder().decode((await reader.read()).value);
    await act();
    while (!enough(text)) {
      const { value, done } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    await reader.cancel();
    return text;
  } finally {
    server.close();
  }
}

test("a friend joins, adds a dish and is seen by the host", async () => {
  const { agent, join } = await newHost();
  const friend = request.agent(app);
  expect((await friend.get(join)).body.link.restaurant).toEqual({ id: "alpha", name: "Alpha" });
  expect((await friend.get(`${join}/group`)).status).toBe(401);

  const joined = await friend.post(join).send(RIA);
  expect(joined.status).toBe(201);
  expect(joined.headers["set-cookie"]).toEqual([expect.stringMatching(
    new RegExp(`^twiggy_guest=[\\w-]{43}; Max-Age=86400; Path=${join};.* HttpOnly; SameSite=Lax$`))]);
  expect(JSON.stringify(joined.body)).not.toContain(joined.headers["set-cookie"]![0]!.slice(13, 56));

  expect((await friend.get(`${join}/menu`)).body.dishes.map((d: { id: string }) => d.id)).toContain("jaindal");
  expect((await friend.put(`${join}/items/jaindal`).send({ quantity: 2 })).body.total).toBe(200);
  expect((await friend.patch(`${join}/rules`).send({ diet: "jain", allergens: [] })).body).toMatchObject({ removed: [], me: { diet: "jain" } });

  const { group } = (await agent.get("/api/group")).body;
  expect(group.people[1]).toMatchObject({ name: "Ria", subtotal: 200 });
  expect((await agent.put("/api/group/items/jaindal").send({ quantity: 1 })).body.group.total).toBe(300);
  const removed = await agent.delete(`/api/group/guests/${group.people[1].guest_id}/items/jaindal`);
  expect(removed.body.group.total).toBe(100);
  await agent.delete("/api/group");
  expect((await friend.get(`${join}/group`)).status).toBe(404);
  expect((await agent.get("/api/group")).body).toEqual({ group: null });
});

test("a friend's cookie opens nothing else, not even when it is sent as a login", async () => {
  const { join } = await newHost();
  const token = /twiggy_guest=([^;]+)/.exec((await request(app).post(join).send(RIA)).headers["set-cookie"]![0]!)![1]!;
  for (const headers of [{ Cookie: `twiggy_guest=${token}` }, { Cookie: `twiggy_session=${token}` }, { Authorization: `Bearer ${token}` }]) {
    for (const path of ["/profile", "/cart", "/orders", "/group", "/genie"]) {
      expect((await request(app).get(`/api${path}`).set(headers)).status, path).toBe(401);
    }
    expect((await request(app).post("/api/orders/preview").set(headers).send({})).status).toBe(401);
    const mcp = await request(app).post("/mcp").set({ ...headers, Accept: "application/json, text/event-stream" })
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(mcp.status).toBe(401);
  }
});

test("only good input is accepted", async () => {
  const { join } = await newHost();
  const friend = request.agent(app);
  const status = async (call: request.Test) => (await call).status;
  expect(await status(friend.post(join).send({ ...RIA, name: " " }))).toBe(400);
  expect(await status(friend.post(join).send({ ...RIA, host: true }))).toBe(400);
  expect(await status(friend.post(join).send({ name: "Ria", diet: "veg" }))).toBe(400);
  await friend.post(join).send(RIA);
  for (const quantity of [-1, 1.5, 11, "2", null]) {
    expect(await status(friend.put(`${join}/items/jaindal`).send({ quantity }))).toBe(400);
  }
  expect((await friend.get("/api/join/not-a-link")).body.error).toMatchObject({ code: "GROUP_ENDED" });
});

test("changes reach the friends' page and the host's page without a reload", async () => {
  const { agent, join } = await newHost();
  const friend = request.agent(app);
  const cookie = (await friend.post(join).send(RIA)).headers["set-cookie"]![0]!.split(";")[0]!;
  const text = await readStream(`${join}/events`, cookie, async () => {
    await agent.post("/api/cart/items").send({ dish_id: "paneer", quantity: 1 });
  }, (sofar) => sofar.includes("Paneer Tikka"));
  expect(text).toContain("Paneer Tikka");
  const end = await readStream(`${join}/events`, cookie, () => agent.delete("/api/group"), (sofar) => sofar.includes("ended"));
  expect(end).toContain('data: {"ended":true}');
});
