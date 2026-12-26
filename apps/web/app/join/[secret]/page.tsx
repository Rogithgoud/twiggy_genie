"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DishRow } from "../../components/dish-row";
import { ErrorMessage } from "../../components/message";
import { People } from "../../components/people";
import { Quantity } from "../../components/quantity";
import { api, ApiError, messageOf, useAction } from "../../lib/api";
import { STATUS_TEXT, type Ended, type GuestGroup, type GuestMenu } from "../../lib/types";
import { useLive } from "../../lib/use-live";

const MAX_PORTIONS = 10;
const ENDED_TEXT = "This link does not work any more. Ask your friend for a new one.";
const hasEnded = (problem: unknown) => problem instanceof ApiError && problem.code === "GROUP_ENDED";

type Link = { restaurant: { name: string }; expires_at: string };

/** The page behind a shared link. Friends use it without an account. */
export default function JoinPage() {
  const { secret } = useParams<{ secret: string }>();
  const [group, setGroup] = useState<GuestGroup | null>(null);
  const [link, setLink] = useState<Link | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    api<GuestGroup>(`/join/${secret}/group`).then(setGroup, async (error) => {
      if (!(error instanceof ApiError) || error.status !== 401) return setProblem(messageOf(error));
      await api<{ link: Link }>(`/join/${secret}`).then((answer) => setLink(answer.link), (e) => setProblem(messageOf(e)));
    });
  }, [secret]);

  if (problem) {
    return (
      <>
        <h1>Order with friends</h1>
        <ErrorMessage text={problem} />
      </>
    );
  }
  if (group) return <Joined secret={secret} group={group} setGroup={setGroup} end={() => setProblem(ENDED_TEXT)} />;
  if (link) return <JoinForm secret={secret} link={link} onJoined={setGroup} />;
  return <p role="status">Loading…</p>;
}

const readRules = (form: FormData) => ({
  diet: String(form.get("diet")),
  allergens: String(form.get("allergens")).split(",").map((word) => word.trim()).filter(Boolean),
});

function RulesFields({ diet = "", allergens = [] }: { diet?: string; allergens?: string[] }) {
  return (
    <>
      <label>
        Diet
        <select name="diet" defaultValue={diet} required>
          <option value="" disabled>Choose one</option>
          <option value="jain">Jain</option>
          <option value="veg">Vegetarian</option>
          <option value="eggetarian">Vegetarian and egg</option>
          <option value="nonveg">Everything</option>
        </select>
      </label>
      <label>
        Allergies
        <input name="allergens" defaultValue={allergens.join(", ").replaceAll("_", " ")} placeholder="peanut, milk" />
        <small>Separate them with commas. Leave it empty if you have none.</small>
      </label>
    </>
  );
}

function JoinForm({ secret, link, onJoined }: { secret: string; link: Link; onJoined: (group: GuestGroup) => void }) {
  const { busy, error, run } = useAction();
  const join = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => onJoined(await api(`/join/${secret}`, "POST", { name: String(form.get("name")), ...readRules(form) })));
  };
  return (
    <>
      <h1>Order together from {link.restaurant.name}</h1>
      <p>A friend is ordering and asks what you want. You do not need an account.</p>
      <form onSubmit={join}>
        <label>
          Your first name
          <input name="name" required maxLength={30} autoComplete="given-name" />
          <small>Everyone in this group sees your name and your dishes, but not your diet or allergies.</small>
        </label>
        <RulesFields />
        <ErrorMessage text={error} />
        <button disabled={busy}>See the menu</button>
      </form>
    </>
  );
}

