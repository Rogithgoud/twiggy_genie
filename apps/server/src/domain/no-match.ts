import type { DishRow, RestaurantRow, SearchInput } from "./catalogue.js";
import { isOneWord, matchedWords, namesRestaurant, startsWord } from "./search-words.js";
import { checkDish, effectiveKind, isJain, type Rules } from "./safety.js";

/**
 * Why a search did not find what was asked for. Worked out from the data, so
 * that nobody, and no AI model, has to guess a reason.
 */
export type NoMatch = {
  code: "NOT_SOLD_HERE" | "CLOSED" | "DIET_OR_ALLERGY" | "TOO_EXPENSIVE" | "TOO_SLOW" | "OTHER_FILTERS";
  message: string;
};
/** One available dish in the city, with everything the reasons need. */
export type Candidate = { dish: DishRow; restaurant: RestaurantRow; open: boolean; eta: number };

const list = (words: Iterable<string>) => [...words].join(" and ").replaceAll("_", " ");

/**
 * Null when a dish that fits the whole request can be ordered. Otherwise the
 * first thing in its way, checked in a fixed order: is it sold, open, safe,
 * cheap enough, fast enough.
 */
export function explainNoMatch(input: SearchInput, words: string[], all: Candidate[], rules: Rules, city: string): NoMatch | null {
  // A restaurant called "Biryani" may not sell biryani. A word that names dishes has to be in the dish.
  const namesDishes = new Set(words.filter((word) => all.some(({ dish }) => startsWord(dish.name, word)) || COMMON_DISHES.test(word)));
  const cuisine = input.cuisine?.trim().toLowerCase();
  const wanted = all.filter(({ dish, restaurant }) => {
    const isDishToo = isOneWord(restaurant.name) && words.some((word) => namesDishes.has(word) && startsWord(restaurant.name, word));
    const target = { ...dish, food_type: effectiveKind(dish), jain: isJain(dish), restaurant_name: isDishToo ? "" : restaurant.name };
    return matchedWords(words, target).length === words.length &&
      (!cuisine || dish.cuisine.toLowerCase() === cuisine) &&
      (!input.food_type || (input.food_type === "jain" ? isJain(dish) : effectiveKind(dish) === input.food_type));
  });
  // The user named a restaurant. Do not let anyone take its name for its food.
  const onlyName = wanted.length > 0 && wanted.every(({ restaurant }) => namesRestaurant(words, restaurant.name));
  const what = onlyName ? `a restaurant called "${input.text}"`
    : input.text ? `"${input.text}"` : input.cuisine ? `${input.cuisine} food` : "this kind of food";
  if (wanted.length === 0) {
    return { code: "NOT_SOLD_HERE", message: `No restaurant in ${city} has ${what}, at any price. Dishes in the result match only a part of it.` };
  }

  const open = wanted.filter((one) => one.open || input.include_closed);
  if (open.length === 0) return { code: "CLOSED", message: `Every restaurant in ${city} that has ${what} is closed.` };

  const problems = new Set<string>();
  const safe = open.filter(({ dish }) => {
    const problem = checkDish(dish, rules);
    if (problem) problems.add({ DIET: `the ${rules.diet} diet`, ALLERGEN: `the allergy to ${list(rules.allergens)}`, ALLERGENS_NOT_DECLARED: "undeclared allergens" }[problem.code]);
    return !problem;
  });
  if (safe.length === 0) {
    return { code: "DIET_OR_ALLERGY", message: `${city} has ${what}, but all of it is ruled out by ${list(problems)}.` };
  }

  const { max_price = Infinity, max_eta = Infinity, min_rating = 0, min_spice = 0, max_spice = Infinity } = input;
  const fits = ({ dish, restaurant, eta }: Candidate) => dish.price <= max_price && eta <= max_eta &&
    restaurant.rating >= min_rating && dish.spice >= min_spice && dish.spice <= max_spice;
  if (safe.some(fits)) return null;
  const cheapest = Math.min(...safe.map(({ dish }) => dish.price));
  if (cheapest > max_price) return { code: "TOO_EXPENSIVE", message: `${city} has ${what}, but the cheapest that fits the diet and allergies costs ₹${cheapest}.` };
  const fastest = Math.min(...safe.map(({ eta }) => eta));
  if (fastest > max_eta) return { code: "TOO_SLOW", message: `${city} has ${what}, but the fastest delivery takes ${fastest} minutes.` };
  return { code: "OTHER_FILTERS", message: `${city} has ${what}, but no dish fits price, time, spice and rating together.` };
}

/** Kinds of food this user can order now: open, and within the diet and allergies. The largest choice comes first. */
export function availableKinds(all: Candidate[], rules: Rules): string[] {
  const kinds = new Map<string, number>();
  for (const { dish, open } of all) {
    if (open && !checkDish(dish, rules)) kinds.set(dish.cuisine, (kinds.get(dish.cuisine) ?? 0) + 1);
  }
  return [...kinds].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([kind]) => kind);
}

/** Dishes everyone knows, also in a city where no restaurant sells one. */
const COMMON_DISHES = /^(biryani|dosa|idli|noodle|pizza|burger|momo|roll|curry|thali|paratha|naan|roti|chaat|salad|soup|sandwich|pasta|rice)$/;
