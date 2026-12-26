import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createTestShop, LUNCH, type TestShop } from "../testing/shop.js";
import { addOrderRules, changeItem, getCart } from "./cart.js";
import { placeOrder, previewOrder } from "./checkout.js";
import { advanceOrders, cancelOrder, getOrder, listOrders } from "./orders.js";
import { updateProfile } from "./profile.js";

let shop: TestShop;
beforeAll(async () => { shop = await createTestShop(); });
afterAll(() => shop.close());
beforeEach(() => shop.setTime(LUNCH));

const code = (value: string) => expect.objectContaining({ code: value });
const add = (user: string, dish_id: string, quantity = 1) =>
  changeItem(shop.context, user, { dish_id, quantity, mode: "add" });
const preview = (user: string, max_total?: number) =>
  previewOrder(shop.context, user, max_total === undefined ? {} : { max_total });
const place = (user: string, confirmation_id: string) => placeOrder(shop.context, user, { confirmation_id });
const orderCount = async (user: string) => (await listOrders(shop.context, user)).length;

async function userWithPreview(profile = {}, dish = "paneer", quantity = 1) {
  const user = await shop.newUser(profile);
  await add(user, dish, quantity);
  return { user, id: (await preview(user)).confirmation_id };
}
async function placedOrder() {
  const { user, id } = await userWithPreview();
  const result = await place(user, id);
  if (result.status !== "placed") throw new Error("not placed");
  return { user, order: result.order };
}

