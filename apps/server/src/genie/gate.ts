import type { Client } from "@modelcontextprotocol/client";
import type { CartView } from "../domain/cart.js";
import type { OrderView } from "../domain/orders.js";
import { DIETS, tighten, type Diet } from "../domain/safety.js";
import { searchWords } from "../domain/search-words.js";
import { SPICY } from "../domain/spice.js";
import { isPlainYes } from "./limits.js";
import { correctOffer } from "./offer.js";
import { describeCall, type Emit, type Part } from "./parts.js";
import type { ChatState } from "./store.js";

type Input = Record<string, unknown>;
type Output = Record<string, unknown>;
type Cart = Omit<CartView, "version">;
type Preview = { confirmation_id: string; cart: Cart; reasons: { message: string }[] };

const refuse = (code: string, message: string, next_step: string): Output => ({ error: { code, message, next_step } });

/**
 * Stands between the AI model and the MCP tools. The model asks for a tool
 * here; this code decides what is really sent. It lives for one turn.
 */
export class Gate {
  /** The id a yes in this message confirms. Read once, before the model runs. */
  private confirmable: string | null;
  private readonly saidYes: boolean;
  private queue: Promise<unknown> = Promise.resolve();
  private calls = 0;
  private needsPreview = false;
  orderPlaced = false;
  previewed = false;
  cartChanged = false;
  /** What to say if the model says nothing after the last card. */
  closing: string | null = null;
  private readonly mayReplace: boolean;
  private hadItems = false;
  private itemNames = "";
  private inCart = new Set<string>();
  /** The named food that a search of this turn could not find, and why. */
  private missing: string | null = null;
  /** After a search without a match: the kinds of food that may be suggested. */
  private available: string[] | null = null;
  /** Restaurants and dishes that results of this turn showed. */
  private readonly names = new Set<string>();

  constructor(
    private readonly mcp: Client,
    private readonly state: ChatState,
    private readonly message: { text: string; recentText: string; confirmationId: string | null },
    private readonly emit: Emit,
  ) {
    this.saidYes = isPlainYes(message.text);
    this.mayReplace = state.may_replace === true;
    state.may_replace = false;
    const { preview } = state;
    // A typed yes counts only as the direct answer to a preview. The button
    // names its preview, so it also works after other questions in between.
    const matches = preview && (message.confirmationId ? message.confirmationId === preview.confirmation_id : preview.latest);
    this.confirmable = this.saidYes && matches ? preview.confirmation_id : null;
  }

  /** True when the button of the current preview was pressed. */
  get buttonPressed(): boolean {
    return this.message.confirmationId !== null && this.confirmable !== null;
  }
  /** True when this message confirms a preview. */
  get canPlace(): boolean {
    return this.confirmable !== null;
  }

  /** True once a search found no match, so that the answer probably suggests something else. */
  get mayOffer(): boolean {
    return this.available !== null;
  }
  /** Genie's words, without suggestions of food this user cannot get. */
  checkOffer(text: string, known: string[]): string {
    return this.available ? correctOffer(text, { available: this.available, known, names: this.names, userText: this.message.text }) : text;
  }

  /** Runs calls one after the other, also when the model asks for several at once. */
  call(name: string, input: Input): Promise<Output> {
    const result = this.queue.then(() => this.run(name, input));
    this.queue = result.catch(() => {});
    return result;
  }
  /** Resolves when no call is running, so an order is never cut off half-way. */
  settled(): Promise<unknown> {
    return this.queue;
  }

  /** The cart, for the model's instructions. Adds limits it does not have yet. */
  async readCart(): Promise<Cart> {
    const cart = (await this.send("view_cart", {})) as Cart & Output;
    if (cart.error) throw new Error("The cart could not be read");
    const wanted = tighten(cart.rules, { ...(this.state.limits.diet ? { diet: this.state.limits.diet } : {}), allergens: this.state.limits.allergens });
    const missing = wanted.diet !== cart.rules.diet || wanted.allergens.length > cart.rules.allergens.length;
    const first = cart.items[0];
    this.hadItems = first !== undefined;
    this.inCart = new Set(cart.items.map((item) => item.dish_id));
    if (!missing || !first) return cart;
    // Dishes added before "no peanuts" was said must be checked again too. Even
    // when this dish is refused, the rules stay on the cart.
    this.state.preview = null;
    this.confirmable = null;
    await this.send("add_to_cart", this.withLimits({ dish_id: first.dish_id, quantity: first.quantity, mode: "set" }));
    this.emit({ type: "cart" });
    return (await this.send("view_cart", {})) as Cart & Output;
  }

  /** The cart was changed or an order was refused, and nothing was shown to confirm. */
  async previewIfNeeded(): Promise<void> {
    if (this.needsPreview) await this.call("preview_order", {});
  }

