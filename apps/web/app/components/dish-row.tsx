import type { ReactNode } from "react";
import type { Dish } from "../lib/types";

const FOOD_TYPE = { veg: "Veg", egg: "Egg", nonveg: "Non-veg" };

export function DishRow({ dish, children }: { dish: Omit<Dish, "eta_minutes"> & { eta_minutes?: number }; children?: ReactNode }) {
  const allergens =
    dish.allergens === null
      ? "Allergens not declared"
      : dish.allergens.length === 0
        ? "No declared allergens"
        : `Contains ${dish.allergens.join(", ").replaceAll("_", " ")}`;
  return (
    <li className="row">
      <div>
        <strong>{dish.name}</strong> <span className="price">₹{dish.price}</span>
        <p className="muted">
          {dish.jain ? "Jain" : FOOD_TYPE[dish.food_type]} · spice {dish.spice}/5{dish.eta_minutes !== undefined && ` · ${dish.eta_minutes} min`}
          <br />
          {allergens}
        </p>
      </div>
      {children}
    </li>
  );
}
