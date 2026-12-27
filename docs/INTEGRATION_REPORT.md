# FlowPro — Inspection & Integration Report

## Phase 1 findings (source of truth = existing frontend)
- Stack: React 19 + Vite 8 + Tailwind CSS 4 + @xyflow/react 13 + Recharts, TypeScript.
- Routing: in-state `PageRoute` union in `src/App.tsx` (no react-router); 14 main pages + misc.
- State: all in `App.tsx` `useState`, seeded from `src/data/mockData.ts`
  (6 workflows, 33 nodes, 3 agents, 16 integrations, executions, 8 templates, 4 API keys, 4 notifications).
- No API client, no fetch/localStorage persistence, no tests wired in package.json
  (one node:test file `src/utils/flowHelpers.test.ts` existed, unrun).
- Workflow editor used a hard-coded sample canvas for every workflow; Save/Run were modal-only
  (fake success). Agent test chat used a local deterministic reply function. Retry execution
  locally flipped status to success without running anything.
- Env: only AI-Studio-injected `GEMINI_API_KEY` / `APP_URL` placeholders in `.env.example`.

## What was wired (UI/UX untouched — no layout, colour, typography or component changes)
| Frontend control | Backend operation |
|---|---|
| App bootstrap (all pages) | `GET /api/v1/{workflows,agents,integrations,executions,templates,api-keys,notifications}` (mock fallback offline) |
| Create/rename/duplicate/delete/toggle workflow | corresponding REST calls |
| Editor Save / Run | `PATCH /workflows/:id {definition}` (+version snapshot), then `POST /workflows/:id/execute` via existing run modal |
| Editor canvas load | `GET /workflows/:id` definition (nodes carry `nodeType`) |
| Node Library | `GET /api/v1/nodes` registry (bundled fallback) |
| Agent create/update/delete, test chat | `POST/PATCH/DELETE /agents`, `POST /agents/:id/test` (live provider or labelled demo) |
| Integration connect/disconnect | `POST /integrations/:id/connect|disconnect` (credential encrypted; demo labelled) |
| Execution retry/cancel | `POST /executions/:id/retry|cancel` + SSE refresh |
| Template use / favourite | `POST /templates/:id/import`, `/:id/favorite` |
| API keys create/delete | `POST/DELETE /api-keys` (hash-at-rest, secret returned once) |
| Notifications mark-read, plan preview | backend calls, demo-labelled |
| Realtime | `GET /api/v1/events` SSE → executions refresh |

## Backend (new, `backend/`)
Fastify + TypeScript + Zod. Store adapter: PostgreSQL (Supabase) when `DATABASE_URL` set,
else local file store. DB-backed queue + worker, cron scheduler, workflow engine
(validate → topo-execute → branch/loop/wait/merge, retries, cancel, timeout), node registry
for all 33 frontend node types, AI provider adapters (OpenAI/Gemini/Anthropic), integration
framework (16 catalog entries with honest status), webhooks (HMAC, dedupe, async execution),
encrypted credentials, audit logs, OpenAPI at `/api/openapi.json`.

## Honest limitations
- No Supabase project existed in the connected account, so Postgres migrations are shipped and
  tested for syntax/shape but were **not applied to a live cloud DB**; local file store is the
  running default. Set `DATABASE_URL` + `npm run migrate` to go live on Supabase free tier.
- No real third-party credentials were available: Gmail/Sheets/Slack/etc. live sends are
  implemented (Telegram/Slack/Discord/HTTP paths) but unverified live; Demo Mode labels simulations.
- Code Node never uses eval: supports `{{ $json.x }}` templates + field mappings only.
- Auth/billing disabled by design (501/demo), per spec. Redis/BullMQ and R2 are adapter-ready
  extension points (queue/storage interfaces), not yet deployed.
- Analytics/Admin pages still show some bundled illustrative numbers; their APIs
  (`/analytics`, `/admin`) return real counts from the store.
