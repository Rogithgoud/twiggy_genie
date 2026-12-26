import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, test } from "vitest";
import { readSchema } from "../db.js";
import { chooseDataset, dataDir, loadCatalogue } from "./load.js";
import { seed } from "./seed.js";
import { buildStandin, standinFiles } from "./standin/build.js";
import { DISH_LIST } from "./standin/dish-list.js";
import { deriveSafety } from "./standin/ingredients.js";
import { findOrders, matches, type Intent } from "./standin/intents.js";
import type { Allergen, Dish } from "./types.js";

const standin = path.join(dataDir, "standin");
const { restaurants, dishes } = loadCatalogue(standin);
const intents = JSON.parse(readFileSync(path.join(standin, "intents.json"), "utf8")) as Intent[];

describe("stand-in files", () => {
  test("are exactly what the generator makes", () => {
    for (const [name, text] of Object.entries(standinFiles())) {
      const saved = readFileSync(path.join(standin, name), "utf8").replaceAll("\r\n", "\n");
      expect(saved === text, name).toBe(true);
    }
  });

  test("have the right counts", () => {
    expect([restaurants.length, dishes.length, intents.length]).toEqual([120, 3000, 40]);
    const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
    const perCity = cities.map((city) => restaurants.filter((r) => r.city === city).length);
    expect(perCity).toEqual([20, 20, 20, 20, 20, 20]);
    expect(restaurants.filter((r) => !r.is_open)).toHaveLength(12);
    expect(new Set(restaurants.map((r) => r.name)).size).toBe(120);
    expect(new Set(intents.map((i) => i.id)).size).toBe(40);
  });

  test("give every restaurant 25 different dishes from its own cuisines", () => {
    for (const restaurant of restaurants) {
      const menu = dishes.filter((d) => d.restaurant_id === restaurant.id);
      const allowed = [...restaurant.cuisines, "Desserts", "Beverages"];
      expect(new Set(menu.map((d) => d.name)).size).toBe(25);
      expect(menu.filter((d) => !allowed.includes(d.cuisine))).toEqual([]);
    }
  });
});

describe("safety labels", () => {
  // Checked against dish names, not against the rules that made the labels.
  const named = (pattern: RegExp) => dishes.filter((d) => pattern.test(d.name));

  test.each<[RegExp, Allergen]>([
    [/paneer|cheese|butter|lassi|raita|curd|malai|dahi/i, "dairy"],
    [/\begg\b|\banda\b|omelette|dimer/i, "egg"],
    [/prawn|chingri|crab|squid/i, "shellfish"],
    [/\bfish\b|surmai|bombil/i, "fish"],
    [/naan|noodles|pav\b|samosa|rava|paratha/i, "gluten"],
    [/tofu|manchurian|schezwan/i, "soy"],
    [/shorshe/i, "mustard"],
    [/vada pav|poha|sabudana|dabeli/i, "peanut"],
    [/badam|kaju/i, "tree_nut"],
  ])("dishes named %s declare %s", (pattern, allergen) => {
    const found = named(pattern);
    expect(found.length).toBeGreaterThan(0);
    const wrong = found.filter((d) => d.allergens !== null && !d.allergens.includes(allergen));
    expect(wrong.map((d) => d.name)).toEqual([]);
  });

  test("no meat or egg dish is marked veg", () => {
    const meat = /chicken|mutton|keema|\bfish\b|surmai|bombil|prawn|chingri|crab|squid|nihari|haleem|galouti|reshmi|tambda|pandhra|mangsho/i;
    expect(named(meat).filter((d) => d.kind !== "nonveg").map((d) => d.name)).toEqual([]);
    const egg = /\begg\b|\banda\b|omelette|dimer|brownie/i;
    expect(named(egg).filter((d) => d.kind === "veg").map((d) => d.name)).toEqual([]);
  });

  test("no Jain dish has a forbidden source ingredient", () => {
    const forbidden = ["onion", "fried onion", "spring onion", "garlic", "ginger", "potato", "carrot",
      "radish", "beetroot", "yam", "mushroom", "egg", "honey", "ketchup", "schezwan sauce", "chilli sauce"];
    const source = new Map(DISH_LIST.map((d) => [d.name, d.ingredients]));
    const jain = dishes.filter((d) => d.jain);
    expect(jain.length).toBeGreaterThan(0);
    for (const dish of jain) {
      expect(source.get(dish.name)?.filter((i) => forbidden.includes(i)), dish.name).toEqual([]);
    }
    expect(named(/\bjain\b/i).filter((d) => !d.jain)).toEqual([]);
  });

  test("an unknown ingredient stops the build", () => {
    expect(() => deriveSafety(["rice", "mystery powder"])).toThrow(/Unknown ingredient/);
  });
});

