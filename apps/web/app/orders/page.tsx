"use client";

import Link from "next/link";
import { ErrorMessage } from "../components/message";
import { useLoad } from "../lib/api";
import { STATUS_TEXT, type Order } from "../lib/types";

export default function OrdersPage() {
  const { data, error } = useLoad<{ orders: Order[] }>("/orders");
  return (
    <>
      <h1>Orders</h1>
      <ErrorMessage text={error} />
      {!data && !error && <p role="status">Loading…</p>}
      {data?.orders.length === 0 && <p>You have not ordered anything yet.</p>}
      <ul>
        {data?.orders.map((order) => (
          <li key={order.id} className="row">
            <div>
              <Link href={`/orders/${order.id}`}>{order.restaurant_name}</Link>
              <p className="muted">
                {new Date(order.placed_at).toLocaleString()} · ₹{order.total}
              </p>
            </div>
            <span>{STATUS_TEXT[order.status]}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
