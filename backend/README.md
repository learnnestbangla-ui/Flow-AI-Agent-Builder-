# FlowPro Backend

Node.js + TypeScript + Fastify REST API powering the existing FlowPro frontend
(no frontend changes to UI/UX — see `docs/INTEGRATION_REPORT.md`).

## Run locally
```bash
# from repo root, backend deps + frontend deps once:
cd backend && npm install && cd ..
cp backend/.env.example backend/.env   # optional; defaults run in Demo Mode with local file store
npm run dev:backend      # API on :8787
npm run dev              # frontend on :3000 (Vite proxies /api, /hooks, /health -> :8787)
```
Or both: `npm run dev:full` is **not** used in hosted previews; start each with the process tool.

Health: `GET /health` · Docs: `GET /api/docs`, OpenAPI: `GET /api/openapi.json`

## Database (PostgreSQL / Supabase)
Set `DATABASE_URL` (Supabase → Project Settings → Database → connection string, pooler :6543 recommended)
and run migrations, then restart — the server auto-selects PostgreSQL:
```bash
cd backend && npm run migrate   # applies migrations/001_flowpro_init.sql
npm run seed                    # reset Demo Workspace seed
```
Without `DATABASE_URL` the server uses a local file store (`backend/data/store.json`, git-ignored)
with identical API behaviour in development. Production requires PostgreSQL and fails startup
rather than silently falling back to local storage. Set `REQUIRE_POSTGRES=true` to apply the same
fail-closed behavior outside production.

**No Supabase project existed in the connected account when this was built** (`list_projects` = []),
so no cloud migration was applied and no project was created without your go-ahead. Create a free
project, paste its connection string into `backend/.env`, run `npm run migrate`, done.

## Tests
```bash
npm run test:backend     # 15 tests: engine, security, API end-to-end (mocked providers)
cd backend && npx tsc --noEmit
```

## Architecture
- `src/app.ts` — Fastify routes, validation (Zod), rate limiting, SSE, OpenAPI
- `src/engine.ts` — workflow validation + execution (branching, loops, wait, retries, cancel)
- `src/nodes.ts` + `nodeLibrary.json` — node registry (generated from the frontend NODE_LIBRARY)
- `src/ai.ts` — OpenAI / Gemini / Anthropic adapters (live with keys, labelled demo otherwise)
- `src/queue.ts` — DB-backed job queue + worker + cron scheduler (BullMQ-ready adapter interface)
- `src/store.ts` — FileStore / PgStore behind one interface
- `src/security.ts` — AES-256-GCM credential encryption, API-key hashing, SSRF guard, safe
  `{{ $json.x }}` templating and condition subset (**no eval anywhere**)
- `migrations/001_flowpro_init.sql` — all spec modules (workspaces … analytics)

## Production settings
Set a 64-character hexadecimal `CREDENTIAL_ENCRYPTION_KEY`, `DATABASE_URL`, and a comma-separated
`CORS_ORIGINS` allowlist containing HTTPS origins. Administrative endpoints are disabled in
production until `ADMIN_API_TOKEN` is configured, then require it as a bearer token. Private
outbound HTTP targets cannot be enabled in production. Custom HTTP calls resolve and pin DNS
addresses, validate redirect destinations, and cap response size.

## Demo Mode honesty rules
Integrations report `configuration-required` until a real credential env var / stored credential
exists. In Demo Mode (`DEMO_MODE=true`, default) connect/test/execute actions succeed but every
response is labelled `mode: "demo"` and simulated sends/previews say so. AI nodes/agents use live
providers only when their API key is set; otherwise replies are labelled demo.
