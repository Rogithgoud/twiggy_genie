export type Profile = {
  email?: string | null;
  diet: string;
  allergens: string[];
  city: string;
  address: string | null;
  budget: number | null;
};

export type Dish = {
  id: string;
  name: string;
  cuisine: string;
  food_type: "veg" | "egg" | "nonveg";
  jain: boolean;
  spice: number;
  allergens: string[] | null;
  price: number;
  rating: number;
  eta_minutes: number;
  available?: boolean;
};

export type Restaurant = {
  id: string;
  name: string;
  cuisines: string[];
  area: string | null;
  rating: number;
  open_now: boolean;
  opens_at: string;
  closes_at: string;
  distance_km: number;
};

export type SearchResult = {
  city: string;
  hidden_by_safety: number;
  no_match: { message: string } | null;
  restaurants: (Restaurant & { matching_dishes: number; dishes: Dish[] })[];
};

export type AssistantToken = { id: string; created_at: string; expires_at: string };

export type Menu = { restaurant: Restaurant; hidden_by_safety: number; dishes: Dish[] };

export type Cart = {
  restaurant: { id: string; name: string } | null;
  items: { dish_id: string; name: string; quantity: number; price: number; line_total: number }[];
  total: number;
  eta_minutes: number | null;
  rules: { diet: string; allergens: string[] };
  warnings: string[];
  problems: { code: string; message: string }[];
};

export type Preview = {
  confirmation_id: string;
  expires_at: string;
  cart: Cart;
  address: string;
  reasons: { code: string; message: string }[];
};

export type Order = {
  id: string;
  restaurant_name: string;
  address: string;
  status: string;
  total: number;
  eta_minutes: number;
  placed_at: string;
  can_cancel: boolean;
  items: { dish_id: string; name: string; price: number; quantity: number }[];
  events: { status: string; at: string }[];
};

/** One person's part of a group order. */
export type Person = {
  name: string;
  items: { dish_id: string; name: string; price: number; quantity: number; line_total: number }[];
  subtotal: number;
};

/** The host's view of an order with friends. guest_id is null for the host. */
export type Group = {
  secret: string;
  expires_at: string;
  restaurant: { id: string; name: string };
  people: (Person & { guest_id: string | null })[];
  total: number;
};

/** What a friend with the link sees. */
export type GuestGroup = {
  me: { name: string; diet: string; allergens: string[] };
  restaurant: { id: string; name: string };
  expires_at: string;
  people: (Person & { you: boolean })[];
  total: number;
  order: Pick<Order, "status" | "events"> | null;
};

export type GuestMenu = {
  restaurant: { id: string; name: string; cuisines: string[]; open_now: boolean };
  hidden_for_you: number;
  hidden_for_host: number;
  warnings: string[];
  dishes: Omit<Dish, "eta_minutes">[];
};

export type Ended = { ended: true };

export type Limits = { diet: string | null; allergens: string[]; max_total: number | null };

/** One piece of an answer from Genie. */
export type Part =
  | { type: "text"; text: string }
  | { type: "tool"; id: string; name: string; label: string; status: "running" | "done" | "refused"; input: unknown; output?: unknown }
  | { type: "preview"; preview: Omit<Preview, "confirmation_id">; confirmation_id: string; second: boolean }
  | { type: "order"; order: Order }
  | { type: "error"; code: string; message: string };

export type ChatMessage = { id: string; role: "user" | "assistant"; parts: Part[] };

export type GenieEvent =
  | { type: "text"; delta: string }
  | { type: "part"; part: Part }
  | { type: "limits"; limits: Limits }
  | { type: "cart" }
  | { type: "done" };

export type GenieHome = {
  ready: boolean;
  conversation: { id: string; limits: Limits; busy: boolean; preview_id: string | null; messages: ChatMessage[] } | null;
  usual: { restaurant_name: string; open_now: boolean; orders: number; dishes: { name: string }[] } | null;
  /** The budget for one order from the profile. */
  budget: number | null;
};

export type PlaceResult =
  | { status: "placed"; order: Order }
  | { status: "needs_second_confirmation"; message: string; preview: Preview };

export const STATUS_TEXT: Record<string, string> = {
  PLACED: "Placed",
  ACCEPTED: "Accepted by the restaurant",
  PREPARING: "Being prepared",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};
