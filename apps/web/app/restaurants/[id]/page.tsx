"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { DishRow } from "../../components/dish-row";
import { ErrorMessage } from "../../components/message";
import { api, ApiError, useAction, useLoad } from "../../lib/api";
import type { Cart, Dish, Menu } from "../../lib/types";

export default function MenuPage() {
  const { id } = useParams<{ id: string }>();
  const { data: menu, error: loadError } = useLoad<Menu>(`/restaurants/${id}/menu`);
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [cart, setCart] = useState<Cart | null>(null);

  const add = (dish: Dish) =>
    run(async () => {
      const send = (replace_cart: boolean) =>
        api<Cart>("/cart/items", "POST", { dish_id: dish.id, quantity: 1, replace_cart });
      try {
        setCart(await send(false));
      } catch (problem) {
        const otherRestaurant = problem instanceof ApiError && problem.code === "OTHER_RESTAURANT";
        if (!otherRestaurant) throw problem;
        if (window.confirm("Your cart has food from another restaurant. Empty it and add this dish?")) {
          setCart(await send(true));
        }
      }
    });

  if (!menu) return loadError ? <ErrorMessage text={loadError} /> : <p role="status">Loading…</p>;
  const { restaurant, dishes, hidden_by_safety } = menu;
  return (
    <>
      <h1>{restaurant.name}</h1>
      <p className="muted">
        {[...restaurant.cuisines, restaurant.area].filter(Boolean).join(" · ")} · hours {restaurant.opens_at} to {restaurant.closes_at}
      </p>
      {!restaurant.open_now && <p className="status bad">This restaurant is closed right now.</p>}
      {restaurant.open_now && (
        <p>
          <button type="button" className="plain" disabled={busy}
            onClick={() => run(async () => {
              await api("/group", "POST", { restaurant_id: id });
              router.push("/cart");
            })}>
            Order with friends
          </button>
        </p>
      )}
      {hidden_by_safety > 0 && (
        <p className="muted">{hidden_by_safety} dishes are hidden because they do not fit your diet or allergies.</p>
      )}
      <ul>
        {dishes.map((dish) => (
          <DishRow key={dish.id} dish={dish}>
            <button
              type="button"
              aria-label={`Add ${dish.name}`}
              disabled={busy || !dish.available || !restaurant.open_now}
              onClick={() => add(dish)}
            >
              {dish.available ? "Add" : "Sold out"}
            </button>
          </DishRow>
        ))}
      </ul>
      {(cart || error) && (
        <div className="bar">
          <ErrorMessage text={error} />
          {cart && (
            <p role="status">
              {cart.items.reduce((sum, item) => sum + item.quantity, 0)} in your cart, ₹{cart.total}.{" "}
              <Link href="/cart">Go to cart</Link>
            </p>
          )}
        </div>
      )}
    </>
  );
}
