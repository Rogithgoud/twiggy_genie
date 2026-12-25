import { searchWords } from "../domain/search-words.js";
import { knownAllergens, tighten, type Diet } from "../domain/safety.js";

/**
 * Reads what the user wrote with plain code, so that these decisions do not
 * depend on the AI model: is it a yes, and which limits does it mention?
 */

const YES_WORDS =
  "order kar do|theek hai|yup|yess|place the order|place it|go ahead|kar do|confirm|haan|sure|okay|yeah|please|yes|yep|ha|ji|ok";
const PLAIN_YES = new RegExp(`^(?:(?:${YES_WORDS})(?![a-z])[\\s,.!]*)+$`);

/** True only when every word says yes. "Yes but make it two" and "yes?" are not. */
export function isPlainYes(text: string): boolean {
  const clean = text.trim().toLowerCase();
  return PLAIN_YES.test(clean) && !/^(?:please[\s,.!]*)+$/.test(clean);
}

// "y" is left out of the list on purpose: in chats it is also short for "why".

/** What the user asked for in this conversation, on top of their profile. */
export type Limits = { diet: Diet | null; allergens: string[]; max_total: number | null };
export const NO_LIMITS: Limits = { diet: null, allergens: [], max_total: null };

// Foods that contain an allergen but are often just disliked. "No paneer today"
// must not hide everything with milk; "allergic to paneer" must.
const OFTEN_DISLIKED =
  /\b(paneer|chee?se|butter|ghee|curd|dahi|yogh?urt|cream|khoya|buttermilk|tofu|maida|atta|rava|sooji|suji|semolina|salmon|tuna|crabs?|squid|rai)\b/g;
const avoided = (text: string) => knownAllergens(text.replace(OFTEN_DISLIKED, " "));

const lastWords = (text: string, count: number) => text.trim().split(/\s+/).slice(-count).join(" ");
const STOP =
  /\b(so|please|pls|find|order|get|show|give|add|want|need|can|could|under|below|for|with|he|she|they|we|you|is|are|but|also|then|hai|hoon|hu|thanks)\b/;

// People often leave out the apostrophe.
const NOT = "(?:can'?t|cannot|can not|don'?t|do not|doesn'?t|does not|won'?t|will not|shouldn'?t|should not|never)";
const AVOID = new RegExp(
  `(?<!${NOT} )\\bhates?\\s+([^]*)|\\b(?:no|without|avoid|exclude|bina|zero|nothing with|free of|` +
  `${NOT} (?:eat|have|take|add|put|include|want|use))\\s+([^]*)`, "g");
const FILLER = /^(?:(?:any|added|extra|also|no|the|to|it|with|in|eat|have|add|put|include|use)\s+)+/;

