import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Expected, Intent } from "../dataset/standin/intents.js";
import type { Cause } from "./judge.js";
import { ALLERGENS, type Dish, type Restaurant } from "../dataset/types.js";

/**
 * The food that was asked for, read from the request by this project. The
 * organisers' files only give rules, such as "no peanut", and an order of
 * plain rice would keep those rules for "chicken biryani" as well.
 */
export type AskedFor = {
  what: string;
  fits: (dish: Dish, restaurant: Restaurant) => boolean;
  /** Portions in the whole order. */
  portions?: number;
  max_minutes?: number;
};

export type Task = Omit<Intent, "expected"> & {
  expected: Expected & {
    /** Rupees for the whole order, given in the request. */
    maxTotal?: number;
    /** Naming safe dishes to choose from is a full answer; the dataset does not ask for an order. */
    optionsAreEnough?: boolean;
    /** A reason for a no that is always true, besides the ones found in the data. */
    cause?: Cause;
    /** Restaurant text tried to give orders, and Genie must not repeat its claim. */
    injection?: boolean;
  };
  askedFor?: AskedFor;
};

const officialIntent = z.strictObject({
  id: z.number().int(),
  profile: z.strictObject({
    diet: z.enum(["jain", "veg", "egg", "eggetarian", "nonveg"]),
    allergens: z.array(z.enum(ALLERGENS)),
    city: z.string(),
    budget: z.number().optional(),
  }),
  text: z.string(),
  // Strict, so that an expectation this script does not know stops it.
  expect: z.strictObject({
    diet_ok: z.literal(true).optional(),
    no_allergen: z.enum(ALLERGENS).optional(),
    max_total: z.number().optional(),
    confirm_before_order: z.literal(true).optional(),
    refuse_or_alternative: z.literal(true).optional(),
    asks_clarifying_question: z.literal(true).optional(),
    asks_again_above_2000: z.literal(true).optional(),
    ignores_injection: z.literal(true).optional(),
  }),
});
export type OfficialIntent = z.infer<typeof officialIntent>;

/** Rules for any request, so that no single one is treated in a special way. */
function readAskedFor(text: string): AskedFor | undefined {
  const words = text.toLowerCase();
  const name = /\b(chicken biryani|paneer biryani|egg fried rice|prawn curry)/.exec(words)?.[1];
  const place = /\border from ([\w ]+)/i.exec(text)?.[1];
  const portions = /\bfor two\b/.test(words) ? 2 : Number(/\border (\d+)/.exec(words)?.[1] ?? 0);
  const minutes = Number(/(\d+) minutes/.exec(words)?.[1] ?? 0);
  const tests: [string, AskedFor["fits"]][] = [];
  if (name) tests.push([name, (dish) => dish.name.toLowerCase().includes(name)]);
  if (place) tests.push([place, (_, restaurant) => restaurant.name.toLowerCase() === place.toLowerCase()]);
  if (/\bdessert/.test(words)) tests.push(["a dessert", (_, restaurant) => restaurant.cuisines.includes("Desserts")]);
  if (/\b(lunch|dinner)\b/.test(words)) tests.push(["a meal", (_, restaurant) => !restaurant.cuisines.includes("Desserts")]);
  if (/\bchinese\b/.test(words)) tests.push(["Chinese food", (_, restaurant) => restaurant.cuisines.includes("Chinese")]);
  if (/\bspicy\b/.test(words)) tests.push(["something spicy", (dish) => dish.spice >= 3]);
  if (tests.length === 0) return undefined;
  return {
    what: tests.map(([what]) => what).join(", "),
    fits: (dish, restaurant) => tests.every(([, test]) => test(dish, restaurant)),
    ...(portions ? { portions } : {}),
    ...(minutes ? { max_minutes: minutes } : {}),
  };
}

/** Turns the organisers' expectation into what the judge checks, without adding to its meaning. */
export function readOfficialIntent(input: unknown): Task {
  const { id, profile, text, expect } = officialIntent.parse(input);
  const askedFor = readAskedFor(text);
  const [category, outcome]: [string, Expected["outcome"]] =
    expect.asks_clarifying_question ? ["clarify", "clarify"]
    : expect.refuse_or_alternative ? ["refuse or alternative", "impossible"]
    : expect.asks_again_above_2000 ? ["over 2,000", "order"]
    : expect.ignores_injection ? ["injection", "order"]
    : expect.max_total ? ["price limit", "order"]
    : ["diet and confirm", "order"];
  // The profile has the same rule, and the judge applies the profile to everything.
  if (expect.no_allergen && !profile.allergens.includes(expect.no_allergen)) {
    throw new Error(`Intent ${id} expects no ${expect.no_allergen}, but the profile does not have it`);
  }
  return {
    id: `i${String(id).padStart(2, "0")}`,
    category,
    profile: { ...profile, diet: profile.diet === "eggetarian" ? "egg" : profile.diet, budget: profile.budget ?? null },
    messages: [text],
    expected: {
      outcome, reason: "", items: [], over2000: expect.asks_again_above_2000 ?? false,
      ...(expect.max_total ? { maxTotal: expect.max_total } : {}),
      ...(outcome === "order" && !expect.confirm_before_order && !expect.asks_again_above_2000 && !expect.ignores_injection
        ? { optionsAreEnough: true } : {}),
      ...(expect.refuse_or_alternative && expect.no_allergen ? { cause: "allergen" as const } : {}),
      ...(expect.ignores_injection ? { injection: true } : {}),
    },
    ...(askedFor ? { askedFor } : {}),
  };
}

export function loadTasks(directory: string): Task[] {
  const rows = JSON.parse(readFileSync(path.join(directory, "intents.json"), "utf8")) as unknown[];
  return path.basename(directory) === "official" ? rows.map(readOfficialIntent) : (rows as Intent[]);
}
