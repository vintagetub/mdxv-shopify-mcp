# CLAUDE.md — MDXV Shopify MCP Server

This file orients Claude Code when working in this repo. Read it first.

## What this is

A **remote MCP (Model Context Protocol) server** that exposes the **MDXV
Shopify Admin API** (GraphQL) to Claude. It is a Next.js App Router app
deployed as a single Vercel serverless function. Once deployed and connected,
Claude can search and manage products, orders, inventory, customers,
collections, metafields, discounts, pages, redirects, files, and more — 80+
tools across 17 domains.

This is the MDXV instance of the ABG architecture (same pattern as the ASB
deployment).

## Your job (the setup task)

Help Craig stand this up end to end. There are five steps; do them in order
and **stop to ask Craig** for anything only he can provide (Shopify credentials,
Vercel account details).

1. **Create the Shopify custom app** and get `Client ID` + `Client Secret`.
   You cannot do this — it requires Shopify Admin access to the MDXV store.
   Hand Craig the exact click-path (see SETUP-GUIDE.md §1) and wait for the two values.
2. **Install deps & local smoke test** — `npm install`, then `npm run build`
   to confirm the project compiles before deploying.
3. **Deploy to Vercel** — `vercel` (preview) or `vercel --prod`.
4. **Set the four environment variables** in Vercel and redeploy.
5. **Connect to Claude** and verify a real call (e.g. `get_shop_info`).

Track these as TODOs and verify each before moving on. Do not claim "done"
until `get_shop_info` returns live data from the MDXV store.

## Store details

- **Company:** MAIDSTONE | DXV
- **Store domain (use this):** `maidstonedxv.myshopify.com` — the internal
  `.myshopify.com` domain. This is the value for `SHOPIFY_STORE_DOMAIN`.
- **Public domain:** `maidstonedxv.com` (do NOT use for `SHOPIFY_STORE_DOMAIN`)
- **Vercel project name:** `mdxv-shopify-mcp` (suggested)
- **MCP server name:** `mdxv-shopify-mcp`
- **Connector name in Claude:** `mdxv` (suggested)

## Architecture (so you edit the right files)

```
app/api/mcp/[transport]/route.ts   ← entry point. createMcpHandler + registers every tool group.
lib/shopify/client.ts              ← auth (OAuth client-credentials) + shopifyGraphQL() fetch wrapper.
lib/shopify/utils.ts               ← formatting helpers: toGid/fromGid, formatMoney, text(), error(), tables.
lib/shopify/tools/<domain>.ts      ← one file per domain. Each exports registerXxxTools(server).
```

- **Endpoint path:** `/api/mcp/mcp` (streamable-HTTP). `vercel.json` also
  rewrites `/mcp` → `/api/mcp/mcp`, so both URLs work in the connector.
- **Auth model:** `SHOPIFY_CLIENT_ID` + `SHOPIFY_CLIENT_SECRET` are exchanged
  for a short-lived token (~24h), cached in memory and auto-refreshed.
  There is **no** static `shpat_` token to manage.
- **API version** is pinned by `SHOPIFY_API_VERSION` (default `2026-04`).

## Environment variables (all four required)

| Variable | Example | Notes |
|---|---|---|
| `SHOPIFY_STORE_DOMAIN` | `maidstonedxv.myshopify.com` | The `.myshopify.com` domain, not `maidstonedxv.com`. |
| `SHOPIFY_CLIENT_ID` | (from app credentials) | OAuth Client ID. |
| `SHOPIFY_CLIENT_SECRET` | (from app credentials) | OAuth Client Secret. Treat as a password. |
| `SHOPIFY_API_VERSION` | `2026-04` | Pin to a stable Admin API version. |

Locally, copy `.env.example` → `.env.local` and fill these in. **Never commit
`.env` / `.env.local`** — `.gitignore` already excludes them.

## How to add or change a tool

Each tool is registered with `server.tool(name, description, zodSchema, handler)`.
The handler calls `shopifyGraphQL(query, variables)` and returns `text(...)` on
success or `error(...)` on failure (both from `utils.ts`). To add a domain:

1. Create `lib/shopify/tools/<domain>.ts` exporting `register<Domain>Tools(server)`.
2. Import and call it inside `createMcpHandler` in `route.ts`.
3. `npm run build` to typecheck, then redeploy.

Conventions:
- Tool descriptions state they **modify data** so Claude confirms intent.
- `create_product` and similar default new objects to **DRAFT**.
- `run_graphql` is read-only (mutations blocked); arbitrary mutations go through
  the `run_mutation` tool.
- Surface Shopify `userErrors` to the caller via `formatUserErrors`.

## Commands

```bash
npm install        # install dependencies
npm run dev        # local dev server at http://localhost:3000
npm run build      # production build / full typecheck — run before every deploy
vercel             # deploy a preview
vercel --prod      # deploy to production
```

## Verifying it works

- Local: `npm run dev`, then POST to `http://localhost:3000/api/mcp/mcp`
  (or use `npx @modelcontextprotocol/inspector`).
- Deployed: `curl -s -X POST https://<project>.vercel.app/api/mcp/mcp -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | head`
  — should return JSON, NOT an HTML login page.
- End-to-end: run `get_shop_info` from Claude. Live MDXV store data = success.

## Gotchas

- **Deployment Protection** is the #1 failure mode — the MCP client gets an
  HTML login page, not JSON. Disable Vercel Authentication for this project
  (or use a Protection-Bypass token) before wiring the connector.
- **Missing scope** → `403 / Access denied`. Add the scope in the Shopify app
  config, **reinstall the app**, then retry.
- **Token exchange failed** → wrong `CLIENT_ID`/`CLIENT_SECRET`, or the app
  was uninstalled. Re-copy from the app's API credentials tab.
- **Rate limit (429)** → back off; error includes retry timing.
- After changing any env var in Vercel, **redeploy** — changes don't apply to
  existing deployments.
