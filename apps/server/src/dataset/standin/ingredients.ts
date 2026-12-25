import type { Allergen, Dish } from "../types.js";

/**
 * Every ingredient the dish list may use, with what it means for safety.
 * An ingredient missing from here stops the build, so none is ever ignored.
 *
 * Tags: an allergen name; "meat" or "egg" for the dish kind; "notjain" for
 * root vegetables, mushroom and honey; "hot1".."hot3" for chilli heat.
 * When a shop-bought ingredient often contains an allergen, it is tagged.
 */
const TAGS: Record<string, string> = {
  // Dairy
  milk: "dairy", curd: "dairy", cream: "dairy", butter: "dairy", ghee: "dairy",
  paneer: "dairy", cheese: "dairy", khoya: "dairy", buttermilk: "dairy",
  "condensed milk": "dairy", "ice cream": "dairy tree_nut", chhena: "dairy",
  chocolate: "dairy soy tree_nut", "eggless mayo": "dairy soy mustard",
  // Grains with gluten. Asafoetida (hing) is usually cut with wheat flour.
  "wheat flour": "gluten", maida: "gluten", semolina: "gluten", noodles: "gluten",
  vermicelli: "gluten", pav: "gluten dairy", bread: "gluten dairy", hing: "gluten",
  // Nuts and seeds
  peanut: "peanut", cashew: "tree_nut", almond: "tree_nut", pistachio: "tree_nut",
  sesame: "sesame", "sesame oil": "sesame", "mustard seeds": "mustard",
  "mustard oil": "mustard", "mustard paste": "mustard",
  "pickle spice": "mustard gluten hot1",
  // Soy and sauces
  "soy sauce": "soy gluten", tofu: "soy", "soya chunks": "soy",
  "schezwan sauce": "soy gluten notjain hot3", "oyster sauce": "shellfish soy gluten meat",
  ketchup: "notjain", "chilli sauce": "notjain hot1",
  // Animal products
  egg: "egg", chicken: "meat", mutton: "meat", fish: "fish meat", prawn: "shellfish meat",
  crab: "shellfish meat", squid: "shellfish meat", "fish sauce": "fish meat",
  honey: "notjain",
  "fried onion": "notjain",
  // Not used in Jain food
  onion: "notjain", garlic: "notjain", ginger: "notjain", potato: "notjain",
  carrot: "notjain", radish: "notjain", beetroot: "notjain", yam: "notjain",
  "spring onion": "notjain", mushroom: "notjain",
  // Heat
  "green chilli": "hot1", "red chilli": "hot1", "black pepper": "hot1", "many chillies": "hot3",
};

// Ingredients with no safety tag.
const PLAIN = new Set(
  `rice, rice flour, poha, sabudana, corn, cornflour, millet flour, toor dal, chana dal, moong dal,
  urad dal, masoor dal, rajma, chickpeas, gram flour, sprouts, tomato, spinach, peas, cauliflower, cabbage,
  capsicum, okra, brinjal, bottle gourd, beans, pumpkin, raw banana, jackfruit, fenugreek, mustard greens,
  broccoli, cucumber, coconut, coconut milk, curry leaves, tamarind, kokum, lemon, coriander, mint,
  garam masala, cumin, turmeric, fennel, black salt, poppy seeds, cardamom, saffron, rose, sugar, jaggery,
  vinegar, tea, coffee, soda, water, mango, banana, pineapple, watermelon, orange, raisins, papdi chutney,
  betel leaf, basil seeds, oil`
    .split(",")
    .map((name) => name.trim()),
);

export function tagsOf(ingredient: string): string[] {
  const tags = TAGS[ingredient];
  if (tags) return tags.split(" ");
  if (PLAIN.has(ingredient)) return [];
  throw new Error(`Unknown ingredient "${ingredient}": add it to ingredients.ts`);
}

export type SafetyFields = Pick<Dish, "kind" | "jain" | "spice"> & { allergens: Allergen[] };

const NOT_ALLERGENS = new Set(["meat", "notjain", "hot1", "hot2", "hot3"]);

export function deriveSafety(ingredients: string[]): SafetyFields {
  const tags = ingredients.flatMap(tagsOf);
  const has = (tag: string) => tags.includes(tag);
  const kind = has("meat") ? "nonveg" : has("egg") ? "egg" : "veg";
  const heat = tags
    .filter((tag) => tag.startsWith("hot"))
    .reduce((sum, tag) => sum + Number(tag.slice(3)), 0);

  return {
    kind,
    jain: kind === "veg" && !has("notjain"),
    // Counted in steps from mild to hot, then put on the 0 to 5 scale.
    spice: [0, 1, 3, 5][Math.min(heat, 3)]!,
    allergens: [...new Set(tags.filter((tag) => !NOT_ALLERGENS.has(tag)))].sort() as Allergen[],
  };
}
