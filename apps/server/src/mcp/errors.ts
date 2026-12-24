import type { CallToolResult } from "@modelcontextprotocol/server";
import { toAppError } from "../http/errors.js";

const PREVIEW_AGAIN = "Nothing was ordered. Call preview_order, show the user the new preview and wait for a new yes.";
const ANOTHER_DISH = "Do not try this dish again. Offer the user another dish from search_restaurants or get_menu.";

/** What the model should do next, for every error a tool call can end in. */
const NEXT_STEP: Record<string, string> = {
  RESTAURANT_NOT_FOUND: "Use a restaurant id from search_restaurants.",
  DISH_NOT_FOUND: "Use a dish id from search_restaurants or get_menu.",
  DISH_NOT_SAFE: `${ANOTHER_DISH} This rule cannot be switched off here.`,
  DISH_UNAVAILABLE: ANOTHER_DISH,
  RESTAURANT_CLOSED: "Search again without include_closed and offer a restaurant that is open.",
  OTHER_RESTAURANT:
    "Ask the user whether to throw away the current cart. Only if they agree, call add_to_cart again with replace_cart true.",
  INVALID_QUANTITY: "Use a quantity of at least 1, or mode \"set\" with quantity 0 to remove the dish.",
  TOO_MANY: "Tell the user the limit and use a smaller quantity.",
  CART_EMPTY: "Add a dish with add_to_cart first.",
  CART_HAS_PROBLEMS: "Tell the user about the problems. Fix them with add_to_cart, then call preview_order again.",
  ADDRESS_NEEDED: "Ask the user to add a delivery address on the Profile page of the Twiggy Genie website. No tool can set it.",
  CONFIRMATION_UNKNOWN: PREVIEW_AGAIN,
  CONFIRMATION_EXPIRED: PREVIEW_AGAIN,
  CONFIRMATION_REPLACED: PREVIEW_AGAIN,
  CART_CHANGED: PREVIEW_AGAIN,
  PRICE_CHANGED: PREVIEW_AGAIN,
  ADDRESS_CHANGED: PREVIEW_AGAIN,
  PROFILE_CHANGED: PREVIEW_AGAIN,
  CONFIRMATION_USED: "Do not order again. Call track_order to show the user the existing order.",
  ORDER_NOT_FOUND: "Leave out order_id to use the latest order.",
  NO_ORDERS: "Tell the user that nothing has been ordered yet.",
  TOO_LATE_TO_CANCEL: "Tell the user the order can no longer be cancelled.",
  DATABASE_UNAVAILABLE: "Wait a moment and try once more. If it was place_order, call track_order first.",
  INTERNAL: "Tell the user something went wrong. If it was place_order, call track_order before trying again.",
};

/** The model reads this. Unexpected errors are logged and shown as INTERNAL. */
export function toolError(error: unknown): CallToolResult {
  const { code, message, details } = toAppError(error);
  const next_step = NEXT_STEP[code] ?? "Tell the user what went wrong.";
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ error: { code, message, next_step, ...(details ? { details } : {}) } }) }],
  };
}
