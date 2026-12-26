"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorMessage } from "../components/message";
import { Quantity } from "../components/quantity";
import { api, useAction, useLoad } from "../lib/api";
import type { Cart, Group, PlaceResult, Preview } from "../lib/types";
import { GroupCart } from "./group";

export default function CartPage() {
  const router = useRouter();
  const { data: cart, setData: setCart, error: loadError, reload } = useLoad<Cart>("/cart");
  const { data: saved, setData: setSaved } = useLoad<{ group: Group | null }>("/group");
  const { busy, error, run } = useAction();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [secondAsk, setSecondAsk] = useState("");
  const [notice, setNotice] = useState("");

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

  const group = saved?.group ?? null;
  /** Shows what changed in the group. An open confirmation no longer fits, so it closes. */
  const showGroup = (next: Group | null) => {
    if (JSON.stringify(next?.people) !== JSON.stringify(group?.people)) {
      if (preview) setNotice("The order changed while you were confirming it. Please review it again.");
      closePreview();
    }
    setSaved({ group: next });
    void reload();
  };
  const changeGroup = (path: string, method: string, body?: unknown) =>
    run(async () => showGroup((await api<{ group?: Group }>(path, method, body)).group ?? null));

  const review = () =>
    run(async () => {
      setNotice("");
      setPreview(await api<Preview>("/orders/preview", "POST", {}));
    });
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
      {group ? (
        <>
          <GroupCart
            group={group}
            busy={busy}
            onChange={showGroup}
            setOwn={(dishId, quantity) => changeGroup(`/group/items/${dishId}`, "PUT", { quantity })}
            removeFriendDish={(guestId, dishId) => changeGroup(`/group/guests/${guestId}/items/${dishId}`, "DELETE")}
            close={() => changeGroup("/group", "DELETE")}
          />
          <p>
            <Link href={`/restaurants/${group.restaurant.id}`}>Add dishes for yourself</Link>
          </p>
          <p className="total">Total ₹{group.total}</p>
        </>
      ) : cart.items.length === 0 ? (
        <p>
          Your cart is empty. <Link href="/restaurants">Find food</Link>. To order with friends, open a restaurant and
          press “Order with friends” there.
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
                <Quantity name={item.name} value={item.quantity} max={20} disabled={busy}
                  onChange={(quantity) => setQuantity(item.dish_id, quantity)} />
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
      {notice && <p role="status" className="status warn">{notice}</p>}

      {cart.items.length > 0 && !preview && (
        <p className="actions">
          <button type="button" disabled={busy || cart.problems.length > 0} onClick={review}>
            Review order
          </button>
          <button type="button" className="plain" disabled={busy} onClick={() => change(() => api("/cart", "DELETE"))}>
            Empty cart
          </button>
          {saved && !group && (
            <button type="button" className="plain" disabled={busy} onClick={() => changeGroup("/group", "POST", {})}>
              Order with friends
            </button>
          )}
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
