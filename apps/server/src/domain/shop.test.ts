import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createTestShop, LUNCH, type TestShop } from "../testing/shop.js";
import { addOrderRules, changeItem, clearCart, getCart } from "./cart.js";
import { getMenu, searchDishes, type SearchInput } from "./catalogue.js";
import { updateProfile } from "./profile.js";

let shop: TestShop;
beforeAll(async () => { shop = await createTestShop(); });
afterAll(() => shop.close());
beforeEach(() => shop.setTime(LUNCH));

const add = (user: string, dish_id: string, quantity = 1, replace_cart = false) =>
  changeItem(shop.context, user, { dish_id, quantity, mode: "add", replace_cart });
const set = (user: string, dish_id: string, quantity: number) =>
  changeItem(shop.context, user, { dish_id, quantity, mode: "set" });
const code = (value: string) => expect.objectContaining({ code: value });

describe("search", () => {
  const found = async (user: string, input: SearchInput = {}) =>
    (await searchDishes(shop.context, user, input)).restaurants.flatMap((r) => r.dishes.map((d) => d.id)).sort();

  test("only open restaurants in the user's city, unless asked", async () => {
    const user = await shop.newUser();
    const names = async (input: SearchInput) =>
      (await searchDishes(shop.context, user, input)).restaurants.map((r) => r.name).sort();
    expect(await names({})).toEqual(["Alpha", "Delta"]);
    expect(await names({ include_closed: true })).toEqual(["Alpha", "Beta", "Delta", "Night Owl"]);
    shop.setTime(new Date("2026-01-10T19:00:00Z")); // 00:30 in India
    expect(await names({})).toEqual(["Delta", "Night Owl"]);
  });

  test("each filter", async () => {
    const user = await shop.newUser();
    expect(await found(user, { text: "paneer" })).toEqual(["paneer"]);
    expect(await found(user, { text: "delta" })).toEqual(["idli"]);
    expect(await found(user, { cuisine: "gujarati" })).toEqual(["jaindal"]);
    expect(await found(user, { food_type: "nonveg" })).toEqual(["chicken", "liar"]);
    expect(await found(user, { food_type: "egg" })).toEqual(["eggrice"]);
    expect(await found(user, { food_type: "jain" })).toEqual(["jaindal"]);
    expect(await found(user, { max_price: 80 })).toEqual(["chaat", "idli"]);
    expect(await found(user, { min_rating: 3.5, max_price: 80 })).toEqual(["chaat"]);
    expect(await found(user, { max_spice: 0 })).toEqual(["jaindal"]);
    expect(await found(user, { min_spice: 3 })).toEqual(["chicken", "paneer"]);
    expect(await found(user, { min_spice: 2, max_spice: 3 })).toEqual(["paneer"]);
    expect(await found(user, { min_spice: 4 })).toEqual(["chicken"]);
    expect(await found(user, { max_eta: 25 })).toEqual(["jaindal"]);
    expect(await found(user, { text: "sold" })).toEqual([]);
  });

  test("sorting", async () => {
    const user = await shop.newUser();
    const why = async (input: SearchInput, who = user) => {
      const { no_match } = await searchDishes(shop.context, who, input);
      return no_match && `${no_match.code} ${no_match.message}`;
    };
    expect(await why({ text: "paneer tikka" })).toBeNull();
    expect(await why({ text: "something nice" })).toBeNull();
    expect(await why({ text: "spicy curry" })).toBeNull();
    expect(await why({ text: "paneer biryani" })).toContain('NOT_SOLD_HERE No restaurant in Pune has "paneer biryani"');
    expect(await why({ text: "sushi", max_price: 50 })).toContain("NOT_SOLD_HERE"); // not "too expensive"
    expect(await why({ text: "night curry" })).toContain("NOT_SOLD_HERE");
    expect(await why({ text: "alpha", max_price: 10 })).toContain('TOO_EXPENSIVE Pune has a restaurant called "alpha"');
    expect(await why({ text: "plain rice" })).toContain("CLOSED");
    expect(await why({ text: "paneer", max_price: 100 })).toContain("TOO_EXPENSIVE Pune has \"paneer\", but the cheapest that fits the diet and allergies costs ₹250");
    expect(await why({ text: "paneer", max_eta: 5 })).toContain("TOO_SLOW");
    expect(await why({ text: "paneer", max_spice: 1 })).toContain("OTHER_FILTERS");
    expect(await why({ text: "paneer" }, await shop.newUser({ allergens: ["milk"] }))).toContain("DIET_OR_ALLERGY Pune has \"paneer\", but all of it is ruled out by the allergy to dairy");
    expect(await why({ text: "chicken curry" }, await shop.newUser({ diet: "veg" }))).toContain("the veg diet");
    const byPrice = await searchDishes(shop.context, user, { sort: "price" });
    expect(byPrice.restaurants[0]!.dishes[0]!.id).toBe("idli");
    const byEta = await searchDishes(shop.context, user, { sort: "eta" });
    expect(byEta.restaurants[0]!.dishes[0]!.id).toBe("jaindal");
  });

  test("part of a restaurant's name is not its food", async () => {
    const user = await shop.newUser();
    // "Night Owl" is open at this time, but it sells neither owls nor nights.
    shop.setTime(new Date("2026-01-10T19:00:00Z"));
    const result = await searchDishes(shop.context, user, { text: "owl", max_price: 10 });
    expect(result).toMatchObject({ total_restaurants: 0, no_match: { code: "NOT_SOLD_HERE" } });
    expect((await searchDishes(shop.context, user, { text: "food from night owl" })).restaurants.map((r) => r.name)).toEqual(["Night Owl"]);
  });

  test("without a match, only kinds of food that this user can order now are listed", async () => {
    const kinds = async (who: string, input: SearchInput) => (await searchDishes(shop.context, who, input)).available_kinds;
    const user = await shop.newUser();
    expect(await kinds(user, { text: "paneer" })).toBeNull();
    const all = await kinds(user, { text: "sushi" });
    const jain = await kinds(await shop.newUser({ diet: "jain" }), { text: "sushi" });
    expect(jain).toEqual(["Gujarati"]);
    expect(all).toEqual(expect.arrayContaining(["Gujarati"]));
    expect(all!.length).toBeGreaterThan(jain!.length);
  });

  test("unsafe dishes are hidden and counted", async () => {
    const jain = await searchDishes(shop.context, await shop.newUser({ diet: "jain" }), { text: "alpha" });
    expect(jain.restaurants[0]!.dishes.map((d) => d.id)).toEqual(["jaindal"]);
    expect(jain.hidden_by_safety).toBe(7);

    const allergic = await shop.newUser({ allergens: ["groundnut"] });
    expect(await found(allergic, { text: "chaat" })).toEqual([]);
    expect(await found(allergic, { text: "house" })).toEqual([]); // not declared
    expect(await found(await shop.newUser(), { text: "house" })).toEqual(["mystery"]);
  });

  test("dishes that match more words come first", async () => {
    const { restaurants } = await searchDishes(shop.context, await shop.newUser(), { text: "house rice", sort: "price" });
    expect(restaurants[0]!.dishes.map((d) => d.id)).toEqual(["mystery", "eggrice"]);
  });

  test("the restaurant description is never used or returned", async () => {
    const user = await shop.newUser();
    expect(await found(user, { text: "zebra" })).toEqual([]);
    const everything = JSON.stringify([
      await searchDishes(shop.context, user, {}), await getMenu(shop.context, user, "alpha"),
    ]);
    expect(everything).not.toMatch(/zebra|description/);
  });

  test("menu follows the same rules and stays in the city", async () => {
    const user = await shop.newUser({ diet: "veg", allergens: ["dairy"] });
    const menu = await getMenu(shop.context, user, "alpha");
    expect(menu.dishes.map((d) => d.id).sort()).toEqual(["chaat", "jaindal", "soldout", "thali"]);
    expect(menu.hidden_by_safety).toBe(5);
    await expect(getMenu(shop.context, user, "mumbai")).rejects.toEqual(code("RESTAURANT_NOT_FOUND"));
  });
});

