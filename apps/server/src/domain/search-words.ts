import { MILD, SPICY } from "./spice.js";

/**
 * Understands search text the way people write it: "something spicy", "biryani
 * for two". Words that say nothing about the food are left out.
 */

const FILLER = new Set((
  "a an and any anything are light around at be best bring buy can cheap cuisine could craving crave deliver delivered " +
  "delicious delivery dinner breakfast brunch lunch supper snack snacks dish dishes do eat eating fast feel find food " +
  "foods for from get give good great have hungry i im in is it item items just kind like lot lots love main make me " +
  "meal meals menu my near nearby need new nice now of on or order ordering our people per person persons place places " +
  "please plate plates portion quick quickly recommend restaurant restaurants serve serves serving show some someone " +
  "something somewhere style suggest tasty that the these thing things this time to today tomorrow tonight try two one " +
  "three four five six seven eight nine ten under up us very want wanna we what whats whatever which will with would yummy " +
  "you your below less than more rs inr rupee rupees minutes mins couple family friends kids really super"
).split(" "));

// Words about the dish itself instead of its name.
type Target = {
  name: string;
  cuisine: string;
  restaurant_name: string;
  spice: number;
  food_type: "veg" | "egg" | "nonveg";
  jain: boolean;
};
export const MEANING: Record<string, (dish: Target) => boolean> = {
  spicy: (dish) => dish.spice >= SPICY,
  mild: (dish) => dish.spice <= MILD,
  veg: (dish) => dish.food_type === "veg",
  nonveg: (dish) => dish.food_type === "nonveg",
  jain: (dish) => dish.jain,
};
const SAME: Record<string, string> = {
  vegetarian: "veg", veggie: "veg", nonvegetarian: "nonveg", spiciest: "spicy", spicier: "spicy",
  biriyani: "biryani", briyani: "biryani", biriani: "biryani", panner: "paneer", chilly: "chilli",
  mithai: "sweet", meetha: "sweet",
};

/** "curries" and "dosas" must find "Curry" and "Dosa". */
const singular = (word: string) =>
  word.length < 4 ? word : word.replace(/ies$/, "y").replace(/(?<=ch|sh|x)es$/, "").replace(/(?<!s)s$/, "");

export function searchWords(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/\bnon[\s-]*(?=veg)/g, "non")
    .replace(/\b(not|less|no|without)( (too|very|so|much|that))* (spicy|spice)\b/g, "mild")
    // "biryani without egg" is not a search for egg.
    .replace(/\b(no|not|without)\s+[\p{L}\p{M}]+/gu, " ")
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((word) => word.length > 1 && !/^\d+$/.test(word) && !FILLER.has(word))
    .map((word) => SAME[word] ?? singular(word))
    .map((word) => SAME[word] ?? word);
  return [...new Set(words)];
}

/** A word counts from its start: "egg" finds "Eggs" but not "Veggie". */
export const startsWord = (text: string, word: string) =>
  text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).some((part) => part.startsWith(word) || singular(part).startsWith(word));

const nameWords = (name: string) =>
  name.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((part) => part && !/^\d+$/.test(part) && !FILLER.has(part));

/**
 * True when the text has the whole name, numbers aside: "sweet corner" names
 * "Sweet Corner 85", but "sweet" is a wish for food. Restaurants choose their
 * names, so a name says nothing about what they sell.
 */
export const namesRestaurant = (words: string[], name: string): boolean => {
  const parts = nameWords(name);
  return parts.length > 0 && parts.every((part) => words.some((word) => startsWord(part, word)));
};
/** One word can be a name and a dish at once, two or more are a name. */
export const isOneWord = (name: string) => nameWords(name).length === 1;

const weight = (word: string, dish: Target, named: boolean): number => {
  const meaning = MEANING[word];
  if (meaning) return meaning(dish) ? 2 : 0;
  if (startsWord(dish.name, word)) return 3;
  if (startsWord(dish.cuisine, word) || (word === "sweet" && startsWord(dish.cuisine, "dessert"))) return 2;
  return named && startsWord(dish.restaurant_name, word) ? 1 : 0;
};

/** The words this dish matches. */
export const matchedWords = (words: string[], dish: Target): string[] => {
  const named = namesRestaurant(words, dish.restaurant_name);
  return words.filter((word) => weight(word, dish, named) > 0);
};

/** A match in the name counts more than one in the cuisine or the restaurant. */
export const scoreMatch = (words: string[], dish: Target): number => {
  const named = namesRestaurant(words, dish.restaurant_name);
  return words.reduce((sum, word) => sum + weight(word, dish, named), 0);
};
