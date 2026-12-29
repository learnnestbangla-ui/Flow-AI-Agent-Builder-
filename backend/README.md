# FlowPro Backend

Node.js + TypeScript + Fastify REST API powering the existing FlowPro frontend
(no frontend redesign — Claymorphism preserved; see `docs/INTEGRATION_REPORT.md`).

## Run locally
```bash
# from repo root, backend deps + frontend deps once:
cd backend && npm install && cd ..
cp backend/.env.example backend/.env   # optional; defaults run in Demo Mode with local file store
npm run dev:backend      # API on :8787
npm run dev              # frontend on :3000 (Vite proxies /api, /hooks, /health -> :8787)
```

Health: `GET /health` · Docs: `GET /api/docs`, OpenAPI: `GET /api/openapi.json`

## Modules

| File | Responsibility |
| --- | --- |
| `src/app.ts` | Fastify routes (133 total), Zod validation, rate limiting, SSE, OpenAPI, engine-context injection |
| `src/engine.ts` | workflow validation + execution (branching, loops, wait, retries, cancel, MCP/connector/custom-API/vector nodes) |
| `src/nodes.ts` + `src/nodeLibrary.json` | node registry (37 nodes) |
| `src/ai.ts` | OpenAI / Gemini / Anthropic text adapters (live with keys, labelled demo otherwise) |
| `src/agentOrchestrator.ts` | **agent ↔ MCP tool-calling loop**: provider-specific tool formats, name/arg/permission validation, approval gate, result feedback, max-call cap, execution history |
| `src/mcp.ts` | **MCP client** (official SDK 1.32.3): Streamable HTTP + stdio, 5 auth types, encrypted credentials, tool/resource/prompt discovery, schema validation |
| `src/oauth.ts` | **OAuth 2.0**: Google, GitHub, Slack, Discord, Notion, Shopify, Microsoft — PKCE, state, refresh, revoke, encrypted tokens |
| `src/connectors.ts` | **connector registry** for 20 providers with real HTTP/DB calls and honest statuses |
| `src/customapi.ts` | **custom API builder**: GET/POST/PUT/PATCH/DELETE, headers/query/JSON/raw, apikey/bearer/basic, timeout, retries, response mapping |
| `src/vector.ts` | **vector knowledge**: extraction, chunking, embeddings, cosine search, backend detection |
| `src/triggers.ts` | **triggers**: 7 supported events, polling, cursors, dedupe |
| `src/approvals.ts` | **human approvals**: crypto-random one-time tokens, TTL, replay prevention |
| `src/queue.ts` | job queue + worker: atomic claim, leases, stale reaper, dead-letter queue, **IANA-timezone cron** |
| `src/store.ts` | FileStore / PgStore behind one interface (28 collections) |
| `src/security.ts` | AES-256-GCM credential encryption, API-key hashing, SSRF guard, safe `{{$json.x}}` templating + condition subset (**no eval anywhere**) |

## Database (PostgreSQL / Supabase)
Set `DATABASE_URL` (Supabase → Project Settings → Database → connection string,
pooler :6543 recommended) and run migrations, then restart — the server
auto-selects PostgreSQL:
```bash
cd backend && npm run migrate   # applies 001_flowpro_init.sql + 002_gap_closure.sql
npm run seed                    # reset Demo Workspace seed
```
`002` is additive and idempotent (every statement `IF NOT EXISTS` / guarded), so it
is safe to re-run and never rewrites an applied migration.

**pgvector is optional.** `vector_chunks.embedding` is JSONB; the extra
`embedding_vec vector(1536)` column is created only when the `vector` extension
already exists. Ask the app which backend it actually got:
```bash
curl localhost:8787/api/v1/knowledge/backend
# {"backend":"filestore","detail":"No DATABASE_URL — using FileStore JSON fallback (not pgvector)."}
```
JSONB/file storage is never reported as pgvector.

Without `DATABASE_URL` the server uses a local file store
(`backend/data/store.json`, git-ignored) with identical API behaviour.

