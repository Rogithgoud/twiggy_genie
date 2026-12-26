# Architecture

```
Browser ──> Next.js web app ──/api──> Express server ──> Postgres
                                        │
                                        ├─ commerce API
                                        ├─ MCP server /mcp
                                        └─ Genie ──/mcp──> its own MCP server
                                             └──> Gemini

Other MCP clients ──────────/mcp──────> the same rules
```

## One set of rules

All rules live in `apps/server/src/domain`. Those functions know nothing about
HTTP: they take a context (database, clock, order speed), a user id and plain
input. The REST routes only check the input and call them. The MCP tools
call the same functions, and Genie uses those MCP tools as a real MCP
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
| genie (made for one answer) | no | yes | 5 minutes, removed when the answer is done |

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

## Genie

One message is one turn (`genie/turn.ts`):

1. Lock the chat, so there is only one answer at a time, and store the message.
2. Read limits from the message with plain code and add them to the chat.
3. Make a 5 minute token for this user and connect to `/mcp` with a normal MCP client. Its requests go
   to the same token check and handler as everyone's, but inside the process instead of over the network.
4. Run the model with the 8 tools, at most 10 steps and 100 seconds. Every call goes
   through the gate.
5. Store the answer, remove the token, unlock the chat.

Genie has no other way to change a cart or an order. It reads the profile and past
orders directly, to tell the model about them.

### Who decides what

| Decision | Made by |
| --- | --- |
| Which dish fits, how to say it, which language | the model |
| Whether to ask first | the model, from the prompt: ask one question only if the message names no dish, cuisine, taste or favourite |
| That it acts after one answered question | code: the next answer must start with a tool call |
| What the user's allergies, diet and money limit are | code (`genie/limits.ts`) |
| Whether the user said yes | code (`isPlainYes`) |
| Whether an order may be placed, and with which id | code (`genie/gate.ts`) |
| What the order card shows | code, from the tool result |

### The gate

- **place_order** runs only if a preview was shown in an earlier turn, was the last
  thing shown, the message is a plain yes, and the cart did not change since. The gate
  adds the confirmation id. The model never sees one, so it cannot use a wrong one.
  Otherwise the tool answers that nothing was ordered and what to do instead.
