import { expect, test } from "vitest";
import { matchedWords, searchWords } from "./search-words.js";

test.each([
  ["something spicy", ["spicy"]],
  ["biryani for two", ["biryani"]],
  ["I want 2 plates of masala dosas please", ["masala", "dosa"]],
  ["non-veg curries under 300 rupees", ["nonveg", "curry"]],
  ["not too spicy noodles", ["mild", "noodle"]],
  ["fried rice without egg", ["fried", "rice"]],
  ["What's good near me?", []],
  ["", []],
  ["something for dinner", []],
])("%j", (text, words) => {
  expect(searchWords(text)).toEqual(words);
});

test("words match from their start, in singular or plural", () => {
  const dish = {
    name: "French Fries", cuisine: "Fast Food", restaurant_name: "Veggie Hub", spice: 3, food_type: "veg", jain: false,
  } as const;
  expect(matchedWords(["fry", "spicy", "veg", "egg", "jain", "hub"], dish)).toEqual(["fry", "spicy", "veg", "hub"]);
});
