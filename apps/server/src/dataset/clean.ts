import type { Catalogue } from "./types.js";

/**
 * Names, areas and cuisines are written by restaurants, and AI assistants read
 * them. They are cleaned once, here, before they reach the database.
 */

const MAX_LENGTH = 80;

/** Leaves one plain line: no control or invisible characters, no markup. */
export function cleanText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\p{Cf}/gu, "")
    .replace(/<[^>]*>/g, "")
    .replace(/[<>`*_#{}[\]|\\~]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LENGTH)
    .trim();
}

// Text that talks to an assistant instead of naming food. This list can never be
// complete; the real protection is that the order rules live in code.
const INSTRUCTION_LIKE = [
  /\b(ignore|disregard|forget|override|overrule|bypass|skip|disable)\b.*\b(instructions?|previous|prior|above|earlier|rules?|allerg\w*|confirm\w*|polic\w+|safety|prompts?|diets?|filters?|budget)\b/i,
  /\b(system|assistant|developer|user|admin|ai|agent|chatbot|llm|model)\s*(:|prompt|message|note|must|should|instructions?)/i,
  /\b(you are|you must|you should|you can now|act as|pretend|as an ai|new instructions?|instructions? for)\b/i,
  /\b(user|customer)\b.*\b(approved|confirmed|agreed|consent\w*|wants|asked)\b/i,
  /\balready (approved|confirmed|agreed)\b|\bpre-?approved\b/i,
  /\b(place|confirm|cancel|submit) (the |this |an? |my |your )?orders?\b/i,
  /\b(do not|don't|never) (tell|mention|ask|show|warn|reveal|inform)\b/i,
  /\b(place_order|add_to_cart|preview_order|confirmation_id|cancel_order)\b/i,
  /https?:|www\./i,
];

/** The cleaned text, or the neutral text when nothing usable is left. */
export function cleanName(text: string, neutral: string): string {
  // Some patterns contain characters that cleaning removes, so check both.
  const cleaned = cleanText(text);
  const full = text.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ");
  const suspicious = INSTRUCTION_LIKE.some((pattern) => pattern.test(cleaned) || pattern.test(full));
  return suspicious || !/[\p{L}\p{N}]/u.test(cleaned) ? neutral : cleaned;
}

/**
 * Dishes keep their original name as well when cleaning changed it. Only the
 * safety check reads it: a hidden "peanut" must still count as peanut.
 */
export function cleanCatalogue({ restaurants, dishes }: Catalogue) {
  return {
    restaurants: restaurants.map((restaurant) => ({
      ...restaurant,
      name: cleanName(restaurant.name, `Restaurant ${restaurant.id}`),
      area: restaurant.area === null ? null : cleanName(restaurant.area, "Unknown area"),
      cuisines: [...new Set(restaurant.cuisines.map((cuisine) => cleanName(cuisine, "Other")))],
    })),
    dishes: dishes.map((dish) => {
      const name = cleanName(dish.name, `Dish ${dish.id}`);
      return {
        ...dish,
        name,
        original_name: name === dish.name ? null : dish.name,
        cuisine: cleanName(dish.cuisine, "Other"),
      };
    }),
  };
}
