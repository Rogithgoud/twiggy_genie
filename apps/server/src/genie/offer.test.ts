import { expect, test } from "vitest";
import { correctOffer } from "./offer.js";

const facts = {
  available: ["Biryani", "South Indian"], known: ["Biryani", "South Indian", "North Indian", "Chinese", "Desserts"],
  names: ["Chinese Wok", "Dessert Dosa"], userText: "chinese food please",
};
const instead = "I can offer Biryani or South Indian instead. What would you like?";
test.each([
  ["what is there stays", "No Chinese food here. Would you like Biryani?", null],
  ["the food that was asked for may be named", "There is no Chinese food, would you like something else?", null],
  ["names of restaurants and dishes are no offer", "How about Dessert Dosa from Chinese Wok?", null],
  ["a no is no offer", "There is no North Indian food.", null],
  ["another city's food", "No Chinese food here. Would you like North Indian or South Indian?", `No Chinese food here. ${instead}`],
  ["food nobody sells", "Sorry! Would you like Italian? Or a dessert?", `Sorry! ${instead}`],
  ["Hinglish", "Chinese nahi hai. Kya aap North Indian try karenge?", "Chinese nahi hai. Abhi Biryani ya South Indian mil sakta hai. Aap kya lena chahenge?"],
])("%s", (_name, text, corrected) => expect(correctOffer(text, facts)).toBe(corrected ?? text));
test("nothing is offered when nothing fits", () => {
  expect(correctOffer("Would you like Italian?", { ...facts, available: [] })).toContain("Nothing else that fits");
});