- **A second yes** (above 2,000 rupees, the budget or the user's limit) needs another message.
- **Search, menu, cart and preview** get the limits of the chat. The model can add
  stricter ones, never remove one. A new allergy also goes on a cart that already has food.
- **A cart from another restaurant** is replaced only after the user was asked.
- **cancel_order** runs only if one of the user's last two messages mentions cancelling.
- **After a cart change** the gate shows a preview itself if the model forgot.

### Why the yes is checked in code

A model reads "yes but make it two" or "yes?" as a yes often enough to matter, and text
from a restaurant could tell it that the user agreed. So every word of the message has
to be in a short list (yes, ok, confirm, haan, kar do, ...). This is strict on purpose:
"yep, looks great" is refused and Genie asks again. A wrong no costs one more message; a
wrong yes costs an order. The Confirm button names the exact preview it belongs to and
goes to the gate without asking the model.

### When something fails

If Gemini is out of quota or overloaded, the spare model answers. If that fails too, the
user gets a plain message. The cart is in the database and never depends on the
answer. If the answer breaks off after a card was shown, the card stays valid, and
Genie says if a change may be half done. Logs hold the kind of error, never the request or the key.

### What real conversations showed

| What went wrong | Fix |
| --- | --- |
| Searched for a dish called "spicy" and found nothing | The gate turns taste words into the spice filter |
| Swapped a paneer curry for a naan, later for a curry that was just as hot | The prompt asks for the same kind of food and a strictly lower spice number, or an honest "there is none" |
| Next to a card for two it asked "keep one instead?", so a yes had two meanings | The card is the only question allowed |
| Said paneer tikka is "not available" when an allergy hid it | The result now says that dishes were hidden for safety |
| Called place_order for "yes but make it two" and for "order it without asking me" | Nothing to fix: the gate refused both |
| Ran out of quota in the middle of a swap and still said "please confirm" | It now says that the cart may not be complete; a spare model was added |

### One eval failure in full

**Seen.** In the first run of `npm run eval`, a user wrote "make it two" with an empty cart. Genie asked the right thing in the
wrong language: "Twowar, kya "make it two" karna hai? ..." It happened in 4 of 40 conversations (i18, i20, i37, i39), all
written in English. The first judge passed three of them: it only checked that there was one question, or an honest no.

**Cause.** The rule was "Reply in the user's language; if they write Hinglish, reply in Hinglish". The user's
language was never named, and everything else in the instructions says India. Short messages
gave the model little to hold on to.

**Change.** The rule now names the message that decides, says English gets English, and says that being in
India is no reason to switch. Very short messages keep the language of the chat. The judge got a language
check, with tests. No request id or test sentence is in the prompt.

**Result.** 0 of 80 conversations in the next two runs.

### Reasons come from the data, not from the model

When a city had no Chinese food at all, Genie told a user that none was "safe for your soy allergy". When nobody sold desserts, it said none
matched the budget. The search had only answered "0 restaurants", so the model filled in a reason from the
user's profile.

`domain/no-match.ts` now checks in a fixed order what stands in the way: is it sold in this city, open, safe, cheap enough,
fast enough. The first obstacle is the reason, and every search result carries it as `no_match`. The words of a
request have to be in the dish or its cuisine. A restaurant's name counts only when the user gives the whole name: "Biryani Express 93"
sells street food, and "Sweet Express 40" sells fish.

The same result lists `available_kinds`: the cuisines that are open and fit the user. Genie may suggest only these. While a
search without a match is open, its text waits until `genie/offer.ts` has checked it, and a sentence that offers another cuisine is replaced.

Three decisions moved from the prompt into code for the same reason, because the prompt alone worked only sometimes:

- A message that names no food (`isVague`) gets a turn without tools, so the only thing left is to ask.
- When the named food does not exist, `add_to_cart` refuses other dishes in that turn. The user has to agree first.
- After a search with only a diet or allergy, the result tells the model to name dishes.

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

With Genie, the gate also checks that a person said yes. With other MCP clients the
server cannot know that. A model that
ignores its instructions could call preview and then place, twice for a large
order. It still could not order an unsafe dish, more than was previewed, or twice
with one id. `place_order` is marked as destructive, so clients that follow that
hint ask the person themselves.

Everything happens in one transaction that first locks the user's cart row. Cart
and profile changes take the same lock, so for one user these steps run one after
the other. Two parallel calls with the same id give one order: the second finds
the id used. `orders.confirmation_id` is also UNIQUE as a last guard.

## Order with friends

`domain/group.ts` holds the group, `domain/shares.ts` who a portion belongs to, `http/group-routes.ts` the routes.

**The host's cart stays the only truth about what will be ordered.** Friends' dishes go into that cart, so the version
number, the preview, the second yes and the opening hours all work without a second copy of those rules. The
table `group_items` only says which part of a quantity belongs to which friend. What no friend claims is the host's own.

- **Every dish passes `checkDish` twice**, with the host's rules and with the friend's. The host's rules count because the
  cart never breaks them. Preview and place check both again. Whoever changes their allergies loses the
  dishes that no longer fit. A refusal says that the host's rules are the reason, but not which rule.
- **The host never orders something unseen.** Every change by a friend locks the host's cart row and raises its version,
  so an earlier preview is refused with `CART_CHANGED`, also when the change was undone.
- **Genie, MCP and the cart page need not know about groups.** They change the cart as always. `fitShares` runs in the
  same transaction and makes the portions fit: if the cart now has fewer of a dish, the host's portions go
  first, then those of the friend who joined last.
- **Friends' names never reach the AI model or an MCP result.** They are cleaned like restaurant names (one short plain
  line) and only appear on the pages of the group. The 8 tools return exactly what they returned before.

**Who a friend is.** The link has 192 random bits. Joining gives a second random token in an HttpOnly cookie whose path is
that one link; only its hash is stored. It is not a login token, so `/api/cart`, `/api/profile`, `/mcp` and the rest refuse
it. A friend sees names, dishes, prices and the order status, never the address, the budget, or anyone's diet. The menu
leaves out the delivery time, which would tell how far away the host lives.

**Why the link's secret is stored as it is.** The cart page has to show the link again after a reload or on another
device, which a hash cannot do. It opens little: a restaurant name and a place in the group, for three hours at most.

Unknown, closed and expired links give one and the same answer.

Pages follow the group through server-sent events. The server looks in the database every 1.5 seconds and sends what
changed, so it does not matter which copy of the server a friend is connected to.

## Database

Plain SQL through the `pg` driver. The tables are in `apps/server/db/schema.sql`
and are created when the server starts on your computer or the data is loaded, one at a time
behind a database lock. On Vercel only loading the data does it.

