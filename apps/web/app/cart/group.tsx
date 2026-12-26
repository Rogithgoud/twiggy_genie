"use client";

import { useRef, useState } from "react";
import { People } from "../components/people";
import { Quantity } from "../components/quantity";
import { useLive } from "../lib/use-live";
import type { Ended, Group } from "../lib/types";

/** The cart split by person. It changes by itself when a friend adds something. */
export function GroupCart({ group, busy, onChange, setOwn, removeFriendDish, close }: {
  group: Group;
  busy: boolean;
  onChange: (group: Group | null) => void;
  setOwn: (dishId: string, quantity: number) => void;
  removeFriendDish: (guestId: string, dishId: string) => void;
  close: () => void;
}) {
  const last = useRef("");
  useLive<Group | Ended>("/group/events", (next) => {
    if ("ended" in next) {
      onChange(null);
      return true;
    }
    const text = JSON.stringify(next);
    if (last.current !== text) onChange(next);
    last.current = text;
    return false;
  });

  return (
    <>
      <ShareLink secret={group.secret} />
      <p className="muted">
        The link works until {time(group.expires_at)}. Friends choose their own dishes from {group.restaurant.name}.
        Every dish has to suit you as well as the friend who adds it. Only you can place the order.
      </p>
      <People
        people={group.people}
        nameOf={(person) => (person.guest_id === null ? "You" : person.name)}
        action={(person, item) =>
          person.guest_id === null ? (
            <Quantity name={item.name} value={item.quantity} max={20} disabled={busy}
              onChange={(quantity) => setOwn(item.dish_id, quantity)} />
          ) : (
            <button type="button" className="plain" disabled={busy} aria-label={`Remove ${item.name} of ${person.name}`}
              onClick={() => removeFriendDish(person.guest_id!, item.dish_id)}>
              Remove
            </button>
          )
        }
      />
      <p>
        <button type="button" className="plain" disabled={busy} onClick={close}>
          Close the link
        </button>{" "}
        <span className="muted">Dishes that are already here stay.</span>
      </p>
    </>
  );
}

const time = (at: string) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function ShareLink({ secret }: { secret: string }) {
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const copy = async () => {
    field.current?.select();
    await navigator.clipboard.writeText(field.current!.value).then(() => setCopied(true), () => setCopied(false));
  };
  return (
    <div className="share">
      <label>
        Link for your friends
        <input ref={field} readOnly value={`${window.location.origin}/join/${secret}`} onFocus={(event) => event.target.select()} />
      </label>
      <button type="button" onClick={copy}>
        {copied ? "Copied" : "Copy link"}
      </button>
    </div>
  );
}
