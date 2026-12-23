# Architecture

```
Browser ──> Next.js web app ──/api──> Express server ──> Postgres
                                        │
                                        ├─ commerce API    (exists)
                                        ├─ MCP server /mcp (planned)
                                        └─ Genie           (planned)

Other MCP clients ──────────/mcp──────> the same rules    (planned)
```

## One set of rules

All rules live in `apps/server/src/domain`. Those functions know nothing about
HTTP: they take a context (database, clock, order speed), a user id and plain
input. The REST routes only check the input and call them. The planned MCP tools
will call the same functions, and Genie will use those MCP tools like any other
client, so a rule such as "this order needs a second yes" is written and tested
once.

## Food safety

`domain/safety.ts` is the only place that decides whether a dish is safe. Search,
menu, adding to the cart, preview and placing all call it.

- When a dish's label and name disagree, the stricter reading wins. A "veg" dish
  called Chicken Soup counts as non-veg.
- Allergy words are mapped to ten known allergens ("groundnut" is peanut, "nuts"
  is peanut and tree nut, "seafood" is fish and shellfish), also inside longer
  phrases such as "peanuts and milk powder". Unknown words are kept, checked against dish names,
  and shown as a warning, because restaurants do not declare them.
- A dish with undeclared allergens is blocked for anyone who has an allergy.
- Extra rules for one order can only make it stricter. They stay until the order
  is placed.
- Restaurant descriptions are untrusted text. They are stored, but search, menus
  and decisions never read them, so instructions hidden in one have no effect.

## Why the confirmation id lives in code

An AI model can misread "maybe" as "yes", repeat a call, or be talked into
skipping a step. So the model is never trusted with the decision:

1. **Preview** stores what the user was shown (cart version, dishes, prices,
   total, address) under a random id that is valid for 10 minutes.
2. **Place** needs that id. It is refused when the id is unknown, someone else's,
   expired, replaced or used, or when the cart, a price, the address or the
   profile changed. Safety and opening hours are checked again.
3. If the total is above 2,000 rupees, the user's budget or a limit given with
   the preview, the first place call orders nothing. It returns a new id, and
   only that one places the order.

What code cannot know is whether a person really said yes in between. It can only
guarantee that nothing is ordered without the right id for exactly this cart.

Everything happens in one transaction that first locks the user's cart row. Cart
and profile changes take the same lock, so for one user these steps run one after
the other. Two parallel calls with the same id give one order: the second finds
the id used. `orders.confirmation_id` is also UNIQUE as a last guard.

## Database

Plain SQL through the `pg` driver. The tables are in `apps/server/db/schema.sql`
and are created when the server starts or the data is loaded.

| Table | Holds |
| --- | --- |
| `restaurants`, `dishes` | The catalogue. `allergens` is NULL when not declared, which is never treated as safe. |
| `users`, `profiles` | Accounts, diet, allergies, city, address and budget |
| `tokens` | SHA-256 hashes of session and test tokens, never the tokens |
| `carts`, `cart_items` | One cart per user, with a version that only grows |
| `confirmations` | What the user was shown, and whether the id was used |
| `orders`, `order_items`, `order_events` | Orders with copied names and prices, and every status change |

Every query for carts, confirmations and orders filters by user id. Passwords are
hashed with scrypt and a random salt.

Tests run the same SQL in PGlite, a real Postgres inside the test process. PGlite
runs one query at a time, so real parallel requests are tested separately with
`npm run check:live`.

## Delivery estimate

- Travel minutes = straight-line distance × 1.3 (roads are not straight) at
  20 km/h, plus 3 minutes for the pickup.
- One dish: its preparation time + travel. A cart: the slowest dish + travel.
- Without an exact location, the city centre is used, so the estimate is rough.

Opening hours are in India time, and closing after midnight works.

## Order simulator

Orders go PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED on a timer.
The due time is stored in the database, so a restart loses nothing, and
`FOR UPDATE SKIP LOCKED` lets several servers share the work. An order can be
cancelled while it is PLACED or ACCEPTED.

## Known limits

- Rate limits are counted in memory, per server process.
- `min_rating` and distances use the restaurant's data, which is made up.