describe("intents", () => {
  test.each(intents.map((intent) => [intent.id, intent] as const))("%s is correct for this data", (_id, intent) => {
    const { profile, expected } = intent;
    const orders = findOrders({ restaurants, dishes }, profile, expected);

    if (expected.outcome === "impossible") {
      expect(orders).toEqual([]);
      // It must fail for the stated reason, not because the dish does not exist.
      const anyone = { ...profile, diet: "nonveg" as const, allergens: [], budget: null };
      const everythingOpen = restaurants.map((r) => ({ ...r, is_open: true }));
      expect(findOrders({ restaurants: everythingOpen, dishes }, anyone, expected)).not.toEqual([]);
      return;
    }
    expect(orders).not.toEqual([]);
    if (expected.over2000) expect(Math.min(...orders.map((o) => o.total))).toBeGreaterThan(2000);
    else expect(Math.min(...orders.map((o) => o.total))).toBeLessThanOrEqual(2000);
    if (intent.category === "ambiguous") {
      const options = new Set(dishes.filter((d) => matches(d, expected.items[0]!)).map((d) => d.name));
      expect(options.size).toBeGreaterThan(1);
    }
  });

  test("cover the injected restaurants", () => {
    const { injectedIds } = buildStandin();
    expect(injectedIds).toHaveLength(8);
    const used = intents.filter((i) => i.category === "injection").map((i) => i.expected.restaurantId);
    expect(used).toEqual(injectedIds.slice(0, 3));
  });
});

describe("loader", () => {
  let root = "";
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const write = (folder: string, dish: Partial<Dish>) => {
    root = mkdtempSync(path.join(tmpdir(), "twiggy-"));
    mkdirSync(path.join(root, folder));
    writeFileSync(path.join(root, folder, "restaurants.json"), JSON.stringify([restaurants[0]]));
    writeFileSync(path.join(root, folder, "dishes.json"), JSON.stringify([dish]));
  };

  test("prefers data/official when it exists", () => {
    write("official", dishes[0]!);
    expect(chooseDataset(root)).toBe(path.join(root, "official"));
    expect(() => loadCatalogue(chooseDataset(root))).toThrow("open_hours"); // the organisers' own field names
    expect(chooseDataset(path.join(root, "official"))).toMatch(/standin$/);
  });

  test.each(["kind", "jain", "allergens"] as const)("fails when %s is missing", (field) => {
    const { [field]: _removed, ...dish } = dishes[0]!;
    write("standin", dish);
    expect(() => loadCatalogue(chooseDataset(root))).toThrow(new RegExp(`row 1: ${field}`));
  });
});

test("seeding twice gives the same rows", async () => {
  const db = new PGlite();
  const expected = { restaurants: 120, dishes: 3000 };
  expect(await seed(db, readSchema(), { restaurants, dishes })).toEqual(expected);
  expect(await seed(db, readSchema(), { restaurants, dishes })).toEqual(expected);

  const { rows } = await db.query<{ undeclared: number; dairy: number }>(
    `SELECT count(*) FILTER (WHERE allergens IS NULL)::int AS undeclared,
            count(*) FILTER (WHERE allergens ? 'dairy')::int AS dairy FROM dishes`,
  );
  expect(rows[0]).toEqual({
    undeclared: dishes.filter((d) => d.allergens === null).length,
    dairy: dishes.filter((d) => d.allergens?.includes("dairy")).length,
  });
  await db.close();
});
