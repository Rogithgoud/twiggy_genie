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
    "casein, whey, khoya, milk products, dairy products",
  gluten: "gluten, wheat, maida, atta, rava, sooji, suji, semolina, barley, rye, celiac, coeliac",
  egg: "egg, eggs, anda",
  soy: "soy, soya, soybean, soybeans, soyabean, soyabeans, tofu, soy sauce",
  fish: "fish, machli, machhi, tuna, salmon",
  shellfish:
    "shellfish, prawn, prawns, shrimp, shrimps, crab, crabs, lobster, squid, clam, clams, mussel, " +
    "mussels, oyster, oysters, crustacean, crustaceans, mollusc, molluscs, jhinga",
  sesame: "sesame, sesame seed, sesame seeds, til, tahini, gingelly",
  mustard: "mustard, mustard seed, mustard seeds, mustard oil, sarson, rai",
};
const CANONICAL = new Map(
  Object.entries(ALLERGEN_SYNONYMS).flatMap(([allergen, words]) => [
    [allergen, allergen] as const,
    ...words.split(", ").map((word) => [word, allergen] as const),
  ]),
);

const isKnown = (allergen: string) => allergen in ALLERGEN_SYNONYMS;

/** Maps words to the ten known allergens. Unknown words are kept, not dropped. */
export function normalizeAllergens(input: string[]): string[] {
  const result = new Set<string>();
  for (const raw of input) {
    const word = raw.trim().toLowerCase().replace(/[\s-]+/g, " ").replace(/ allerg(y|ies)$/, "");
    if (!word || word === "none") continue;
    if (word === "nut" || word === "nuts") {
      result.add("peanut").add("tree_nut");
    } else {
      result.add(CANONICAL.get(word) ?? word);
    }
  }
  return [...result].sort();
}

/** Combines rules so that the result is at least as strict as each of them. */
export function tighten(base: Rules, extra: Partial<Rules>): Rules {
  const strictest = Math.min(
    DIETS.indexOf(base.diet),
    extra.diet ? DIETS.indexOf(extra.diet) : DIETS.length,
  );
  return {
    diet: DIETS[strictest]!,
    allergens: [...new Set([...base.allergens, ...(extra.allergens ?? [])])].sort(),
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

const KINDS = ["veg", "egg", "nonveg"] as const;

/** When label and name disagree, the stricter reading wins. */
export function effectiveKind(dish: Pick<SafetyFields, "name" | "kind">): SafetyFields["kind"] {
  const name = dish.name.replace(MOCK_MEAT, "");
  const fromName = MEAT_IN_NAME.test(name) || /\bnon[- ]?veg/i.test(name)
    ? "nonveg"
    : ALLERGEN_IN_NAME.egg!.test(name) ? "egg" : "veg";
  return KINDS[Math.max(KINDS.indexOf(dish.kind), KINDS.indexOf(fromName))]!;
}

export function isJain(dish: SafetyFields): boolean {
  const name = dish.name.replace(/\b(no|without)\s+(onion|garlic)\b/gi, "");
  return dish.jain && effectiveKind(dish) === "veg" && !NOT_JAIN_IN_NAME.test(name);
}

function fitsDiet(dish: SafetyFields, diet: Diet): boolean {
  if (diet === "jain") return isJain(dish);
  const kind = effectiveKind(dish);
  if (diet === "veg") return kind === "veg";
  if (diet === "eggetarian") return kind !== "nonveg";
  return true;
}

/** Returns the reason a dish is not safe, or null when it is. */
export function checkDish(dish: SafetyFields, rules: Rules): Problem | null {
  if (!fitsDiet(dish, rules.diet)) {
    return { code: "DIET", message: `${dish.name} does not fit a ${rules.diet} diet.` };
  }
  if (rules.allergens.length === 0) return null;

  const declared = normalizeAllergens(dish.allergens ?? []);
  const name = dish.name.toLowerCase();
  const found = rules.allergens.filter(
    (allergen) =>
      declared.includes(allergen) || (ALLERGEN_IN_NAME[allergen]?.test(name) ?? name.includes(allergen)),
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