> **Status honesty:** migrations 001+002 have **not** been applied to a real
> PostgreSQL/Supabase instance in this development environment — there is no
> `DATABASE_URL` here. They are written, reviewed and re-runnable, not deployed.

## Environment variables

Required: `CREDENTIAL_ENCRYPTION_KEY` (32-byte key, 64 hex chars; all stored credentials are AES-256-GCM sealed with it).

Optional — absence is reported as `configuration-required`, never faked:
- OAuth: `GOOGLE_CLIENT_ID/SECRET`, `GITHUB_*`, `SLACK_*`, `DISCORD_*`, `NOTION_*`, `SHOPIFY_*`, `MICROSOFT_*`, `OAUTH_REDIRECT_BASE_URL`
- AI + embeddings: `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`
- Connectors: `TELEGRAM_BOT_TOKEN`, `SLACK_BOT_TOKEN`, `GITHUB_TOKEN`, `GITLAB_TOKEN`, `NOTION_API_KEY`, `AIRTABLE_API_KEY`, `TRELLO_*`, `SHOPIFY_*`, `WOOCOMMERCE_*`, `POSTGRES_*`, `MYSQL_*` (needs `npm i mysql2`), `SUPABASE_URL`/`SUPABASE_SERVICE_KEY`
- Runtime: `PORT` (8787), `DEMO_MODE` (true), `WORKER_CONCURRENCY`, `MAX_EXECUTION_MS`, `ALLOW_PRIVATE_HTTP` (dev-only SSRF exception), `MCP_ALLOW_STDIO` (explicit opt-in for local stdio MCP servers)

## Tests
```bash
npm test                 # 51 tests, 51 pass — engine, security, API e2e, gap-closure suite
npx tsc --noEmit         # clean
```
`tests/gapclosure.test.ts` adds 36 tests over MCP auth/discovery/schema/approval
replay, OAuth PKCE+state+callback, connector statuses, custom-API SSRF, vector
pipeline, trigger lifecycle, timezone-aware cron, and permission enforcement.
Frontend: `npm run test:frontend` from the repo root (8 tests) plus `npx tsc --noEmit`
and `npm run build`.

## API highlights (60 new routes)

```
MCP      /api/v1/mcp/servers[/:id] · /connect /disconnect /reconnect /test
         /api/v1/mcp/servers/:id/{tools,resources,prompts}
         /api/v1/mcp/servers/:id/tools/:toolName/call · /api/v1/mcp/tools/:toolId
         /api/v1/mcp/tool-executions
OAuth    /api/v1/oauth/providers · /authorize · /callback · /connections[/:id]
         /connections/:id/{refresh,revoke,test}
Connectors /api/v1/connectors[/:id] · /:id/actions/:actionId/call · /:id/test
Custom API /api/v1/custom-apis[/:id] · /:id/{test,call}
Knowledge /api/v1/knowledge/{backend,documents,search} · /documents/:id/{reindex}
Triggers  /api/v1/triggers[/:id] · /events · /:id/{activate,deactivate,poll}
Approvals /api/v1/approvals · /:id/{approve,reject,consume}
Agents    /api/v1/agents/:id/{tool-permissions,approved-tools,orchestrate}
```

Auth endpoints `/api/v1/auth/*` intentionally return **501 AUTH_DISABLED** — this
phase keeps a single Demo Workspace with registration/login switched off.

## Demo Mode honesty rules

- Integrations report `configuration-required` until a real env var / stored credential exists.
- Unimplemented provider actions return **`unavailable`** (501) — never a simulated success.
- MCP tool calls are refused before execution when the tool is undiscovered (404),
  disabled (403), or its arguments fail schema validation (400).
- AI agents only see tools granted in `agent_tool_permissions`; unapproved names are
  rejected and logged. Without a provider key the response is `mode: "demo"` and
  **zero** tool calls are performed.
- Sensitive tools with `requiresApproval` are not executed unless an approval has been
  explicitly granted (`pending` cannot be consumed) and redeemed with its one-time token.
- Credentials are encrypted at rest, stripped from every response, and shown only as
  masked previews (`supe••••••••cdef`).
