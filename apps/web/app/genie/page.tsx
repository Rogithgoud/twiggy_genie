"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ErrorMessage } from "../components/message";
import type { ChatMessage, GenieHome, Limits, Part } from "../lib/types";
import { CartLines, OrderCard, PreviewCard, Trace } from "./parts";
import { useGenie } from "./use-genie";

const STARTERS = [
  "Something spicy under ₹300 in 40 minutes",
  "A mild vegetarian dinner",
  "Biryani for two",
  "I'm hungry",
];

const list = (names: string[]) => names.join(", ").replaceAll("_", " ");

function describeLimits(limits: Limits | null): string {
  if (!limits) return "";
  return [
    limits.diet && (limits.diet === "veg" ? "vegetarian" : limits.diet),
    limits.allergens.length > 0 && `no ${list(limits.allergens)}`,
    limits.max_total !== null && `up to ₹${limits.max_total}`,
  ].filter(Boolean).join(", ");
}

/** Neighbouring tool calls become one block. */
function group(parts: Part[]): (Part | Extract<Part, { type: "tool" }>[])[] {
  const groups: (Part | Extract<Part, { type: "tool" }>[])[] = [];
  for (const part of parts) {
    const last = groups.at(-1);
    if (part.type !== "tool") groups.push(part);
    else if (Array.isArray(last)) last.push(part);
    else groups.push([part]);
  }
  return groups;
}

function starters(home: GenieHome | null): string[] {
  const usual = home?.usual;
  if (!usual) return STARTERS;
  return [`My usual from ${usual.restaurant_name}: ${usual.dishes.map((dish) => dish.name).join(", ")}`, ...STARTERS.slice(0, 3)];
}

export default function GeniePage() {
  const { home, messages, limits, cart, previewId, busy, error, send, stop, newChat, reload } = useGenie();
  const [text, setText] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  // Open at the newest message, then follow the answer unless the reader scrolled up.
  const opened = useRef(false);
  useEffect(() => {
    if (messages.length > 0 && !opened.current) {
      opened.current = true;
      end.current?.scrollIntoView({ block: "end" });
      return;
    }
    const gap = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
    if (gap < 300) end.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const submit = async (message: string, confirmationId?: string) => {
    const clean = message.trim();
    if (!clean || busy) return;
    if (!confirmationId) setText("");
    end.current?.scrollIntoView({ block: "end" });
    if (!(await send(clean, confirmationId)) && !confirmationId) setText(clean);
    input.current?.focus({ preventScroll: true });
  };
  const limitText = describeLimits(limits);
  const budget = home?.budget ?? null;
  const lowerBudget = budget !== null && limits?.max_total != null && budget < limits.max_total;
  const count = cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;

  const drawPart = (part: Part, index: number) => {
    switch (part.type) {
      case "text":
        return <p key={index} className="said">{part.text}</p>;
      case "preview":
        return (
          <PreviewCard key={index} part={part} busy={busy} active={part.confirmation_id === previewId}
            onConfirm={() => void submit("yes", part.confirmation_id)}
            onChange={() => {
              input.current?.focus();
            }} />
        );
      case "order":
        return <OrderCard key={index} order={part.order} />;
      case "error":
        return <ErrorMessage key={index} text={part.message} />;
      default:
        return null;
    }
  };
  const drawMessage = (message: ChatMessage, index: number) => (
    <li key={message.id} className={message.role}>
      <span className="hidden">{message.role === "user" ? "You:" : "Genie:"}</span>
      {group(message.parts).map((part, i) => (Array.isArray(part) ? <Trace key={i} tools={part} /> : drawPart(part, i)))}
      {busy && index === messages.length - 1 && message.role === "assistant" && message.parts.length === 0 && (
        <p className="muted" role="status">Genie is thinking…</p>
      )}
    </li>
  );

  if (!home) {
    return error ? (
      <>
        <ErrorMessage text={error} />
        <button type="button" onClick={() => void reload()}>Try again</button>
      </>
    ) : <p role="status">Loading…</p>;
  }
  return (
    <div className="genie">
      <section className="chat" aria-label="Chat with Genie">
        <header>
          <h1>Genie</h1>
          <button type="button" className="plain cart-toggle" aria-expanded={cartOpen} aria-controls="cart-panel"
            onClick={() => setCartOpen(!cartOpen)}>
            Cart{count > 0 && ` (${count})`}
          </button>
          <button type="button" className="plain" disabled={busy || messages.length === 0} onClick={() => void newChat()}>
            New chat
          </button>
        </header>

        {messages.length === 0 && (
          <div className="empty">
            <p>Tell me what you feel like eating. I follow your diet and allergies, and I never order before you say yes.</p>
            {home.ready && (
              <ul>
                {starters(home).map((starter) => (
                  <li key={starter}>
                    <button type="button" className="starter" disabled={busy} onClick={() => void submit(starter)}>
                      {starter}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <ol className="messages" aria-live="polite" aria-busy={busy}>
          {messages.map(drawMessage)}
          {busy && messages.at(-1)?.role === "user" && (
            <li className="assistant"><p className="muted" role="status">Genie is still answering…</p></li>
          )}
        </ol>

        <form className="composer" onSubmit={(event) => {
          event.preventDefault();
          void submit(text);
        }}>
          <ErrorMessage text={home.ready ? error : "Genie is not set up on this server. It needs a Gemini API key. You can still order from the Restaurants page."} />
          {limitText && (
            <p className="muted">In this chat: {limitText}. Start a new chat to lift this.{lowerBudget && (
              <> The ₹{budget} budget in your <Link href="/profile">Profile</Link> is lower, so Genie asks twice above that.</>
            )}</p>
          )}
          <div>
            <label className="hidden" htmlFor="message">Message to Genie</label>
            <textarea id="message" ref={input} rows={1} maxLength={1000} value={text} disabled={!home.ready}
              placeholder="What would you like to eat?"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void submit(text);
                }
              }} />
            {busy ? (
              <button type="button" onClick={stop}>Stop</button>
            ) : (
              <button disabled={!home.ready || !text.trim()}>Send</button>
            )}
          </div>
        </form>
        <div ref={end} />
      </section>

      <aside id="cart-panel" className={cartOpen ? "open" : undefined} aria-label="Your cart"
        onKeyDown={(event) => {
          if (event.key === "Escape") setCartOpen(false);
        }}>
        <h2>Your cart</h2>
        {!cart ? <p className="muted">Loading…</p> : cart.items.length === 0 ? (
          <p className="muted">Empty. Ask Genie, or look at the <Link href="/restaurants">restaurants</Link>.</p>
        ) : (
          <>
            <p className="muted">{cart.restaurant?.name}, about {cart.eta_minutes} minutes</p>
            <CartLines cart={cart} />
            {cart.problems.map((problem) => <ErrorMessage key={problem.message} text={problem.message} />)}
            <Link href="/cart">Edit the cart</Link>
          </>
        )}
      </aside>
    </div>
  );
}
