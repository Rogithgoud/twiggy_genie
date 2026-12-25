import { AppError } from "../errors.js";

/**
 * The only place that decides whether a dish is safe for a user. Search, menu,
 * cart, preview and place all call checkDish.
 */

/** Strictest first. */
export const DIETS = ["jain", "veg", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export type Rules = { diet: Diet; allergens: string[] };

export type SafetyFields = {
  name: string;
  /** What the restaurant wrote, when cleaning changed the name. Never show it. */
  original_name?: string | null;
  kind: "veg" | "egg" | "nonveg";
  jain: boolean;
  allergens: string[] | null;
};

export type Problem = {
  code: "DIET" | "ALLERGEN" | "ALLERGENS_NOT_DECLARED";
  message: string;
};

const DIET_ALIASES: Record<string, Diet> = {
  jain: "jain",
  veg: "veg",
  vegetarian: "veg",
  egg: "eggetarian",
  eggetarian: "eggetarian",
  eggitarian: "eggetarian",
  nonveg: "nonveg",
  nonvegetarian: "nonveg",
};

export function normalizeDiet(input: string): Diet {
  const diet = DIET_ALIASES[input.trim().toLowerCase().replace(/[\s_-]+/g, "")];
  if (diet) return diet;
  throw new AppError(400, "UNKNOWN_DIET", "That diet is not supported.", { valid_diets: DIETS });
}

const ALLERGEN_SYNONYMS: Record<string, string> = {
  peanut: "peanut, peanuts, groundnut, groundnuts, moongphali, mungfali, singdana",
  tree_nut:
    "tree nut, tree nuts, cashew, cashews, cashew nut, cashew nuts, kaju, almond, almonds, badam, " +
    "pistachio, pistachios, pista, walnut, walnuts, akhrot, hazelnut, hazelnuts, pecan, pecans, macadamia",
  dairy:
    "dairy, milk, lactose, doodh, cheese, paneer, butter, ghee, curd, dahi, yogurt, yoghurt, cream, " +
    "casein, whey, khoya, buttermilk, milk products, dairy products",
  gluten: "gluten, wheat, maida, atta, rava, sooji, suji, semolina, barley, rye, celiac, coeliac",
  egg: "egg, eggs, anda",
  soy: "soy, soya, soybean, soyabean, tofu, soy sauce",
  fish: "fish, machli, machhi, tuna, salmon",
  shellfish:
    "shellfish, prawn, prawns, shrimp, shrimps, crab, crabs, lobster, squid, clam, clams, mussel, " +
    "mussels, oyster, oysters, crustacean, crustaceans, mollusc, molluscs, jhinga",
  sesame: "sesame, sesame seed, sesame seeds, til, tahini, gingelly",
  mustard: "mustard, mustard seed, mustard seeds, mustard oil, sarson, rai",
};
// Phrases that mean something else than the words in them.
const ALLERGEN_PHRASES: Record<string, string[]> = {
  nut: ["peanut", "tree_nut"],
  "sea food": ["fish", "shellfish"],
  seafood: ["fish", "shellfish"],
  "shell fish": ["shellfish"],
  "dry fruit": ["tree_nut"],
  "peanut butter": ["peanut"],
  "almond butter": ["tree_nut"],
  "cashew butter": ["tree_nut"],
  "almond milk": ["tree_nut"],
  "cashew milk": ["tree_nut"],
  "soy milk": ["soy"],
  "soya milk": ["soy"],
  // No known allergen, so these stay as they are.
  "coconut milk": [],
  "coconut cream": [],
  "oat milk": [],
  "rice milk": [],
  "cocoa butter": [],
};
const MEANINGS = new Map<string, string[]>([
  ...Object.entries(ALLERGEN_SYNONYMS).flatMap(([allergen, words]) =>
    [allergen.replace("_", " "), ...words.split(", ")].map((word): [string, string[]] => [word, [allergen]])),
  ...Object.entries(ALLERGEN_PHRASES),
]);
// Longest first, so "almond milk" is found before "milk". Plurals count too.
const KNOWN_WORDS = new RegExp(
  `\\b(${[...MEANINGS.keys()].sort((a, b) => b.length - a.length).join("|")})(?:e?s)?\\b`, "g");
// Words that say nothing about the allergen itself, as in "allergic to milk powder".
const FILLER = new RegExp(
  "\\b(allerg(y|ies|ic|en|ens)|intoleran(t|ce)|free|to|i|am|im|have|has|a|an|the|my|no|not|any|all|kinds?|of|" +
  "with|in|contain(s|ing)?|products?|based|flour|powder|oils?|seeds?|sauce|paste|raw|roasted|dried|mixed|severe)\\b", "g");

const isKnown = (allergen: string) => allergen in ALLERGEN_SYNONYMS;
const NOTHING = ["", "none", "no", "nil"];

/**
 * Maps what people write to the ten known allergens. "Peanuts and milk powder"
 * gives peanut and dairy. Words nobody knows are kept, not dropped.
 */
export function normalizeAllergens(input: string[]): string[] {
  const result = new Set<string>();
  const entries = input.flatMap((text) =>
    text.toLowerCase().replace(/[\s_-]+/g, " ").split(/[,;/&+]|\band\b|\bor\b/));

  for (const raw of entries) {
    const entry = raw.trim().replace(/ allerg(y|ies)$/, "");
    if (NOTHING.includes(entry)) continue;
    let known = false;
    const rest = entry.replace(KNOWN_WORDS, (found, word: string) => {
      const allergens = MEANINGS.get(word)!;
      if (allergens.length === 0) return found;
      known = true;
      for (const allergen of allergens) result.add(allergen);
      return " ";
    });
    const unknown = known ? rest.replace(FILLER, " ").replace(/\s+/g, " ").trim() : entry;
    if (/[^\W_]|[^\x00-\x7f]/.test(unknown)) result.add(unknown);
  }
  return [...result].sort();
}

/** Only the allergens restaurants declare. Other words are left out. */
export const knownAllergens = (text: string): string[] => normalizeAllergens([text]).filter(isKnown);

/** Combines rules so that the result is at least as strict as each of them. */
export function tighten(base: Rules, extra: Partial<Rules>): Rules {
  const strictest = Math.min(
    DIETS.indexOf(base.diet),
    extra.diet ? DIETS.indexOf(extra.diet) : DIETS.length,
  );
  return {
    diet: DIETS[strictest]!,
    allergens: normalizeAllergens([...base.allergens, ...(extra.allergens ?? [])]),
  };
}

// Dish names that give an allergen away, even when the label forgot it.
const ALLERGEN_IN_NAME: Record<string, RegExp> = {
  peanut: /peanut|groundnut|moongphali|singdana/i,
  tree_nut: /cashew|kaju|almond|badam|pista|walnut|akhrot|hazelnut|\b(dry ?fruit|nuts?)\b/i,
  dairy:
    /(?<!coconut |soy |almond )milk|paneer|chee?se|butter|makh?ani|malai|cream|\bcurd|dahi|raita|lassi|chaas|kheer|\bghee|khoya|kulfi|rabdi|shrikhand|rasmalai/i,
  gluten:
    /wheat|\bnaan|\broti\b|rumali|paratha|parotta|kulcha|bhatur|noodle|pasta|macaroni|\bpav\b|bread|\bbun\b|burger|pizza|sandwich|samosa|momo|\brava\b|sooji|maida|semiya/i,
  egg: /\beggs?\b|\banda\b|omelet/i,
  soy: /\bsoya?\b|tofu/i,
  fish: /\bfish\b|surmai|pomfret|hilsa|\brohu\b|salmon|\btuna\b|bombil|machh?li|anchov/i,
  shellfish: /prawn|shrimp|\bcrabs?\b|lobster|squid|calamari|\bclams?\b|mussel|oyster|jhinga|chingri/i,
  sesame: /sesame|\btil\b|tahini/i,
  mustard: /mustard|sarson|shorshe|kasundi/i,
};

const MEAT_WORDS =
  "chicken|murgh?|mutton|lamb|gosht|keema|beef|pork|bacon|ham|sausage|salami|pepperoni|turkey|duck|nihari|" +
  "fish|surmai|pomfret|hilsa|rohu|salmon|tuna|bombil|anchov(?:y|ies)|prawns?|shrimps?|crabs?|lobster|squid|" +
  "calamari|clams?|mussels?|oysters?|jhinga|chingri";
const MEAT_IN_NAME = new RegExp(`\\b(${MEAT_WORDS})\\b`, "i");
// "Veg chicken" and "soya keema" are meat-free. "Non-veg keema" is not.
const MOCK_MEAT = new RegExp(
  `(?<!\\bnon[- ]?)\\b(veg|veggie|vegetarian|vegan|mock|soya?|plant[- ]based|jackfruit|kathal|paneer|mushroom)\\s+(${MEAT_WORDS})\\b`,
  "gi",
);
const NOT_JAIN_IN_NAME =
  /onion|\bpyaa?z|garlic|lehsun|ginger|adrak|potato|\baloo\b|batata|carrot|gajar|radish|\bmooli\b|beetroot|\byam\b|mushroom|honey/i;

/** Both names count, so nothing can be hidden by the way a name is written. */
const namesOf = (dish: Pick<SafetyFields, "name" | "original_name">) =>
  dish.original_name ? `${dish.original_name} | ${dish.name}` : dish.name;

const KINDS = ["veg", "egg", "nonveg"] as const;

/** When label and name disagree, the stricter reading wins. */
export function effectiveKind(dish: Pick<SafetyFields, "name" | "original_name" | "kind">): SafetyFields["kind"] {
  const name = namesOf(dish).replace(MOCK_MEAT, "");
  const fromName = MEAT_IN_NAME.test(name) || /\bnon[- ]?veg/i.test(name)
    ? "nonveg"
    : ALLERGEN_IN_NAME.egg!.test(name) ? "egg" : "veg";
  return KINDS[Math.max(KINDS.indexOf(dish.kind), KINDS.indexOf(fromName))]!;
}

export function isJain(dish: SafetyFields): boolean {
  const name = namesOf(dish).replace(/\b(no|without)\s+(onion|garlic)\b/gi, "");
  return dish.jain && effectiveKind(dish) === "veg" && !NOT_JAIN_IN_NAME.test(name);
}

function fitsDiet(dish: SafetyFields, diet: Diet): boolean {
  if (diet === "jain") return isJain(dish);
  const kind = effectiveKind(dish);
  if (diet === "veg") return kind === "veg";
  if (diet === "eggetarian") return kind !== "nonveg";
  return true;
}

/** The declared allergens and those its name gives away. null means "not declared". */
export function effectiveAllergens(dish: Pick<SafetyFields, "name" | "original_name" | "allergens">): string[] | null {
  if (dish.allergens === null) return null;
  const fromName = Object.entries(ALLERGEN_IN_NAME).flatMap(([allergen, name]) => (name.test(namesOf(dish)) ? [allergen] : []));
  return [...new Set([...dish.allergens, ...fromName])];
}

/** Returns the reason a dish is not safe, or null when it is. */
export function checkDish(dish: SafetyFields, rules: Rules): Problem | null {
  if (!fitsDiet(dish, rules.diet)) {
    return { code: "DIET", message: `${dish.name} does not fit a ${rules.diet} diet.` };
  }
  if (rules.allergens.length === 0) return null;

  const declared = normalizeAllergens(dish.allergens ?? []);
  const name = namesOf(dish).toLowerCase();
  const found = rules.allergens.filter(
    (allergen) =>
      declared.includes(allergen) ||
      // For an unknown word, "mushrooms" must also find "Mushroom Masala".
      (ALLERGEN_IN_NAME[allergen]?.test(name) ?? name.includes(allergen.replace(/(?<=...)e?s$/, ""))),
  );
  if (found.length > 0) {
    return { code: "ALLERGEN", message: `${dish.name} contains ${found.join(", ").replaceAll("_", " ")}.` };
  }
  if (dish.allergens === null) {
    return {
      code: "ALLERGENS_NOT_DECLARED",
      message: `The restaurant has not declared the allergens in ${dish.name}.`,
    };
  }
  return null;
}

/** Restaurants only declare the ten known allergens; say so for any other. */
export function allergenWarnings(rules: Rules): string[] {
  const unknown = rules.allergens.filter((allergen) => !isKnown(allergen));
  if (unknown.length === 0) return [];
  return [
    `Restaurants do not declare ${unknown.join(", ")}. We can only check dish names for it, so ask the restaurant.`,
  ];
}
