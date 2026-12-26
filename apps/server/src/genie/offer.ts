/** Cuisines people suggest out of habit, also when no restaurant in the shop has them. */
const COMMON = ["Italian", "Mexican", "Thai", "Continental", "Japanese", "Korean", "Lebanese", "American"];
const OFFERS = /\?|\b(would you like|how about|what about|instead|try|prefer|i can (offer|suggest)|kya aap|chahenge)\b/i;
const HINGLISH = /\b(kya|aap|nahi|chahenge|chahiye)\b/i;

const mentions = (text: string, kind: string) =>
  new RegExp(`\\b${kind.replace(/[^\p{L}\p{N} ]/gu, ".").replace(/s$/i, "")}s?\\b`, "i").test(text);

/**
 * The model may still suggest a kind of food that this user cannot get now.
 * Such a sentence is replaced by one with the kinds that are really there.
 */
export function correctOffer(text: string, facts: {
  /** Open now and within the user's diet and allergies. */
  available: string[];
  /** Every cuisine in the shop, in any city. */
  known: string[];
  /** Restaurants and dishes from the results. "Biryani Express" is a name, not an offer of biryani. */
  names: Iterable<string>;
  /** Food the user named may come up in the sentence that says no. */
  userText: string;
}): string {
  const names = [...facts.names].sort((a, b) => b.length - a.length);
  const wrong = [...new Set([...facts.known, ...COMMON])]
    .filter((kind) => !facts.available.includes(kind) && !mentions(facts.userText, kind));
  let replaced = false;
  const sentences = text.match(/[^.!?\n]+[.!?]*\s*|[.!?\n]+\s*/g) ?? [];
  const checked = sentences.map((sentence) => {
    const plain = names.reduce((left, name) => left.replaceAll(name, " "), sentence);
    if (!OFFERS.test(plain) || !wrong.some((kind) => mentions(plain, kind))) return sentence;
    if (replaced) return "";
    replaced = true;
    return `${suggest(facts.available, HINGLISH.test(text))} `;
  });
  return replaced ? checked.join("").trim() : text;
}

function suggest(available: string[], hinglish: boolean): string {
  const some = available.slice(0, 3);
  if (some.length === 0) {
    return hinglish ? "Abhi aapke liye kuch aur available nahi hai." : "Nothing else that fits your diet and allergies is open right now.";
  }
  const last = some.pop()!;
  const list = some.length > 0 ? `${some.join(", ")} ${hinglish ? "ya" : "or"} ${last}` : last;
  return hinglish ? `Abhi ${list} mil sakta hai. Aap kya lena chahenge?` : `I can offer ${list} instead. What would you like?`;
}
