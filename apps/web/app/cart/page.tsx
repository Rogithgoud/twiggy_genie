"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorMessage } from "../components/message";
import { api, useAction, useLoad } from "../lib/api";
import type { Cart, PlaceResult, Preview } from "../lib/types";

export default function CartPage() {
  const router = useRouter();
  const { data: cart, setData: setCart, error: loadError, reload } = useLoad<Cart>("/cart");
  const { busy, error, run } = useAction();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [secondAsk, setSecondAsk] = useState("");

  const closePreview = () => {
    setPreview(null);
    setSecondAsk("");
  };
  // Any change makes the old confirmation useless, so its panel closes.
  const change = (request: () => Promise<Cart>) =>
    run(async () => {
      closePreview();
      setCart(await request());
    });
  const setQuantity = (dishId: string, quantity: number) =>
    change(() => api(`/cart/items/${dishId}`, "PUT", { quantity }));

  const review = () => run(async () => setPreview(await api<Preview>("/orders/preview", "POST", {})));
  const confirm = (confirmationId: string) =>
    run(async () => {
      try {
        const result = await api<PlaceResult>("/orders", "POST", { confirmation_id: confirmationId });
        if (result.status === "placed") return router.push(`/orders/${result.order.id}`);
        setPreview(result.preview);
        setSecondAsk(result.message);
      } catch (problem) {
        closePreview();
        await reload();
        throw problem;
      }
    });

  if (!cart) return loadError ? <ErrorMessage text={loadError} /> : <p role="status">Loading…</p>;
  return (
    <>
      <h1>Cart</h1>
      {cart.items.length === 0 ? (
        <p>
          Your cart is empty. <Link href="/restaurants">Find food</Link>
        </p>
      ) : (
        <>
          <p>
            From <Link href={`/restaurants/${cart.restaurant?.id}`}>{cart.restaurant?.name}</Link>, about{" "}
            {cart.eta_minutes} minutes
          </p>
          <ul>
            {cart.items.map((item) => (
              <li key={item.dish_id} className="row">
                <div>
                  <strong>{item.name}</strong>
                  <p className="muted">
                    ₹{item.price} each, ₹{item.line_total}
                  </p>
                </div>
                <div className="quantity">
                  <button type="button" disabled={busy} aria-label={`One less ${item.name}`}
                    onClick={() => setQuantity(item.dish_id, item.quantity - 1)}>
                    −
                  </button>
                  <span>{item.quantity}</span>
                  <button type="button" disabled={busy || item.quantity >= 20} aria-label={`One more ${item.name}`}
                    onClick={() => setQuantity(item.dish_id, item.quantity + 1)}>
                    +
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <p className="total">Total ₹{cart.total}</p>
        </>
      )}

      {[...cart.problems.map((problem) => problem.message), ...cart.warnings].map((text) => (
        <ErrorMessage key={text} text={text} />
      ))}
      <ErrorMessage text={error} />

      {cart.items.length > 0 && !preview && (
        <p className="actions">
          <button type="button" disabled={busy || cart.problems.length > 0} onClick={review}>
            Review order
          </button>
          <button type="button" className="plain" disabled={busy} onClick={() => change(() => api("/cart", "DELETE"))}>
            Empty cart
          </button>
        </p>
      )}

      {preview && (
        <section className="panel" aria-label="Confirm your order">
          <h2>{secondAsk ? "Please confirm once more" : "Confirm your order"}</h2>
          {secondAsk ? (
            <p role="alert">{secondAsk}</p>
          ) : (
            preview.reasons.map((reason) => <p key={reason.code}>{reason.message} You will be asked twice.</p>)
          )}
          <p>
            ₹{preview.cart.total} from {preview.cart.restaurant?.name}, delivered to {preview.address} in about{" "}
            {preview.cart.eta_minutes} minutes.
          </p>
          <p className="actions">
            <button type="button" disabled={busy} onClick={() => confirm(preview.confirmation_id)}>
              {secondAsk ? `Yes, order for ₹${preview.cart.total}` : "Place order"}
            </button>
            <button type="button" className="plain" disabled={busy} onClick={closePreview}>
              Go back
            </button>
          </p>
        </section>
      )}

      <section>
        <h2>Someone else eating?</h2>
        <p className="muted">
          Rules for this order: {cart.rules.diet} diet
          {cart.rules.allergens.length > 0 && `, no ${cart.rules.allergens.join(", ").replaceAll("_", " ")}`}. You can
          add stricter rules here. They stay until the order is placed.
        </p>
        <form
          className="filters"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const extra_allergens = String(form.get("allergens")).split(",").map((a) => a.trim()).filter(Boolean);
            const extra_diet = form.get("diet") || undefined;
            void change(() => api("/cart/rules", "POST", { extra_allergens, extra_diet }));
          }}
        >
          <label>
            Diet
            <select name="diet">
              <option value="">No change</option>
              <option value="jain">Jain</option>
              <option value="veg">Vegetarian</option>
              <option value="eggetarian">Vegetarian and egg</option>
            </select>
          </label>
          <label>
            Allergies
            <input name="allergens" placeholder="peanut, milk" />
          </label>
          <button disabled={busy}>Add rules</button>
        </form>
      </section>
    </>
  );
}
