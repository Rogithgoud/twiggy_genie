# Architecture

```
Browser ──> Next.js web app ──/api──> Express server ──> Postgres
                                        │
                                        ├─ commerce API    (exists)
                                        ├─ MCP server /mcp (exists)
                                        └─ Genie           (planned)

Other MCP clients ──────────/mcp──────> the same rules    (exists)
```

## One set of rules

All rules live in `apps/server/src/domain`. Those functions know nothing about
HTTP: they take a context (database, clock, order speed), a user id and plain
input. The REST routes only check the input and call them. The MCP tools
call the same functions, and Genie will use those MCP tools like any other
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

## MCP server

`mcp/endpoint.ts` handles a request in this order: host name, `Origin`, token,
tools. Each request gets a fresh server for the user the token belongs to, so
nothing is kept between requests and no tool takes a user id.

| Token | Website and `/api` | `/mcp` | Lifetime |
| --- | --- | --- | --- |
| session (login) | yes | no | 30 days |
| mcp (made by the user for an assistant) | no | yes | 30 days, or until removed |
| eval (test user) | yes | yes | 24 hours |

So an assistant can order, but cannot change the diet, allergies or address, or
make more tokens. `mcp/server.ts` holds the 8 tools and no rules. Inputs are
strict: a misspelled `exclude_allergens` is refused instead of ignored. Outputs
have strict schemas too, so a new database field cannot slip out. Unexpected
errors are logged and shown as `INTERNAL`.

If `add_to_cart` brings an extra rule and its dish is refused, the rule stays on
the cart, so it also protects the next dish.

Search ranks dishes by how many words match instead of requiring all of them.
Words such as "something" or "for two" are ignored, and "spicy", "mild", "veg" and
"jain" look at the dish, not its name. `unmatched_words` says what was not found.

## Untrusted text

Restaurants write the text that a model later reads, so it could contain orders
for the model. There are four layers:

1. Descriptions are never read by any query that feeds a tool or a page.
2. Names, areas and cuisines are cleaned once, when the data is loaded
   (`dataset/clean.ts`): one line, no markup or invisible characters, at most 80
   characters. A name that reads like an instruction becomes "Restaurant r012".
3. The server tells clients that tool results are data, not instructions.
4. If a model is fooled anyway, the rules in code still hold.

The word list in layer 2 can be tricked, so nothing depends on it. When cleaning
changes a dish name, the original is kept in `dishes.original_name` and only the
safety check reads it. A peanut dish cannot hide behind a neutral name.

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

What code cannot know is whether a person really said yes in between. A model that
ignores its instructions could call preview and then place, twice for a large
order. It still could not order an unsafe dish, more than was previewed, or twice
with one id. `place_order` is marked as destructive, so clients that follow that
hint ask the person themselves.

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
| `tokens` | SHA-256 hashes of session, assistant and test tokens, never the tokens |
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
- The search words are English and common Indian dish names; there is no spelling
  correction beyond a few variants such as "biriyani".
- An extra rule on a cart can only be removed by placing the order.
- `min_rating` and distances use the restaurant's data, which is made up.
