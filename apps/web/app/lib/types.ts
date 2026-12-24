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
  area: string;
  rating: number;
  open_now: boolean;
  opens_at: string;
  closes_at: string;
  distance_km: number;
};

export type SearchResult = {
  city: string;
  hidden_by_safety: number;
  unmatched_words: string[];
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
