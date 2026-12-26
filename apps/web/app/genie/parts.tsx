"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { STATUS_TEXT, type Cart, type Order, type Part } from "../lib/types";

type ToolPart = Extract<Part, { type: "tool" }>;
type PreviewPart = Extract<Part, { type: "preview" }>;

/** What Genie did, in plain words. The raw input and output are one click away. */
export function Trace({ tools }: { tools: ToolPart[] }) {
  const running = tools.some((tool) => tool.status === "running");
  return (
    <details className="trace" open={running || undefined}>
      <summary>{running ? "Working…" : tools.length === 1 ? "What Genie did" : `What Genie did (${tools.length} steps)`}</summary>
      <ol>
        {tools.map((tool) => (
          <li key={tool.id} className={tool.status === "refused" ? "refused" : undefined}>
            {tool.label}
            {tool.status === "running" ? "…" : (
              <details>
                <summary>Raw data</summary>
                <p className="muted">
                  Tool <code>{tool.name}</code>, input:
                </p>
                <pre tabIndex={0}>{JSON.stringify(tool.input, null, 2)}</pre>
                <p className="muted">Output:</p>
                <pre tabIndex={0}>{JSON.stringify(tool.output, null, 2)}</pre>
              </details>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}

export function CartLines({ cart }: { cart: Pick<Cart, "items" | "total"> }) {
  return (
    <>
      <ul>
        {cart.items.map((item) => (
          <li key={item.dish_id} className="row">
            <span>
              {item.quantity} × {item.name}
            </span>
            <span>₹{item.line_total}</span>
          </li>
        ))}
      </ul>
      <p className="total">Total ₹{cart.total}</p>
    </>
  );
}

export function PreviewCard({ part, active, busy, onConfirm, onChange }: {
  part: PreviewPart;
  /** False for older previews, which can no longer be confirmed. */
  active: boolean;
  busy: boolean;
  onConfirm: () => void;
  onChange: () => void;
}) {
  const { cart, address, reasons } = part.preview;
  return (
    <section className={active ? "panel card" : "panel card old"} aria-label="Order to confirm">
      <h2>{part.second ? "Please confirm once more" : active ? "Confirm your order" : "Order preview"}</h2>
      <p className="muted">
        {cart.restaurant?.name}, about {cart.eta_minutes} minutes, to {address}
      </p>
      <CartLines cart={cart} />
      {[...reasons.map((reason) => reason.message), ...cart.warnings].map((text) => (
        <p key={text} className="status warn">
          {text}
        </p>
      ))}
      {active && reasons.length > 0 && !part.second && <p className="muted">You will be asked twice.</p>}
      {active && (
        <p className="actions">
          <button type="button" disabled={busy} onClick={onConfirm}>
            {part.second ? `Yes, order for ₹${cart.total}` : "Confirm"}
          </button>
          <button type="button" className="plain" disabled={busy} onClick={onChange}>
            Change
          </button>
        </p>
      )}
    </section>
  );
}

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const isFinished = (order: Order) => order.status === "DELIVERED" || order.status === "CANCELLED";

/** Follows the order by itself: the server pushes every new status. */
export function OrderCard({ order: first }: { order: Order }) {
  const [order, setOrder] = useState(first);
  useEffect(() => {
    // An old chat can show an order that has moved on since, so always ask once.
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout>;
    const connect = () => {
      source = new EventSource(`/api/orders/${first.id}/events`);
      source.onmessage = (event) => {
        const next = JSON.parse(event.data as string) as Order;
        setOrder(next);
        if (isFinished(next)) source.close();
      };
      // The browser connects again when the server ends the stream, but gives up after an error answer.
      source.onerror = () => {
        if (source.readyState === EventSource.CLOSED) retry = setTimeout(connect, 5000);
      };
    };
    connect();
    return () => {
      clearTimeout(retry);
      source.close();
    };
  }, [first.id]);

  const step = STEPS.indexOf(order.status);
  return (
    <section className="panel card" aria-label="Order status">
      <h2 role="status">{STATUS_TEXT[order.status]}</h2>
      <p className="muted">
        {order.restaurant_name}, ₹{order.total}
        {!isFinished(order) && `, a real delivery would take about ${order.eta_minutes} minutes`}
      </p>
      {step >= 0 && (
        <ol className="progress" aria-hidden="true">
          {STEPS.map((name, i) => (
            <li key={name} className={i <= step ? "reached" : undefined} />
          ))}
        </ol>
      )}
      <Link href={`/orders/${order.id}`}>Order details</Link>
    </section>
  );
}
