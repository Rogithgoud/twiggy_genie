import { describe, expect, test } from "vitest";
import {
  allergenWarnings, checkDish, effectiveKind, isJain, normalizeAllergens, normalizeDiet, tighten,
  type Diet, type SafetyFields,
} from "./safety.js";

const dish = (name: string, more: Partial<SafetyFields> = {}): SafetyFields => ({
  name, kind: "veg", jain: false, allergens: [], ...more,
});
const problem = (d: SafetyFields, diet: Diet, allergens: string[] = []) =>
  checkDish(d, { diet, allergens })?.code ?? "ok";

describe("diet", () => {
  test.each<[string, Partial<SafetyFields>, Record<Diet, boolean>]>([
    ["Jain Dal", { jain: true }, { jain: true, veg: true, eggetarian: true, nonveg: true }],
    ["Aloo Gobi", {}, { jain: false, veg: true, eggetarian: true, nonveg: true }],
    ["Egg Rice", { kind: "egg" }, { jain: false, veg: false, eggetarian: true, nonveg: true }],
    ["Fish Fry", { kind: "nonveg" }, { jain: false, veg: false, eggetarian: false, nonveg: true }],
  ])("%s", (name, fields, expected) => {
    for (const [diet, allowed] of Object.entries(expected)) {
      expect(problem(dish(name, fields), diet as Diet), diet).toBe(allowed ? "ok" : "DIET");
    }
  });

  test.each([
    ["Chicken Biryani", "nonveg"], ["Prawn Curry", "nonveg"], ["Non-Veg Chicken Platter", "nonveg"],
    ["Non Veg Keema", "nonveg"], ["Veg Chicken and Mutton Combo", "nonveg"], ["Masala Omelette", "egg"],
    ["Veg Chicken", "veg"], ["Soya Keema", "veg"], ["Eggplant Curry", "veg"], ["Eggless Cake", "veg"],
    ["Hamburger Style Paneer", "veg"],
  ])("%s labelled veg is read as %s", (name, kind) => {
    expect(effectiveKind(dish(name))).toBe(kind);
  });

  test("a strict label is never softened by a harmless name", () => {
    expect(effectiveKind(dish("Veg Chicken", { kind: "nonveg" }))).toBe("nonveg");
    expect(effectiveKind(dish("House Special", { kind: "egg" }))).toBe("egg");
  });

  test("a Jain label is ignored when the name shows it is wrong", () => {
    expect(isJain(dish("Onion Pakoda", { jain: true }))).toBe(false);
    expect(isJain(dish("Aloo Paratha", { jain: true }))).toBe(false);
    expect(isJain(dish("Paneer Masala (No Onion No Garlic)", { jain: true }))).toBe(true);
  });

  test("diet words are understood, unknown ones refused", () => {
    expect(["Vegetarian", "non-veg", "EGG", "jain"].map(normalizeDiet)).toEqual(["veg", "nonveg", "eggetarian", "jain"]);
    expect(() => normalizeDiet("vegan")).toThrow("not supported");
  });
});

describe("allergens", () => {
  test("synonyms map to one name and unknown words are kept", () => {
    expect(normalizeAllergens(["Groundnuts", "milk", "Lactose", "wheat", "prawns", "cashew"]))
      .toEqual(["dairy", "gluten", "peanut", "shellfish", "tree_nut"]);
    expect(normalizeAllergens(["nuts"])).toEqual(["peanut", "tree_nut"]);
    expect(normalizeAllergens(["tree_nut", "tree-nuts", "peanut allergy"])).toEqual(["peanut", "tree_nut"]);
    expect(normalizeAllergens(["Kiwi", " ", "none"])).toEqual(["kiwi"]);
  });

  test.each([
    ["seafood", ["fish", "shellfish"]], ["Sea Food", ["fish", "shellfish"]], ["shell fish", ["shellfish"]],
    ["peanuts and milk", ["dairy", "peanut"]], ["milk/eggs & soya", ["dairy", "egg", "soy"]],
    ["wheat, sesame", ["gluten", "sesame"]], ["peanut butter", ["peanut"]], ["sesame oil", ["sesame"]],
    ["wheat flour", ["gluten"]], ["milk powder", ["dairy"]], ["nuts and dairy", ["dairy", "peanut", "tree_nut"]],
    ["mixed nuts", ["peanut", "tree_nut"]], ["dry fruits", ["tree_nut"]], ["allergic to prawns", ["shellfish"]],
    ["lactose-intolerant", ["dairy"]], ["almond milk", ["tree_nut"]], ["coconut milk", ["coconut milk"]],
    ["coconut milk and milk", ["coconut milk", "dairy"]], ["strawberry milk", ["dairy", "strawberry"]],
    ["red meat", ["red meat"]], ["eggplant", ["eggplant"]], ["nutmeg", ["nutmeg"]], ["coconut", ["coconut"]],
  ])("%s means %j", (text, expected) => {
    expect(normalizeAllergens([text])).toEqual(expected);
    expect(normalizeAllergens(expected)).toEqual(expected); // cleaning twice changes nothing
  });

  test("an unknown word in the plural still finds the dish name", () => {
    expect(problem(dish("Mushroom Masala"), "nonveg", ["mushrooms"])).toBe("ALLERGEN");
  });

  test("declared allergens block a dish, also under another name", () => {
    expect(problem(dish("Curry", { allergens: ["peanut"] }), "nonveg", ["peanut"])).toBe("ALLERGEN");
    expect(problem(dish("Curry", { allergens: ["groundnut"] }), "nonveg", ["peanut"])).toBe("ALLERGEN");
    expect(problem(dish("Curry", { allergens: ["dairy"] }), "nonveg", ["peanut"])).toBe("ok");
  });

  test.each([
    ["Paneer Tikka", "dairy"], ["Kaju Curry", "tree_nut"], ["Butter Naan", "gluten"], ["Chilli Tofu", "soy"],
    ["Prawn Fry", "shellfish"], ["Surmai Fry", "fish"], ["Egg Roll", "egg"], ["Groundnut Chutney", "peanut"],
    ["Til Ladoo", "sesame"], ["Sarson Ka Saag", "mustard"], ["Kiwi Salad", "kiwi"],
  ])("%s gives %s away in its name", (name, allergen) => {
    expect(problem(dish(name), "nonveg", [allergen])).toBe("ALLERGEN");
  });

  test("coconut milk is not dairy and eggplant is not egg", () => {
    expect(problem(dish("Coconut Milk Curry"), "nonveg", ["dairy"])).toBe("ok");
    expect(problem(dish("Eggplant Curry"), "nonveg", ["egg"])).toBe("ok");
  });

  test("undeclared allergens block a dish only for people with an allergy", () => {
    const undeclared = dish("House Rice", { allergens: null });
    expect(problem(undeclared, "nonveg", ["peanut"])).toBe("ALLERGENS_NOT_DECLARED");
    expect(problem(undeclared, "nonveg")).toBe("ok");
  });

  test("allergens nobody declares come with a warning", () => {
    expect(allergenWarnings({ diet: "veg", allergens: ["peanut"] })).toEqual([]);
    expect(allergenWarnings({ diet: "veg", allergens: ["kiwi"] })[0]).toContain("kiwi");
  });
});

test("extra rules tighten and never loosen", () => {
  const base = { diet: "veg" as const, allergens: ["peanut"] };
  expect(tighten(base, { diet: "nonveg", allergens: [] })).toEqual(base);
  expect(tighten(base, { diet: "jain", allergens: ["dairy"] })).toEqual({ diet: "jain", allergens: ["dairy", "peanut"] });
});