describe("cart", () => {
  test("adding, setting and removing", async () => {
    const user = await shop.newUser();
    await add(user, "paneer", 2);
    const cart = await add(user, "paneer");
    expect(cart.items).toEqual([{ dish_id: "paneer", name: "Paneer Tikka", quantity: 3, price: 250, line_total: 750 }]);
    expect(cart).toMatchObject({ total: 750, restaurant: { id: "alpha" }, problems: [] });
    expect((await set(user, "paneer", 1)).total).toBe(250);
    expect(await set(user, "paneer", 0)).toMatchObject({ items: [], total: 0, restaurant: null, eta_minutes: null });
  });

  test("the version only grows", async () => {
    const user = await shop.newUser();
    const versions = [
      await add(user, "paneer"), await set(user, "paneer", 0), await clearCart(shop.context, user),
      await addOrderRules(shop.context, user, { extra_diet: "veg" }),
    ].map((cart) => cart.version);
    expect(versions).toEqual([1, 2, 3, 4]);
  });

  test("ETA uses the slowest dish", async () => {
    const user = await shop.newUser();
    const quick = (await add(user, "jaindal")).eta_minutes!;
    expect((await add(user, "chicken")).eta_minutes).toBe(quick + 30);
  });

  test("one restaurant per cart unless replaced", async () => {
    const user = await shop.newUser();
    await add(user, "paneer");
    await expect(add(user, "idli")).rejects.toEqual(code("OTHER_RESTAURANT"));
    expect((await getCart(shop.context, user)).items).toHaveLength(1);
    expect((await add(user, "idli", 1, true)).items.map((i) => i.dish_id)).toEqual(["idli"]);
  });

  test("at most 20 of a dish", async () => {
    const user = await shop.newUser();
    await add(user, "idli", 20);
    await expect(add(user, "idli")).rejects.toEqual(code("TOO_MANY"));
  });

  test.each([
    ["betarice", "RESTAURANT_CLOSED"], ["nightrice", "RESTAURANT_CLOSED"], ["soldout", "DISH_UNAVAILABLE"],
    ["vada", "DISH_NOT_FOUND"], ["nothing", "DISH_NOT_FOUND"],
  ])("%s is refused with %s", async (dish, expected) => {
    await expect(add(await shop.newUser(), dish)).rejects.toEqual(code(expected));
  });

  test("unsafe dishes are refused, whatever the label says", async () => {
    await expect(add(await shop.newUser({ diet: "veg" }), "liar")).rejects.toEqual(code("DISH_NOT_SAFE"));
    await expect(add(await shop.newUser({ diet: "veg" }), "eggrice")).rejects.toEqual(code("DISH_NOT_SAFE"));
    await expect(add(await shop.newUser({ allergens: ["nuts"] }), "mystery")).rejects.toEqual(code("DISH_NOT_SAFE"));
    await expect(add(await shop.newUser({ allergens: ["milk"] }), "paneer")).rejects.toEqual(code("DISH_NOT_SAFE"));
  });

  test("allergies written as a phrase block dishes in search and cart", async () => {
    const user = await shop.newUser({ allergens: ["peanuts and milk powder"] });
    const { rules, restaurants } = await searchDishes(shop.context, user, {});
    expect(rules.allergens).toEqual(["dairy", "peanut"]);
    const shown = restaurants.flatMap((r) => r.dishes.map((d) => d.id));
    for (const dish of ["paneer", "chaat", "mystery"]) {
      expect(shown).not.toContain(dish);
      await expect(add(user, dish)).rejects.toEqual(code("DISH_NOT_SAFE"));
    }

    const guest = await shop.newUser();
    await add(guest, "paneer");
    const cart = await addOrderRules(shop.context, guest, { extra_allergens: ["nuts and dairy"] });
    expect(cart.rules.allergens).toEqual(["dairy", "peanut", "tree_nut"]);
    expect(cart.problems).toEqual([expect.objectContaining({ code: "ALLERGEN", dish_id: "paneer" })]);
  });

  test("an allergy saved before phrases were understood still counts", async () => {
    const user = await shop.newUser();
    await shop.context.db.query("UPDATE profiles SET allergens = '[\"milk powder\"]' WHERE user_id = $1", [user]);
    await expect(add(user, "paneer")).rejects.toEqual(code("DISH_NOT_SAFE"));
  });

  test("extra rules only tighten, stay after clearing, and flag what is in the cart", async () => {
    const user = await shop.newUser({ diet: "veg", allergens: ["peanut"] });
    await add(user, "paneer");
    const cart = await addOrderRules(shop.context, user, { extra_diet: "nonveg", extra_allergens: ["milk"] });
    expect(cart.rules).toEqual({ diet: "veg", allergens: ["dairy", "peanut"] });
    expect(cart.problems).toEqual([expect.objectContaining({ code: "ALLERGEN", dish_id: "paneer" })]);

    await clearCart(shop.context, user);
    await addOrderRules(shop.context, user, { extra_allergens: [] });
    await expect(add(user, "paneer")).rejects.toEqual(code("DISH_NOT_SAFE"));
  });

  test("users never see each other's cart", async () => {
    const [one, two] = [await shop.newUser(), await shop.newUser()];
    await add(one, "paneer");
    await set(two, "paneer", 0);
    expect((await getCart(shop.context, two)).items).toEqual([]);
    expect((await getCart(shop.context, one)).items).toHaveLength(1);
  });

  test("moving to another city clears the address and flags the cart", async () => {
    const user = await shop.newUser();
    await add(user, "paneer");
    expect(await updateProfile(shop.context, user, { city: "Bombay" })).toMatchObject({ city: "Mumbai", address: null });
    expect((await getCart(shop.context, user)).problems).toEqual([expect.objectContaining({ code: "OTHER_CITY" })]);
  });

  test("a location outside the city is refused", async () => {
    const user = await shop.newUser();
    await expect(updateProfile(shop.context, user, { lat: 28.6, lng: 77.2 })).rejects.toEqual(code("INVALID_LOCATION"));
    await expect(updateProfile(shop.context, user, { lat: 18.5 })).rejects.toEqual(code("INVALID_LOCATION"));
  });
});