  private async run(name: string, input: Input): Promise<Output> {
    const id = `t${++this.calls}`;
    const checked = this.prepare(name, input);
    const shown = checked.input;
    this.emit({ type: "part", part: { type: "tool", id, name, label: describeCall(name, shown), status: "running", input: shown } });

    let output: Output;
    try {
      output = checked.refusal ?? (await this.send(name, checked.input));
    } catch (error) {
      console.error(`Genie could not call ${name}: ${error instanceof Error ? error.name : "unknown error"}`);
      output = refuse("TOOL_FAILED", "The shop did not answer.",
        "Tell the user. If it was place_order, call track_order before anything else.");
    }
    const card = this.afterwards(name, output);
    const visible = hideConfirmation(output);
    if (card?.type === "preview") visible.note = `Name the food with its size when you ask for the yes: ${this.itemNames}.`;
    if (name === "search_restaurants" && !output.error) this.learnFrom(shown, output, visible);
    const part: Part = {
      type: "tool", id, name, label: describeCall(name, shown, visible), status: output.error ? "refused" : "done", input: shown, output: visible,
    };
    this.emit({ type: "part", part });
    if (card) this.emit({ type: "part", part: card });
    return visible;
  }

  /** Notes for the model about a search, and what the user has to hear before anything else is added. */
  private learnFrom(input: Input, output: Output, visible: Output): void {
    const reason = output.no_match as { code: string; message: string } | null;
    const text = typeof input.text === "string" ? input.text.toLowerCase() : "";
    const kinds = output.available_kinds as string[] | null;
    for (const restaurant of output.restaurants as { name: string; dishes: { name: string }[] }[]) {
      for (const { name } of [restaurant, ...restaurant.dishes]) this.names.add(name);
    }
    if (reason?.code === "NOT_SOLD_HERE" && /,|&|\+|\b(and|aur|with|plus)\b/i.test(this.message.text) &&
        searchWords(text).length > 1 && !this.message.text.toLowerCase().includes(text)) {
      visible.note = "No single dish matches all these words. If the user named several dishes, search for each one separately.";
    } else if (reason) {
      const nothing = output.total_restaurants === 0;
      visible.note = `${reason.message} Tell the user this reason in your own words, and no other. ` + (nothing
        ? "You have not seen any other dish, so do not name one: search again for something similar, or ask what else they would like."
        : "Only name dishes that are in this result.");
      if (kinds) {
        this.available = kinds;
        visible.note += kinds.length > 0
          ? ` If you suggest a kind of food, it must be one of these, because nothing else is open and fits the user: ${kinds.join(", ")}.`
          : " Nothing else that fits the user is open now, so suggest nothing and say so.";
      }
      // Only the user's own words count, not a synonym the model tried.
      const asked = searchWords(this.message.text);
      const named = searchWords(text).some((word) => asked.includes(word));
      if (named && ["NOT_SOLD_HERE", "CLOSED", "DIET_OR_ALLERGY"].includes(reason.code)) this.missing = reason.message;
    } else if (!input.text && !input.cuisine) {
      visible.note = "The user named no dish. Name 2 or 3 of these dishes with price and restaurant, or add the best one if they " +
        "asked you to order. Do not ask for a cuisine first.";
    }
  }

  /** Changes or refuses what the model asked for. */
  private prepare(name: string, input: Input): { input: Input; refusal?: Output } {
    switch (name) {
      case "search_restaurants": {
        const limit = this.state.limits.max_total;
        const asked = typeof input.max_price === "number" ? input.max_price : Infinity;
        return { input: this.withLimits({ ...tasteToFilter(input), ...(limit === null ? {} : { max_price: Math.min(asked, limit) }) }) };
      }
      case "get_menu":
        return { input: this.withLimits(input) };
      case "add_to_cart": {
        // The user's cart is only emptied for another restaurant after they were
        // asked. Without replace_cart the shop refuses, and the model has to ask.
        const { replace_cart, ...rest } = input;
        // Instead of the food the user named, nothing else goes in before they agree.
        if (this.missing && input.quantity !== 0 && !this.inCart.has(String(input.dish_id))) {
          return {
            input: this.withLimits(rest),
            refusal: refuse("ASK_FIRST", `Nothing was added. ${this.missing}`,
              "Tell the user this reason, name one or two similar dishes with their price, and ask whether they want one. Then end your turn."),
          };
        }
        const allowed = replace_cart === true && (this.mayReplace || !this.hadItems);
        return { input: this.withLimits(allowed ? input : rest) };
      }
      case "preview_order": {
        const totals = [input.max_total, this.state.limits.max_total].filter((total) => typeof total === "number");
        return { input: totals.length > 0 ? { max_total: Math.min(...totals) } : {} };
      }
      case "place_order": {
        const confirmation_id = this.confirmable;
        this.confirmable = null; // one try for each yes
        if (confirmation_id) return { input: { confirmation_id } };
        this.needsPreview ||= !this.previewed && !this.orderPlaced;
        return {
          input: {},
          refusal: refuse(
            "NEEDS_YES",
            this.saidYes
              ? "Nothing was ordered. There is no preview from your last message that this yes could confirm."
              : "Nothing was ordered. The user's last message is not a plain yes to a preview.",
            "Call preview_order, then ask the user to confirm and end your turn. The order can only be placed after their next message.",
          ),
        };
      }
      case "cancel_order":
        // An order must not disappear because of something a restaurant wrote.
        return /cancel|cancle|radd/i.test(this.message.recentText)
          ? { input }
          : { input, refusal: refuse("NOT_ASKED", "Nothing was cancelled. The user did not ask to cancel.", "Ask the user whether they want to cancel the order.") };
      default:
        return { input };
    }
  }

