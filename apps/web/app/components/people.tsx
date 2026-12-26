import type { ReactNode } from "react";
import type { Person } from "../lib/types";

type Item = Person["items"][number];

/** Who gets what, with a subtotal for each. "action" adds buttons to a dish. */
export function People<P extends Person>({ people, nameOf, action }: {
  people: P[]; nameOf: (person: P) => string; action?: (person: P, item: Item) => ReactNode;
}) {
  return people.map((person) => (
    <section key={person.name} className="person" aria-label={nameOf(person)}>
      <h3>
        {nameOf(person)} <span>₹{person.subtotal}</span>
      </h3>
      {person.items.length === 0 && <p className="muted">Nothing yet</p>}
      <ul>
        {person.items.map((item) => (
          <li key={item.dish_id} className="row">
            <div>
              {item.quantity} × {item.name}
              <p className="muted">₹{item.line_total}</p>
            </div>
            {action?.(person, item)}
          </li>
        ))}
      </ul>
    </section>
  ));
}