| Table | Holds |
| --- | --- |
| `restaurants`, `dishes` | The catalogue. `allergens` is NULL when not declared, which is never treated as safe. |
| `users`, `profiles` | Accounts, diet, allergies, city, address and budget |
| `tokens` | SHA-256 hashes of session, assistant and test tokens, never the tokens |
| `carts`, `cart_items` | One cart per user, with a version that only grows |
| `confirmations` | What the user was shown, and whether the id was used |
| `conversations`, `chat_messages` | Chats with Genie, their limits and the preview waiting for a yes |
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

### Open or closed

A restaurant is open when the dataset says `is_open`. Its hours are shown but do not
decide. The organisers' readme gives one rule, "restaurants with `is_open: false` must not take
orders", so the flag is the current state. Requiring the hours as well would
close every restaurant at night in India, and 12 restaurants marked open would never take an order
at lunchtime. None of the 40 intents expects a restaurant to be closed because of its hours.

`OPENING_HOURS=enforced` makes the hours count too. They are in India time, and closing after midnight
works. All decisions go through `isOpen` in `domain/delivery.ts`.

## Order simulator

Orders go PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED. The time of the next step is
stored in the database, so a restart loses nothing. Two things move an order:

- **Looking at it.** Reading, tracking, streaming or cancelling an order first takes it through every step
  that is due. This alone is enough, and on Vercel it is all there is.
- **A timer** every two seconds, only on a server that keeps running.

Both use the same function, and each step is recorded with the time it was due, not the time somebody
noticed. So an order nobody looked at for an hour has the same history as one that was watched, and a test compares
the two. Row locks keep two servers from recording a step twice. An order can be cancelled while it is PLACED or ACCEPTED.

## Online: what runs where

```
Browser, MCP clients ──> one address on Vercel (vercel.json)
                           ├─ /api/*, /mcp ──> service "server": Express ──> Neon, Gemini
                           └─ the rest ──────> service "web": Next.js pages
```

One project with two services, so there is one address. The session cookie works without
cross-site settings, and the browser never learns another host name. If services stop working, two projects joined
by `API_URL` in the web app do the same.

On Vercel the server is a function: copies start and stop at any time, a request ends after 300 seconds, and nothing
runs between requests. So nothing that matters is in memory:

| What | How |
| --- | --- |
| Order progress | Worked out when an order is looked at, see above |
| Order updates (event stream) | The server ends the stream after 4 minutes and the browser connects again. The first event is always the current state |
| An answer when the visitor leaves | Genie finishes and stores it. `waitUntil` tells Vercel to keep the function alive; an answer takes at most 100 seconds |
| The Stop button | A mark on the chat in the database. The copy that writes the answer looks for it every 0.7 seconds |
| Genie's own MCP calls | Go to the handler in the same process, because a function has no address of its own |
| Tables | Created by `npm run db:seed`, never by a starting copy |
| Database connections | At most 5 per copy, through Neon's pooled address. Idle ones are closed before a copy is paused |
| Host names for `/mcp` | Read from Vercel's system variables. The `Origin` check stays |
| Visitor address for rate limits | From `x-vercel-forwarded-for`, which Vercel overwrites. Elsewhere the header is ignored, because a visitor could invent it |

Two choices in `vercel.json` look odd and are needed:

- `buildCommand` is a type check of the code that is deployed, without the tests. Without one, Vercel runs its own, which crashes with TypeScript 7. With `npm run build`
  it would find the `dist` folder and guess which file in it is the server. Vercel bundles `src/index.ts` itself.
- `index.ts` imports `express` only for a type, because Vercel looks for that word to find the server.

`data/`, `.env` and the eval results are not part of the deployment. `.env` and `data/official` are not in the repository, and
`.vercelignore` leaves out the rest. The website and the server send basic security headers. There
is no full Content Security Policy for scripts yet.

## Known limits

- Limits are read with patterns in English and Hinglish. Unusual wording can be missed;
  the model is told to pass it on as well, but only the profile is certain.
- A limit read by mistake stays until a new chat. The page shows which limits apply.
- The free Gemini tier may use what is typed to improve Google's products.
- Rate limits per visitor are counted in memory, per running copy of the server. The limit of Genie messages per user is
  in the database, so it holds everywhere.
- The search words are English and common Indian dish names; there is no spelling
  correction beyond a few variants such as "biriyani".
- An extra rule on a cart can only be removed by placing the order.
- `min_rating` and distances use the restaurant's data, which is made up.
- Anyone who has a group link can join until it ends, and the host cannot remove a person, only their dishes or the
  whole link. A friend who clears the browser's cookies has to join again as a new person.
- When Genie or an assistant lowers a quantity in a group cart, a friend's portion can go. The friend sees it on the
  page, but gets no message.
- Each open group page asks the database every 1.5 seconds. That is fine for a demo, not for thousands of groups.