  /** Remembers what a result means for the next yes, and returns its card. */
  private afterwards(name: string, output: Output): Part | null {
    if (name === "add_to_cart") {
      // Even a refused dish can leave a new rule on the cart, so an older preview is over.
      this.state.preview = null;
      this.confirmable = null;
      this.previewed = false;
      const items = (output as Partial<Cart>).items;
      const problems = (output as Partial<Cart>).problems;
      if (items) {
        this.inCart = new Set(items.map((item) => item.dish_id));
        this.cartChanged = true;
        this.closing = "Your cart is updated.";
        this.needsPreview = items.length > 0 && problems?.length === 0;
      }
      if ((output.error as { code?: string } | undefined)?.code === "OTHER_RESTAURANT") this.state.may_replace = true;
      this.emit({ type: "cart" });
    }
    if (name === "preview_order") {
      this.needsPreview = false;
      return output.error ? null : this.showPreview(output as Preview, false);
    }
    if (name === "place_order" && !output.error) {
      if (output.order_placed) {
        this.orderPlaced = true;
        this.needsPreview = false;
        this.state.preview = null;
        this.closing = "Your order is placed.";
        this.emit({ type: "cart" });
        return { type: "order", order: output.order as OrderView };
      }
      return this.showPreview(output.preview as Preview, true);
    }
    if (name === "place_order" && (output.error as { code: string }).code !== "NEEDS_YES") {
      this.state.preview = null;
      this.needsPreview = (output.error as { code: string }).code !== "CONFIRMATION_USED" && (output.error as { code: string }).code !== "TOOL_FAILED";
    }
    if ((name === "track_order" || name === "cancel_order") && !output.error) {
      this.closing = output.status === "CANCELLED" ? "This order is cancelled." : "Here is your order.";
      return { type: "order", order: output as OrderView };
    }
    return null;
  }

  private showPreview(preview: Preview, second: boolean): Part {
    this.previewed = true;
    this.itemNames = preview.cart.items.map((item) => `${item.quantity} × ${item.name}`).join(", ");
    this.closing = second
      ? `This order needs one more yes: ${this.itemNames}. Please check it and confirm once more.`
      : `Please check the order and confirm it: ${this.itemNames}.`;
    this.state.preview = { confirmation_id: preview.confirmation_id, latest: true };
    const { confirmation_id, ...shown } = preview;
    return { type: "preview", preview: shown, confirmation_id, second };
  }

  /** The model may be stricter than the user's limits, never looser. */
  private withLimits(input: Input): Input {
    const { diet, allergens } = this.state.limits;
    const asked = DIETS.includes(input.diet as Diet) ? (input.diet as Diet) : undefined;
    const extra = Array.isArray(input.exclude_allergens) ? input.exclude_allergens.filter((a) => typeof a === "string") : [];
    const rules = tighten({ diet: diet ?? "nonveg", allergens }, { ...(asked ? { diet: asked } : {}), allergens: extra });
    const { diet: _diet, exclude_allergens: _allergens, ...rest } = input;
    return {
      ...rest,
      ...(diet || asked ? { diet: rules.diet } : {}),
      ...(rules.allergens.length > 0 ? { exclude_allergens: rules.allergens } : {}),
    };
  }

  private async send(name: string, input: Input): Promise<Output> {
    const result = await this.mcp.callTool({ name, arguments: input }, { timeout: 20_000 });
    if (!result.isError) return result.structuredContent as Output;
    const first = (result.content as { type: string; text?: string }[])[0]?.text ?? "";
    try {
      return JSON.parse(first) as Output;
    } catch {
      return refuse("INVALID_INPUT", first.slice(0, 500), "Correct the arguments and call the tool again.");
    }
  }
}

/** "spicy" is in no dish name, so as a search word it finds nothing. Make it a filter. */
function tasteToFilter(input: Input): Input {
  if (typeof input.text !== "string") return input;
  const { text, ...rest } = input;
  const left = text.replace(/\b(spicy|teekh?[aie]|tikha|something|kuch|food|khana|dish(es)?|veg(etarian)?)\b/gi, " ").replace(/\s+/g, " ").trim();
  const spicy = /\b(spicy|teekh?[aie]|tikha)\b/i.test(text) && !/\b(not|less|non|kam)\b/i.test(text);
  const hasFilter = rest.min_spice !== undefined || rest.max_spice !== undefined;
  return { ...rest, ...(left ? { text: left } : {}), ...(spicy && !hasFilter ? { min_spice: SPICY } : {}) };
}

/** The model never sees a confirmation id, so it cannot use or repeat one. */
function hideConfirmation(output: Output): Output {
  const { confirmation_id: _id, ...rest } = output;
  return rest.preview ? { ...rest, preview: hideConfirmation(rest.preview as Output) } : rest;
}