describe("placing an order", () => {
  test("creates the order and empties the cart, extra rules included", async () => {
    const user = await shop.newUser();
    await add(user, "paneer", 2);
    await addOrderRules(shop.context, user, { extra_allergens: ["egg"] });
    const { confirmation_id, cart, reasons } = await preview(user);
    expect(cart.total).toBe(500);
    expect(reasons).toEqual([]);

    const result = await place(user, confirmation_id);
    expect(result).toMatchObject({
      status: "placed",
      order: {
        status: "PLACED", total: 500, restaurant_name: "Alpha", can_cancel: true,
        items: [{ dish_id: "paneer", name: "Paneer Tikka", price: 250, quantity: 2 }],
        events: [{ status: "PLACED", at: LUNCH.toISOString() }],
      },
    });
    expect(await getCart(shop.context, user)).toMatchObject({ items: [], rules: { allergens: [] }, version: 3 });
  });

  test("an old order keeps its name and price when the menu changes", async () => {
    const { user, order } = await placedOrder();
    await shop.context.db.query("UPDATE dishes SET price = 999, name = 'New' WHERE id = 'paneer'");
    try {
      expect((await getOrder(shop.context, user, order.id)).items[0]).toMatchObject({ name: "Paneer Tikka", price: 250 });
    } finally {
      await shop.context.db.query("UPDATE dishes SET price = 250, name = 'Paneer Tikka' WHERE id = 'paneer'");
    }
  });

  test("two calls at once with one id make one order", async () => {
    const { user, id } = await userWithPreview();
    const results = await Promise.allSettled([place(user, id), place(user, id)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await orderCount(user)).toBe(1);
  });
});

describe("a confirmation is refused when", () => {
  const refused = async (user: string, id: string, expected: string) => {
    const before = await orderCount(user);
    await expect(place(user, id)).rejects.toEqual(code(expected));
    expect(await orderCount(user)).toBe(before);
  };

  test("it does not exist", async () => refused(await shop.newUser(), "made-up", "CONFIRMATION_UNKNOWN"));

  test("it belongs to someone else", async () => {
    const { id } = await userWithPreview();
    const { user: other } = await userWithPreview();
    await refused(other, id, "CONFIRMATION_UNKNOWN");
  });

  test("it is ten minutes old", async () => {
    const { user, id } = await userWithPreview();
    shop.wait(600);
    await refused(user, id, "CONFIRMATION_EXPIRED");
  });

  test("a newer preview exists", async () => {
    const { user, id } = await userWithPreview();
    const newer = await preview(user);
    await refused(user, id, "CONFIRMATION_REPLACED");
    expect((await place(user, newer.confirmation_id)).status).toBe("placed");
  });

  test("it was already used", async () => {
    const { user, id } = await userWithPreview();
    await place(user, id);
    await refused(user, id, "CONFIRMATION_USED");
  });

  test("the cart changed, even if it was changed back", async () => {
    const { user, id } = await userWithPreview();
    await add(user, "jaindal");
    await changeItem(shop.context, user, { dish_id: "jaindal", quantity: 0, mode: "set" });
    await refused(user, id, "CART_CHANGED");
  });

  test.each([{ budget: 5000 }, { address: "Somewhere else" }, { diet: "veg" }, { allergens: ["egg"] }])(
    "the profile changed: %o", async (change) => {
      const { user, id } = await userWithPreview();
      await updateProfile(shop.context, user, change);
      await refused(user, id, "PROFILE_CHANGED");
    });

  test.each([
    ["the price changed", "price = 251", "price = 250", "PRICE_CHANGED"],
    ["the dish sold out", "available = false", "available = true", "CART_HAS_PROBLEMS"],
    ["the label became unsafe", "kind = 'nonveg'", "kind = 'veg'", "CART_HAS_PROBLEMS"],
  ])("%s", async (_name, change, undo, expected) => {
    const { user, id } = await userWithPreview({ diet: "veg" });
    await shop.context.db.query(`UPDATE dishes SET ${change} WHERE id = 'paneer'`);
    try {
      await refused(user, id, expected);
    } finally {
      await shop.context.db.query(`UPDATE dishes SET ${undo} WHERE id = 'paneer'`);
    }
  });

  test("the restaurant closed in the meantime", async () => {
    shop.setTime(new Date("2026-01-10T16:25:00Z")); // 21:55 in India, closes at 22:00
    const { user, id } = await userWithPreview();
    shop.wait(360);
    await refused(user, id, "CART_HAS_PROBLEMS");
  });
});

describe("preview is refused", () => {
  test("for an empty cart", async () => {
    await expect(preview(await shop.newUser())).rejects.toEqual(code("CART_EMPTY"));
  });
  test("without an address", async () => {
    const { user } = await userWithPreview();
    await updateProfile(shop.context, user, { address: "  " });
    await expect(preview(user)).rejects.toEqual(code("ADDRESS_NEEDED"));
  });
  test("when a new allergy makes the cart unsafe", async () => {
    const { user } = await userWithPreview();
    await updateProfile(shop.context, user, { allergens: ["milk"] });
    await expect(preview(user)).rejects.toEqual(code("CART_HAS_PROBLEMS"));
    await updateProfile(shop.context, user, { allergens: ["seafood"] });
    expect((await preview(user)).cart.rules.allergens).toEqual(["fish", "shellfish"]);
    await updateProfile(shop.context, user, { allergens: ["nuts and dairy"] });
    await expect(preview(user)).rejects.toEqual(code("CART_HAS_PROBLEMS"));
  });
});

describe("second confirmation", () => {
  test("exactly 2,000 rupees does not need one", async () => {
    const { user, id } = await userWithPreview({}, "thali", 2);
    expect((await place(user, id)).status).toBe("placed");
  });

  test("above 2,000 the first call orders nothing and returns a new id", async () => {
    const user = await shop.newUser();
    await add(user, "thali", 2);
    await add(user, "chaat");
    const first = await preview(user);
    expect(first.reasons.map((r) => r.code)).toEqual(["LARGE_ORDER"]);

    const answer = await place(user, first.confirmation_id);
    if (answer.status !== "needs_second_confirmation") throw new Error("ordered too early");
    expect(await orderCount(user)).toBe(0);
    expect(answer.preview.confirmation_id).not.toBe(first.confirmation_id);

    await expect(place(user, first.confirmation_id)).rejects.toEqual(code("CONFIRMATION_REPLACED"));
    expect((await place(user, answer.preview.confirmation_id)).status).toBe("placed");
    expect(await orderCount(user)).toBe(1);
  });

  test("two calls at once do not count as two confirmations", async () => {
    const { user, id } = await userWithPreview({}, "thali", 3);
    await Promise.allSettled([place(user, id), place(user, id)]);
    expect(await orderCount(user)).toBe(0);
  });

  test("a change after the first yes starts again", async () => {
    const { user, id } = await userWithPreview({}, "thali", 3);
    const answer = await place(user, id);
    if (answer.status !== "needs_second_confirmation") throw new Error("ordered too early");
    await add(user, "thali");
    await expect(place(user, answer.preview.confirmation_id)).rejects.toEqual(code("CART_CHANGED"));
    expect((await place(user, (await preview(user)).confirmation_id)).status).toBe("needs_second_confirmation");
  });

  test("over the budget or the given limit", async () => {
    const poor = await shop.newUser({ budget: 200 });
    await add(poor, "paneer");
    const first = await preview(poor, 249);
    expect(first.reasons.map((r) => r.code)).toEqual(["OVER_BUDGET", "OVER_MAX_TOTAL"]);
    expect(first.reasons[0]!.message).toMatch(/^The total ₹\d+ is above the ₹\d+ budget in your Profile\.$/);
    expect((await place(poor, first.confirmation_id)).status).toBe("needs_second_confirmation");

    const exact = await shop.newUser({ budget: 250 });
    await add(exact, "paneer");
    expect((await preview(exact, 250)).reasons).toEqual([]);
  });
});

describe("after the order", () => {
  const advance = async (seconds: number) => {
    shop.wait(seconds);
    return advanceOrders(shop.context);
  };

  test("it moves step by step to delivered and records each step", async () => {
    const { user, order } = await placedOrder();
    while (await advanceOrders(shop.context)) { /* finish orders of other tests that are due */ }
    const statuses: string[] = [];
    for (const seconds of [19, 1, 20, 50, 60, 500]) {
      await advance(seconds);
      statuses.push((await getOrder(shop.context, user, order.id)).status);
    }
    expect(statuses).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "DELIVERED"]);
    const done = await getOrder(shop.context, user, order.id);
    expect(done.events.map((e) => e.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
    expect((Date.parse(done.events[4]!.at) - Date.parse(done.events[0]!.at)) / 1000).toBe(150);
  });

  test("without a timer, one late look gives the same history", async () => {
    const history = async (user: string, id: string) => {
      const { events } = await getOrder(shop.context, user, id);
      return events.map(({ status, at }) => [status, (Date.parse(at) - Date.parse(events[0]!.at)) / 1000]);
    };
    const onTimer = await placedOrder();
    for (let i = 0; i < 160; i += 2) await advance(2);
    const onRead = await placedOrder();
    shop.wait(65); // two steps are due, the third is not
    expect(await history(onRead.user, onRead.order.id)).toEqual([["PLACED", 0], ["ACCEPTED", 20], ["PREPARING", 40]]);
    shop.wait(3600);
    // Several readers at once still record each step once.
    await Promise.all([1, 2, 3].map(() => getOrder(shop.context, onRead.user, onRead.order.id)));
    expect((await listOrders(shop.context, onRead.user))[0]!.status).toBe("DELIVERED");
    expect(await history(onRead.user, onRead.order.id)).toEqual(await history(onTimer.user, onTimer.order.id));
    expect((await history(onRead.user, onRead.order.id)).at(-1)).toEqual(["DELIVERED", 150]);
  });

  test("without a timer, it is too late to cancel once the kitchen has started", async () => {
    const [soon, late] = [await placedOrder(), await placedOrder()];
    shop.wait(39);
    expect((await cancelOrder(shop.context, soon.user, soon.order.id)).events.map((e) => e.status))
      .toEqual(["PLACED", "ACCEPTED", "CANCELLED"]);
    shop.wait(1);
    await expect(cancelOrder(shop.context, late.user, late.order.id)).rejects.toEqual(code("TOO_LATE_TO_CANCEL"));
    expect((await getOrder(shop.context, late.user, late.order.id)).status).toBe("PREPARING");
  });

  test("it can be cancelled until the kitchen starts", async () => {
    const early = await placedOrder();
    expect((await cancelOrder(shop.context, early.user, early.order.id)).status).toBe("CANCELLED");
    const late = await placedOrder();
    await advance(20);
    expect((await getOrder(shop.context, late.user, late.order.id)).can_cancel).toBe(true);
    await advance(20);
    await expect(cancelOrder(shop.context, late.user, late.order.id)).rejects.toEqual(code("TOO_LATE_TO_CANCEL"));
    await advance(1000);
    expect((await getOrder(shop.context, early.user, early.order.id)).status).toBe("CANCELLED");
  });

  test("nobody else can see or cancel it", async () => {
    const { order } = await placedOrder();
    const other = await shop.newUser();
    await expect(getOrder(shop.context, other, order.id)).rejects.toEqual(code("ORDER_NOT_FOUND"));
    await expect(cancelOrder(shop.context, other, order.id)).rejects.toEqual(code("ORDER_NOT_FOUND"));
    expect(await listOrders(shop.context, other)).toEqual([]);
  });
});
