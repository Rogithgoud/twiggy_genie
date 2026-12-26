import { expect, test } from "vitest";
import { matchedWords, namesRestaurant, searchWords } from "./search-words.js";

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


const found = (text: string, name: string, cuisine: string, restaurant_name: string) =>
  matchedWords(searchWords(text), { name, cuisine, restaurant_name, spice: 1, food_type: "veg", jain: false });

test("a restaurant's name counts only when the user names the restaurant", () => {
  expect(found("sweet", "Fish Fry", "Seafood", "Sweet Express 40")).toEqual([]);
  expect(found("biryani", "Quinoa Salad", "Healthy", "Biryani Hub 70")).toEqual([]);
  expect(found("something from sweet express", "Fish Fry", "Seafood", "Sweet Express 40")).toEqual(["sweet", "express"]);
  expect(namesRestaurant(searchWords("order from Spice House 7"), "Spice Kitchen 79")).toBe(false);
  expect(namesRestaurant(searchWords("anything"), "123")).toBe(false);
});
test("something sweet is a dessert", () => {
  expect(found("something sweet", "Gulab Jamun", "Desserts", "Dosa Cafe")).toEqual(["sweet"]);
  expect(found("mithai", "Gulab Jamun", "Desserts", "Dosa Cafe")).toEqual(["sweet"]);
  expect(found("sweet corn soup", "Sweet Corn Soup", "Chinese", "Dosa Cafe")).toEqual(["sweet", "corn", "soup"]);
});
