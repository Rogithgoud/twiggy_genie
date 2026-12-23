# Twiggy Genie

A food ordering project with an AI assistant called Genie. The plan is that a
user can browse restaurants, build a cart and place an order, either on the web
page or by asking Genie.

**Status: step 1, project setup.** Right now there is a server with a health
check and a web page that shows whether the server is reachable. Everything
marked "planned" below does not exist yet.

## Stack

| Part | Technology | Status |
| --- | --- | --- |
| Web | Next.js (App Router), React, TypeScript | set up |
| Server | Express, TypeScript | set up |
| Database | PostgreSQL with the `pg` driver and plain SQL | connection and catalogue tables |
| MCP server | Official MCP TypeScript SDK | planned |
| Genie | Vercel AI SDK with Gemini | planned |

## Folders

```
apps/
  server/          Express server (port 4000)
    src/app.ts       builds the app and its routes
    src/index.ts     starts the server
    src/config.ts    reads and checks environment variables
    src/db.ts        connects to Postgres
    db/schema.sql    the restaurants and dishes tables
  web/             Next.js web app (port 3000)
    app/             pages and styles
    next.config.ts   passes /api requests on to the server
```

## Run it

You need Node.js 22.12 or newer (24 is fine).

1. Install the packages:

   ```
   npm install
   ```

2. Optional: copy `.env.example` to `.env` and fill in the values. The server
   also starts without it.

3. Start the server and the web app together:

   ```
   npm run dev
   ```

Then open <http://localhost:3000>. The health check is at
<http://localhost:4000/api/health>.

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL` | Postgres connection string, for example from Neon (it ends with `sslmode=require`). Without it the database shows as "not configured". |
| `GEMINI_API_KEY` | For Genie (planned). Not used yet. |
| `PORT` | Server port, 4000 if empty. If you change it, also set `API_URL` for the web app in `apps/web/.env.local`, for example `API_URL=http://localhost:5000`. |

Other commands: `npm run build`, `npm run typecheck`, `npm test`.

## Step plan

1. Project setup (this step)
2. Planned: sign-in
3. Planned: restaurant and dish catalogue
4. Planned: cart and orders
5. Planned: MCP server
6. Planned: Genie

See [ARCHITECTURE.md](ARCHITECTURE.md) for how the pieces will fit together.

## AI use

The code in this repository was written with Claude Code (AI), directed and
reviewed by Rogith.