function Joined({ secret, group, setGroup, end }: {
  secret: string; group: GuestGroup; setGroup: (group: GuestGroup) => void; end: () => void;
}) {
  const [menu, setMenu] = useState<GuestMenu | null>(null);
  const [notice, setNotice] = useState("");
  const { busy, error, run } = useAction();
  const { me, order } = group;
  const ordered = order !== null;

  const loadMenu = useCallback(
    () => api<GuestMenu>(`/join/${secret}/menu`).then(setMenu, () => {}), [secret]);
  // Again when the host moves to another restaurant.
  useEffect(() => {
    if (!ordered) void loadMenu();
  }, [loadMenu, ordered, group.restaurant.id]);

  useLive<GuestGroup | Ended>(`/join/${secret}/events`, (next) => {
    if ("ended" in next) {
      end();
      return true;
    }
    setGroup(next);
    return next.order?.status === "DELIVERED" || next.order?.status === "CANCELLED";
  });

  const change = (action: () => Promise<void>) =>
    run(async () => {
      setNotice("");
      try {
        await action();
      } catch (problem) {
        if (hasEnded(problem)) return end();
        await loadMenu(); // the host's rules or the menu may have changed
        throw problem;
      }
    });
  const want = (dishId: string, quantity: number) =>
    change(async () => setGroup(await api(`/join/${secret}/items/${dishId}`, "PUT", { quantity })));
  const saveRules = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const rules = readRules(new FormData(event.currentTarget));
    void change(async () => {
      const { removed, ...next } = await api<GuestGroup & { removed: string[] }>(`/join/${secret}/rules`, "PATCH", rules);
      setGroup(next);
      setNotice(removed.length > 0 ? `Saved. Removed because they no longer fit: ${removed.join(", ")}.` : "Saved.");
      await loadMenu();
    });
  };

  const mine = new Map(group.people.find((person) => person.you)?.items.map((item) => [item.dish_id, item.quantity]));
  const people = <People people={group.people} nameOf={(person) => (person.you ? `${person.name} (you)` : person.name)} />;
  if (order) {
    return (
      <>
        <h1>{STATUS_TEXT[order.status]}</h1>
        <p>Your friend placed the order at {group.restaurant.name}. This page follows it.</p>
        <ol aria-live="polite">
          {order.events.map((event) => (
            <li key={event.status}>
              {STATUS_TEXT[event.status]} <span className="muted">{new Date(event.at).toLocaleTimeString()}</span>
            </li>
          ))}
        </ol>
        {people}
        <p className="total">Total ₹{group.total}</p>
      </>
    );
  }
  return (
    <>
      <h1>{group.restaurant.name}</h1>
      <p>
        Hi {me.name}, add what you want. Your friend sees it at once and places the order for everyone.
      </p>
      <details>
        <summary>
          Your food rules: {me.diet === "nonveg" ? "everything" : me.diet}
          {me.allergens.length > 0 && `, no ${me.allergens.join(", ").replaceAll("_", " ")}`}
        </summary>
        <form onSubmit={saveRules} key={JSON.stringify(me)}>
          <RulesFields diet={me.diet} allergens={me.allergens} />
          <button disabled={busy}>Save</button>
        </form>
      </details>
      {notice && <p role="status" className="status good">{notice}</p>}

      {!menu && <p role="status">Loading the menu…</p>}
      {menu && (
        <>
          {menu.warnings.map((text) => <ErrorMessage key={text} text={text} />)}
          {!menu.restaurant.open_now && <p className="status bad">This restaurant is closed right now.</p>}
          {menu.hidden_for_you + menu.hidden_for_host > 0 && (
            <p className="muted">
              Every dish has to suit both of you.
              {menu.hidden_for_you > 0 && ` ${menu.hidden_for_you} hidden because of your diet or allergies.`}
              {menu.hidden_for_host > 0 && ` ${menu.hidden_for_host} hidden because of your friend’s food rules.`}
            </p>
          )}
          <ul>
            {menu.dishes.map((dish) => (
              <DishRow key={dish.id} dish={dish}>
                {dish.available || mine.has(dish.id) ? (
                  <Quantity name={dish.name} value={mine.get(dish.id) ?? 0} max={dish.available ? MAX_PORTIONS : 0}
                    disabled={busy} onChange={(quantity) => want(dish.id, quantity)} />
                ) : (
                  <span className="muted">Sold out</span>
                )}
              </DishRow>
            ))}
          </ul>
        </>
      )}

      <h2>The order so far</h2>
      {people}
      <div className="bar">
        <ErrorMessage text={error} />
        <p className="total" role="status">Everyone together ₹{group.total}</p>
      </div>
    </>
  );
}