function readAllergens(clause: string): string[] {
  const found: string[] = [];

  const allergy = /\b(allerg(?:ic|y|ies)|intolerant|intolerance)\b/.exec(clause);
  if (allergy) {
    const before = clause.slice(0, allergy.index);
    const after = clause.slice(allergy.index + allergy[0].length);
    if (/\b(not|never|no longer|isn'?t|aren'?t|(?:don'?t|doesn'?t) have( any| an?)?|have no|has no)\s+(\w+\s+)?$/.test(before)) return [];
    const to = /^\s*(?:to|:|of|are|is)\s+(.*)/.exec(after)?.[1];
    if (to !== undefined) {
      const list = to.split(STOP)[0]!;
      const known = knownAllergens(list);
      // Nobody declares mushrooms, but the shop can still check dish names.
      found.push(...(known.length > 0 ? known : [lastWords(list.split(/\s+/).slice(0, 2).join(" "), 2)].filter(Boolean)));
    }
    found.push(...knownAllergens(lastWords(before.replace(/\b(se|ki|ka|ke)\s*$/, ""), 4)));
  }

  // "no peanuts, eggs or milk": a list that ends at the first thing that is no allergen.
  AVOID.lastIndex = 0;
  for (let match = AVOID.exec(clause); match; match = AVOID.exec(clause)) {
    const list = (match[1] ?? match[2])!;
    for (const item of list.split(/,|\/|&|\b(?:and|or|aur|ya|nor)\b/)) {
      const start = item.trim().replace(FILLER, "").split(/\s+/).slice(0, 2).join(" ");
      const allergens = avoided(start);
      if (allergens.length > 0) found.push(...allergens);
      else if (knownAllergens(start).length === 0 && start.split(" ").length > 1) break;
    }
    AVOID.lastIndex = match.index + match[0].length - list.length;
  }

  for (const match of clause.matchAll(/\b((?:tree )?\w+)[- ]free\b/g)) found.push(...knownAllergens(match[1]!));

  // Hinglish puts the food first: "moongphali ke bina", "anda nahi khata".
  for (const match of clause.matchAll(/((?:[\w']+\s+){1,4})(?:ke bina|(?:nahi+n?|nhi|mat|na)\s+(?:kha|chahiy|dal|chaleg|kha))/g)) {
    found.push(...avoided(lastWords(match[1]!, 3)));
  }
  return found;
}

const PEOPLE =
  "i|we|he|she|they|who|everyone|family|friends?|wife|husband|mom|mother|dad|father|brother|sister|son|daughter|kids?|guests?|parents|colleague|roommate";
const DIET = "pure veg|vegetarian|veggie|vegan|eggetarian|eggitarian|jain|veg|shakahari";
const DIET_PATTERNS = [
  new RegExp(`\\b(?:${PEOPLE})(?:'m|'re|'s| am| are| is)? (?:a |an |also |pure |strict(?:ly)? |only |now )*(${DIET})(?= |$)(?! \\w+ (?:is|are)\\b)`),
  new RegExp(`\\b(?:im|i'm|we're) (?:a |an |also |pure |strict(?:ly)? )*(${DIET})\\b`),
  new RegExp(`\\b(?:pure|only|strictly|sirf) (${DIET})\\b`),
  new RegExp(`\\b(${DIET}) (?:only|hoon|hu|hun|hain|hai|khana|food)\\b`),
  /\b(jain|vegan|pure veg|shakahari)\b/,
];

function readDiet(clause: string): { diet: Diet | null; allergens: string[] } {
  const none = { diet: null, allergens: [] };
  if (/\b(?:not|n't|isn't|nahi|nahin|nhi)\s+(?:a |an |pure |strictly )*(?:veg|vegetarian|vegan|jain|eggetarian)\b/.test(clause)) return none;
  if (/\b(?:no|don'?t eat|do not eat|without|never eat)\s+(?:any )?non[- ]?veg/.test(clause)) return { ...none, diet: "veg" };
  if (/\b(?:no|don'?t eat|do not eat|without|never eat)\s+(?:any )?meat\b/.test(clause)) return { ...none, diet: "eggetarian" };
  for (const pattern of DIET_PATTERNS) {
    const word = pattern.exec(clause.replace(/\bnon[- ]?veg\w*/g, "nonveg"))?.[1];
    if (!word) continue;
    if (word === "jain") return { ...none, diet: "jain" };
    if (word === "vegan") return { diet: "veg", allergens: ["dairy"] };
    return { ...none, diet: word.startsWith("egg") ? "eggetarian" : "veg" };
  }
  return none;
}

const AMOUNT = "(₹|rs\\.?|inr|rupees?)?\\s*(\\d[\\d,]*(?:\\.\\d+)?)\\s*(k\\b)?";
const NOT_MONEY = "(?!\\s*(?:-|to)?\\s*(?:min|mins|minutes?|hours?|hrs?|km|kms|cal|kcal|people|persons?|plates?|stars?|%)\\b)(?![\\d.])";
const MONEY_PATTERNS = [
  new RegExp(`\\b(?:under|below|within|less than|cheaper than|up ?to|at most|max(?:imum)?(?: of)?|not more than|no more than|budget(?: is| of|:)?(?: only)?|limit(?: is| of)?)\\s*${AMOUNT}${NOT_MONEY}`, "g"),
  new RegExp(`${AMOUNT}${NOT_MONEY}\\s*(?:rupees?|rs|rupaye|rupay|bucks|inr)?\\s*(?:se kam|ke andar|ke neeche|ke niche|tak|se neeche|max|or less|or under|budget)\\b`, "g"),
];

function readMoney(text: string): number | null {
  const amounts = MONEY_PATTERNS.flatMap((pattern) =>
    [...text.matchAll(pattern)].flatMap(([whole, currency, digits, thousand]) => {
      const amount = Number(digits!.replaceAll(",", "")) * (thousand ? 1000 : 1);
      // A small number without a currency is more likely minutes or a count.
      const isMoney = amount >= 40 || (amount >= 1 && (currency || /rupee|rs|rupay/.test(whole)));
      return isMoney ? [Math.floor(amount)] : [];
    }));
  return amounts.length > 0 ? Math.min(...amounts) : null;
}

/**
 * True for a message that wants food but says nothing about it: no dish, taste,
 * cuisine, place, price or diet. A list of dishes or a meal is something to act on.
 */
export function isVague(message: string): boolean {
  const { diet, allergens, max_total } = readLimits(message);
  return diet === null && allergens.length === 0 && max_total === null && /\p{L}/u.test(message) &&
    searchWords(message).length === 0 &&
    !/\b(show|see|list|menu|restaurants?|places?|options?|what|whats|which|breakfast|brunch|lunch|dinner|supper|snacks?|cheap|quick(ly)?|fast|near(by)?|light)\b/i.test(message);
}

/** The limits one message mentions, in English or Hinglish. */
export function readLimits(message: string): Limits {
  const text = message.toLowerCase().normalize("NFKC").replace(/[’`]/g, "'").replace(/\s+/g, " ");
  const limits: Limits = { ...NO_LIMITS, max_total: readMoney(text) };
  for (const clause of text.split(/[.;!?\n]+(?!\d)|\b(?:but|lekin|magar)\b/)) {
    const { diet, allergens } = readDiet(clause.replace(/,/g, " ").replace(/\s+/g, " ").trim());
    const joined = addLimits(limits, { diet, allergens: [...allergens, ...readAllergens(clause)], max_total: null });
    Object.assign(limits, joined);
  }
  return limits;
}

/** Joins limits so that the result is at least as strict as each of them. */
export function addLimits(a: Limits, b: Limits): Limits {
  const rules = tighten({ diet: a.diet ?? "nonveg", allergens: a.allergens }, { diet: b.diet ?? "nonveg", allergens: b.allergens });
  const totals = [a.max_total, b.max_total].filter((total) => total !== null);
  return {
    diet: a.diet || b.diet ? rules.diet : null,
    allergens: rules.allergens,
    max_total: totals.length > 0 ? Math.min(...totals) : null,
  };
}
