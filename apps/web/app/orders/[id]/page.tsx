"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ErrorMessage } from "../../components/message";
import { People } from "../../components/people";
import { api, useAction, useLoad } from "../../lib/api";
import { STATUS_TEXT, type Order, type Person } from "../../lib/types";

export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const { data: order, setData: setOrder, error: loadError, reload } = useLoad<Order>(`/orders/${id}`);
  const { busy, error, run } = useAction();
  const finished = order?.status === "DELIVERED" || order?.status === "CANCELLED";

  useEffect(() => {
    if (finished) return;
    const timer = setInterval(reload, 3000);
    return () => clearInterval(timer);
  }, [finished, reload]);

  // Who gets what does not change any more, so it is loaded once.
  const [people, setPeople] = useState<Person[]>([]);
  useEffect(() => {
    api<{ people: Person[] }>(`/orders/${id}/people`).then((answer) => setPeople(answer.people), () => {});
  }, [id]);

  if (!order) return loadError ? <ErrorMessage text={loadError} /> : <p role="status">Loading…</p>;
  return (
    <>
      <h1>{STATUS_TEXT[order.status]}</h1>
      <p>
        {order.restaurant_name}, to {order.address}
      </p>
      {!finished && (
        <p className="muted">
          A real delivery would take about {order.eta_minutes} minutes. This demo takes two to three.
        </p>
      )}
      <ErrorMessage text={loadError || error} />
      <ol className="steps" aria-live="polite">
        {order.events.map((event) => (
          <li key={event.status}>
            {STATUS_TEXT[event.status]} <span className="muted">{new Date(event.at).toLocaleTimeString()}</span>
          </li>
        ))}
      </ol>
      <h2>Items</h2>
      <ul>
        {order.items.map((item) => (
          <li key={item.dish_id} className="row">
            <span>
              {item.quantity} × {item.name}
            </span>
            <span>₹{item.price * item.quantity}</span>
          </li>
        ))}
      </ul>
      <p className="total">Total ₹{order.total}</p>
      {people.length > 0 && (
        <>
          <h2>Who gets what</h2>
          <People people={people} nameOf={(person) => (person.name === "Host" ? "You" : person.name)} />
        </>
      )}
      {order.can_cancel && (
        <button
          type="button"
          disabled={busy}
          onClick={() => run(async () => setOrder(await api<Order>(`/orders/${id}/cancel`, "POST")))}
        >
          Cancel order
        </button>
      )}
    </>
  );
}
