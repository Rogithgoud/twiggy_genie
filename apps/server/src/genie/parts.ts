import type { OrderView } from "../domain/orders.js";
import { MILD, SPICY } from "../domain/spice.js";
import type { Limits } from "./limits.js";

/** One piece of an answer. The page draws these; the database stores them. */
export type Part =
  | { type: "text"; text: string }
  | { type: "tool"; id: string; name: string; label: string; status: "running" | "done" | "refused"; input: unknown; output?: unknown }
  | { type: "preview"; preview: unknown; confirmation_id: string; second: boolean }
  | { type: "order"; order: OrderView }
  | { type: "error"; code: string; message: string };

/** What is sent to the page while Genie answers. */
export type GenieEvent =
  | { type: "text"; delta: string }
  /** Adds a part, or replaces the tool part with the same id. */
  | { type: "part"; part: Part }
  | { type: "limits"; limits: Limits }
  | { type: "cart" }
  | { type: "done" };

export type Emit = (event: GenieEvent) => void;

const record = (value: unknown) => (value ?? {}) as Record<string, any>;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Says in plain words what a tool call did, for people who never saw a tool. */
export function describeCall(name: string, rawInput: unknown, rawOutput?: unknown): string {
  const input = record(rawInput);
  const output = record(rawOutput);
  const failed = output.error?.message as string | undefined;
  const result = (text: string) => (rawOutput === undefined ? "" : `: ${failed ?? text}`);

  switch (name) {
    case "search_restaurants": {
      const spicy = input.min_spice >= SPICY ? "spicy " : input.max_spice <= MILD ? "mild " : "";
      const type = input.food_type === "nonveg" ? "non-veg " : input.food_type ? `${input.food_type} ` : "";
      const words = [
        `Searched for ${spicy}${type}${input.text ? `“${input.text}”` : input.cuisine ? `${input.cuisine} dishes` : "dishes"}`,
        input.max_price ? `under ₹${input.max_price}` : "",
        input.max_eta_minutes ? `within ${input.max_eta_minutes} minutes` : "",
        input.exclude_allergens?.length ? `without ${input.exclude_allergens.join(", ").replaceAll("_", " ")}` : "",
      ];
      return words.filter(Boolean).join(" ") + result(
        count(output.total_restaurants ?? 0, "restaurant") +
        (output.hidden_by_safety > 0 ? `, ${count(output.hidden_by_safety, "dish", "dishes")} hidden by diet or allergies` : ""));
    }
    case "get_menu":
      return `Read the menu${output.restaurant ? ` of ${output.restaurant.name}` : ""}${result(count(output.dishes?.length ?? 0, "dish", "dishes"))}`;
    case "add_to_cart": {
      const item = output.items?.find((i: { dish_id: string }) => i.dish_id === input.dish_id);
      if (failed || rawOutput === undefined) return `Changed the cart${result("")}`;
      return item ? `Cart now has ${item.quantity} × ${item.name}` : "Removed a dish from the cart";
    }
    case "view_cart":
      return `Looked at the cart${result(`${count(output.items?.length ?? 0, "dish", "dishes")}, ₹${output.total ?? 0}`)}`;
    case "preview_order":
      return `Prepared an order to confirm${result(`₹${output.cart?.total}, about ${output.cart?.eta_minutes} minutes`)}`;
    case "place_order":
      return output.order_placed ? "Placed the order" : `Tried to place the order${result("one more yes is needed")}`;
    case "track_order":
      return `Checked the order${result(String(output.status ?? "").toLowerCase().replaceAll("_", " "))}`;
    case "cancel_order":
      return output.status === "CANCELLED" ? "Cancelled the order" : `Tried to cancel the order${result("")}`;
    default:
      return name;
  }
}
