# Twiggy Genie

A food ordering project with an AI assistant called Genie. The plan is that a
user can browse restaurants, build a cart and place an order, either on the web
page or by asking Genie.

**Status: the shop works, Genie does not exist yet.** You can sign up, search for
food that fits your diet and allergies, fill a cart, confirm an order and follow
it, on the web pages or through the API. Everything marked "planned" below does
not exist yet.

## Stack

| Part | Technology | Status |
| --- | --- | --- |
| Web | Next.js (App Router), React, TypeScript | shop pages |
| Server | Express, TypeScript | commerce API |
| Database | PostgreSQL with the `pg` driver and plain SQL | all shop tables |
| MCP server | Official MCP TypeScript SDK | planned |
| Genie | Vercel AI SDK with Gemini | planned |

## Folders

```
apps/
  server/          Express server (port 4000)
    src/domain/      all the rules: safety, search, cart, checkout, orders
    src/http/        routes, sessions, rate limits and error answers
    src/dataset/     reads, checks and loads the restaurant data
    src/testing/     test shop and the live check
    db/schema.sql    the database tables
  web/             Next.js web app (port 3000)
    app/             pages and styles
    next.config.ts   passes /api requests on to the server
data/
  standin/         sample restaurants, dishes and test intents
```

## Run it

You need Node.js 22.12 or newer (24 is fine).

1. Install the packages:

   ```
   npm install
   ```

2. Copy `.env.example` to `.env` and set `DATABASE_URL`. Without it only the
   health check works.

3. Create the tables and load the restaurants (needed once):

   ```
   npm run db:seed
   ```

4. Start the server and the web app together:

   ```
   npm run dev
   ```

Then open <http://localhost:3000>. The health check is at
<http://localhost:4000/api/health>.

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL` | Postgres connection string, for example from Neon (it ends with `sslmode=require`). Without it the database shows as "not configured". |
| `ORDER_SPEED` | Speed of the demo orders. 1 (the default) takes about two and a half minutes, 10 is ten times faster. |
| `EVAL_TOKENS` | `off` switches the test tokens off. On by default. |
| `NODE_ENV` | `production` marks the session cookie as Secure, so the site must use HTTPS. |
| `GEMINI_API_KEY` | For Genie (planned). Not used yet. |
| `PORT` | Server port, 4000 if empty. If you change it, also set `API_URL` for the web app in `apps/web/.env.local`, for example `API_URL=http://localhost:5000`. |

`npm run check:live` runs whole orders with parallel requests against the
database in `.env` and removes the test users it made. Run it in the daytime in
India, when restaurants are open.

Other commands: `npm run build`, `npm run typecheck`, `npm test`, and
`npm run data:build` to make the sample data again.

## API

Every address starts with `/api`. Send and receive JSON. Everything except
`health`, `auth` and `eval` needs a session cookie or an `Authorization: Bearer <token>` header.

| Request | What it does |
| --- | --- |
| `GET /health` | Server and database state |
| `POST /auth/signup` | `{email, password, profile: {diet, allergens, city, address?, budget?, lat?, lng?}}` |
| `POST /auth/login`, `POST /auth/logout` | `{email, password}` for login |
| `POST /eval/token` | Makes a new test user, see below |
| `GET /profile`, `PATCH /profile` | Read it, or change only the fields you send |
| `GET /restaurants` | Search: `text`, `cuisine`, `food_type`, `max_price`, `min_rating` (of the restaurant), `min_spice` and `max_spice` (0 to 3), `max_eta`, `include_closed`, `sort` (`rating`, `price`, `eta`), `extra_diet`, `extra_allergens` |
| `GET /restaurants/:id/menu` | The dishes that are safe for the user |
| `GET /cart`, `DELETE /cart` | Read or empty the cart |
| `POST /cart/items` | `{dish_id, quantity, replace_cart?}` adds to the cart |
| `PUT /cart/items/:dishId` | `{quantity}` sets the number, 0 removes the dish |
| `POST /cart/rules` | `{extra_diet?, extra_allergens?}` makes this order stricter |
| `POST /orders/preview` | `{max_total?}` returns a `confirmation_id` |
| `POST /orders` | `{confirmation_id}` places the order or asks for a second yes |
| `GET /orders`, `GET /orders/:id` | List and follow orders |
| `POST /orders/:id/cancel` | Works until the kitchen starts |

Diets are `jain`, `veg`, `eggetarian` and `nonveg`. The total is the sum of the
dish prices: there are no delivery fees or taxes.

Errors always look like this. Programs should check `code`, people read `message`:

```json
{ "error": { "code": "CART_CHANGED", "message": "Your cart changed. ..." } }
```

### Test tokens

`POST /api/eval/token` takes exactly these four fields, makes a new user with an
empty cart and a made-up address, and returns a token that works for 24 hours.
In PowerShell:

```powershell
Invoke-RestMethod http://localhost:4000/api/eval/token -Method Post -ContentType application/json -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Use `null` for no budget. Anyone who can reach the server can make a test user,
so set `EVAL_TOKENS=off` on a public server when nobody needs them.

## Data

The restaurants and dishes are **stand-in data made for this project, not the
organisers' dataset**. See [data/standin/README.md](data/standin/README.md) for
what is real, what is generated and how to swap in the real files.

## Step plan

1. Project setup: done
2. Database tables and sample data: done
3. Accounts, search, cart, orders and web pages: done
4. Planned: MCP server
5. Planned: Genie

See [ARCHITECTURE.md](ARCHITECTURE.md) for how the pieces will fit together.

## AI use

The code and the sample data in this repository were written with Claude Code (AI), directed and
reviewed by Rogith.
