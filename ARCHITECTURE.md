# Architecture

This is the plan. Only the web page, the health check and the database
connection exist today.

```
Browser ──> Next.js web app ──/api──> Express server ──> MongoDB
                                        │
                                        ├─ commerce API   (planned)
                                        ├─ MCP server /mcp (planned)
                                        └─ Genie           (planned)

Other MCP clients ──────────/mcp──────> the same MCP tools
```

## Planned pieces

1. **Commerce API.** Users, restaurants, dishes, carts and orders. The ordering
   rules live here, in one place.
2. **MCP server at `/mcp`.** Offers the commerce features as MCP tools. The
   tools call the same code as the API and hold no rules of their own.
3. **Genie.** The AI assistant, using the Vercel AI SDK and Gemini. It uses the
   same MCP tools as any outside client, with no private shortcut to the data.

## Why it is split this way

The web page, outside MCP clients and Genie all go through the same rules, so a
check such as "this cart belongs to this user" is written and tested once.
