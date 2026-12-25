"use client";

import Link from "next/link";
import { useState } from "react";
import { DishRow } from "../components/dish-row";
import { ErrorMessage } from "../components/message";
import { useLoad } from "../lib/api";
import type { SearchResult } from "../lib/types";

export default function RestaurantsPage() {
  const [query, setQuery] = useState("");
  const { data, error } = useLoad<SearchResult>(`/restaurants${query}`);

  const search = (form: FormData) => {
    const filled = [...form.entries()].filter(([, value]) => value !== "") as [string, string][];
    setQuery(`?${new URLSearchParams(filled)}`);
  };

  return (
    <>
      <h1>Restaurants{data && ` in ${data.city}`}</h1>
      <form
        className="filters"
        onSubmit={(event) => {
          event.preventDefault();
          search(new FormData(event.currentTarget));
        }}
      >
        <label>
          Dish or restaurant
          <input name="text" type="search" maxLength={100} />
        </label>
        <label>
          Food type
          <select name="food_type">
            <option value="">Any</option>
            <option value="jain">Jain</option>
            <option value="veg">Veg</option>
            <option value="egg">Egg</option>
            <option value="nonveg">Non-veg</option>
          </select>
        </label>
        <label>
          Highest price (₹)
          <input name="max_price" type="number" min={1} />
        </label>
        <label>
          Sort by
          <select name="sort">
            <option value="rating">Rating</option>
            <option value="price">Price</option>
            <option value="eta">Delivery time</option>
          </select>
        </label>
        <label className="check">
          <input name="include_closed" type="checkbox" value="true" /> Show closed restaurants
        </label>
        <button>Search</button>
      </form>

      <ErrorMessage text={error} />
      {!data && !error && <p role="status">Loading…</p>}
      {data && data.hidden_by_safety > 0 && (
        <p className="muted">
          {data.hidden_by_safety} dishes are hidden because they do not fit your diet or allergies.
        </p>
      )}
      {data && data.unmatched_words.length > 0 && <p>Nothing found for: {data.unmatched_words.join(", ")}.</p>}
      {data?.restaurants.length === 0 && <p>Nothing matches. Try fewer filters.</p>}
      {data?.restaurants.map((restaurant) => (
        <section key={restaurant.id}>
          <h2>
            <Link href={`/restaurants/${restaurant.id}`}>{restaurant.name}</Link>
          </h2>
          <p className="muted">
            {[...restaurant.cuisines, restaurant.area].filter(Boolean).join(" · ")} · {restaurant.distance_km} km · rated {restaurant.rating}
            {!restaurant.open_now && " · closed now"}
          </p>
          <ul>
            {restaurant.dishes.map((dish) => (
              <DishRow key={dish.id} dish={dish} />
            ))}
          </ul>
          {restaurant.matching_dishes > restaurant.dishes.length && (
            <Link href={`/restaurants/${restaurant.id}`}>See the whole menu</Link>
          )}
        </section>
      ))}
    </>
  );
}
