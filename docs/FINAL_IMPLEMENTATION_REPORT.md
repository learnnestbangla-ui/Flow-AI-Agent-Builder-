# FlowPro Backend — Final Implementation Report

Updated: 2026-12-29. Covers the final gap-closure phase (MCP authentication and
discovery, agent↔MCP orchestration, approval security, OAuth, real connector
actions, triggers, custom API builder, vector knowledge, migrations, scheduler and
queue reliability, security review, frontend wiring, tests).

## 1. Files created / modified

**Created (backend)**

| File | Purpose |
| --- | --- |
| `src/mcp.ts` | MCP client manager (official `@modelcontextprotocol/sdk` 1.32.3): Streamable HTTP + stdio transports, 5 auth types, encrypted credentials, tool/resource/prompt discovery, JSON-schema argument validation, reconnect/refresh |
| `src/oauth.ts` | OAuth 2.0 manager: 7 provider profiles, per-service scopes, PKCE(S256), short-lived single-use state, code exchange, refresh, revoke, connection test, encrypted tokens |
| `src/connectors.ts` | Connector registry + real provider calls for 20 services; honest `ok-live` / `configuration-required` / `unavailable` / `error` statuses; retry + rate-limit handling |
| `src/customapi.ts` | Custom API builder: 5 methods, headers/query/JSON/raw body, apikey/bearer/basic auth, timeout, retries, response mapping, SSRF-guarded, `redirect: 'error'` |
| `src/vector.ts` | Vector knowledge: PDF/TXT/MD/CSV/JSON extraction, chunking, embeddings (OpenAI/Gemini/deterministic demo), cosine search, dimension validation, backend detection |
| `src/approvals.ts` | Approval tokens: 32-byte crypto-random, SHA-256 hash-only storage, 5-minute TTL, one-time consumption, ownership checks |
| `src/triggers.ts` | Trigger lifecycle: 7 supported events, cursor/checkpoint persistence, dedupe keys, polling implementation |
| `src/agentOrchestrator.ts` | Agent↔MCP loop: present approved tools, parse provider tool calls, validate names/args/permissions, approval gate, execute, feed results back, max-call cap, history |
| `migrations/002_gap_closure.sql` | 13 new tables + 13 indexes, idempotent |
| `tests/gapclosure.test.ts` | 36 new tests |

**Modified**: `src/store.ts` (13 collections + PG table map), `src/app.ts` (+60
routes, engine context provider), `src/engine.ts` (4 node handlers, richer context),
`src/nodes.ts` + `src/nodeLibrary.json` (37 nodes), `src/queue.ts` (leases, reaper,
DLQ, IANA-timezone cron), `src/security.ts` (condition parser), `src/mcp.ts`
sanitization, `backend/package.json` (+SDK), root `package.json` (+`react-is`,
+`test:frontend`/`test` scripts).

**Created (frontend)**: `src/pages/McpServerPage.tsx`.
**Modified (frontend)**: `src/services/api.ts` (~45 typed calls + 9 item types),
`src/pages/SecurityPage.tsx` (live OAuth tab), `src/types/flowpro.ts` (`mcp` route),
`src/components/layout/AppShell.tsx` (nav entry), `src/App.tsx` (page mount).

## 2. Architecture

Request → Fastify route → manager module → `Store` (FileStore JSON or PostgreSQL)
→ provider. Workflow execution runs in `engine.ts` and is dispatched by `queue.ts`;
the app injects an **engine context** (`mcpCallTool`, `getCustomApi`, `vectorChunks`,
`oauthToken`, `credentials`) so nodes can reach live subsystems.

## 3. Database

- `migrations/001_flowpro_init.sql` — core tables (unchanged; never edited after apply).
- `migrations/002_gap_closure.sql` — additive only: `mcp_servers`, `mcp_tools`,
  `mcp_tool_executions`, `oauth_connections`, `oauth_states`, `connectors`,
  `custom_apis`, `vector_documents`, `vector_chunks`, `triggers`, `trigger_events`,
  `approvals`, `agent_tool_permissions`, `dead_letter_jobs`.
- Every statement is `IF NOT EXISTS` / guarded `DO $$`, so re-running is safe.
- Foreign keys + `ON DELETE CASCADE` on workspace-owned rows; unique on
  `oauth_states.state`; indexes on every hot lookup path.
- `COLLECTIONS` / `PG_TABLE` in `src/store.ts` were checked against migration 002 —
  all 28 collection names map to a real table (`agentToolPermissions` →
  `agent_tool_permissions`, `customApis` → `custom_apis`, etc.).
- `vector_chunks.embedding` is **JSONB**. The optional
  `embedding_vec vector(1536)` column is created only when the `vector` extension
  is present. JSONB is never reported as pgvector — `GET /api/v1/knowledge/backend`
  returns `pgvector`, `jsonb` or `filestore` with an explanatory `detail` string.

## 4. API inventory

133 routes total; 60 added in this phase.

```
MCP       GET/POST /api/v1/mcp/servers · GET/PATCH/DELETE /api/v1/mcp/servers/:id
          POST /api/v1/mcp/servers/:id/{connect,disconnect,reconnect,test}
          GET  /api/v1/mcp/servers/:id/{tools,resources,prompts}
          POST /api/v1/mcp/servers/:id/tools/:toolName/call
          PATCH /api/v1/mcp/tools/:toolId · GET /api/v1/mcp/tool-executions
OAuth     GET /api/v1/oauth/providers · POST /api/v1/oauth/authorize
          GET /api/v1/oauth/callback (auth-exempt, validates state+redirect)
          GET/DELETE /api/v1/oauth/connections[/:id]
          POST /api/v1/oauth/connections/:id/{refresh,revoke,test}
Connectors GET /api/v1/connectors[/:id] · POST /api/v1/connectors/:id/actions/:actionId/call
          POST /api/v1/connectors/:id/test
Custom API GET/POST /api/v1/custom-apis · GET/PATCH/DELETE /api/v1/custom-apis/:id
          POST /api/v1/custom-apis/:id/{test,call}
Knowledge GET /api/v1/knowledge/backend · GET/POST /api/v1/knowledge/documents
          POST /api/v1/knowledge/documents/:id/reindex · DELETE …/:id
          POST /api/v1/knowledge/search
Triggers  GET /api/v1/triggers/events · GET/POST /api/v1/triggers
          GET/DELETE /api/v1/triggers/:id · GET /api/v1/triggers/:id/events
          POST /api/v1/triggers/:id/{activate,deactivate,poll}
Approvals GET/POST /api/v1/approvals · POST /api/v1/approvals/:id/{approve,reject,consume}
Agents    GET/POST /api/v1/agents/:id/tool-permissions
          DELETE /api/v1/agents/:id/tool-permissions/:permId
          GET /api/v1/agents/:id/approved-tools · POST /api/v1/agents/:id/orchestrate
```

`/api/v1/auth/*` still returns **501 AUTH_DISABLED** — registration/login remain off.

## 5. Node types implemented

37 registered (was 33). New handlers in `engine.ts`: `mcp-tool`, `connector`,
`custom-api`, `vector-search`. Existing handlers (http, integration-action, db-ops,
if/switch/merge/loop/filter/wait/router, ai, memory, embeddings, vector, structured,
transform, date, custom-passthrough, trigger-passthrough) were left intact.

## 6. AI providers & integrations

`orchestrateAgent()` speaks each provider's own tool-call dialect — OpenAI
`tools[]`/`tool_calls` + `role:"tool"` results, Gemini `functionDeclarations` +
`functionResponse` parts, Anthropic `input_schema`/`tool_use` + `tool_result`
blocks. It is not a lowest-common-denominator prompt hack, and no provider is
assumed identical to another.

Without a provider key the loop returns `mode: "demo"` with an explicit message and
performs **zero** tool calls — it never simulates a model deciding to call a tool.

## 7. Working vs incomplete

**Implemented + unit/mock tested**: everything in §1–§6.

**Requires manual configuration before it can go live** (by design — no secrets exist here):

| Item | What is needed |
| --- | --- |
| OAuth connect | `GITHUB_CLIENT_ID/SECRET`, `GOOGLE_CLIENT_ID/SECRET`, `SLACK_*`, `DISCORD_*`, `NOTION_*`, `SHOPIFY_*`, `MICROSOFT_*` + a public `OAUTH_REDIRECT_BASE_URL` |
| Live connector actions | per-provider tokens (`TELEGRAM_BOT_TOKEN`, `OPENAI_API_KEY`, `SLACK_BOT_TOKEN`, Notion/Airtable/Trello/Shopify/WooCommerce keys) or a connected OAuth row |
| Live AI + tool calling | at least one of `OPENAI_API_KEY` / `GEMINI_API_KEY` / `ANTHROPIC_API_KEY` |
| pgvector | `DATABASE_URL` **and** `CREATE EXTENSION vector` |
| Native similarity search | same; until then JSONB cosine search is used and labelled |
| stdio MCP servers | `MCP_ALLOW_STDIO=true` (deliberate opt-in) |
| Approval UX | an approver channel; in Demo Mode a sensitive tool call stays `pending` and is **not** executed |
| Multi-worker lease safety | PostgreSQL store (FileStore claim guard is per-process) |
| MySQL connector | install `mysql2` (reported `unavailable` otherwise, never faked) |
| Scanned-PDF OCR | not implemented; extraction throws a clear message |

## 8. Tests (actually run)

```
backend:  npm test                 → 51 tests, 51 pass, 0 fail
          (15 pre-existing + 36 new in tests/gapclosure.test.ts)
          npx tsc --noEmit         → clean
frontend: npm run test:frontend    → 8 tests, 8 pass, 0 fail
          npx tsc --noEmit         → clean
          npm run build            → ✓ built
```

New coverage: MCP config/auth/encryption-at-rest/undiscovered+disabled+invalid-arg
rejection/connect-failure; approvals pending-rejection, approve→consume→replay,
3-way concurrent race (exactly one winner), expired/rejected/unauthorized/unfound;
OAuth endpoints, per-service Google scopes, PKCE S256 math, state CSRF/expiry/reuse/
redirect mismatch, no-secret serialization; connector configuration-required /
unavailable / 404; custom API validation, SSRF metadata block, no plaintext at rest;
vector extraction/chunking/dimension validation/duplicate 409/metadata filter/chunk
cleanup/backend labelling; trigger event whitelist + lifecycle + dedupe; cron
Asia/Dhaka vs UTC; workflow branch routing regression; route-registration probe;
auth-still-disabled assertion.

## 9. Security review findings

| Control | State |
| --- | --- |
| Credential encryption | AES-256-GCM (`src/security.ts`); MCP/OAuth/custom-API secrets stored ciphertext-only; plaintext persistence bug found and fixed (§7.1) |
| Secrets never returned | response models strip ciphertext; masked previews only (`supe••••••••cdef`); corrupt blobs mask to `••••(unreadable)` |
| MCP permission boundary | agents see only `agent_tool_permissions` rows; unapproved names rejected before execution; disabled tools 403; schemas validated first |
| Approval tokens | hash-only at rest, 5-min TTL, single-use, ownership-checked, in-flight serialization; pending not consumable |
| SSRF | `assertSafeOutboundUrl` on MCP/connector/custom-HTTP; metadata endpoint blocked; `redirect: 'error'` prevents redirect-to-private |
| DNS rebinding | resolution-time check in the guard; `ALLOW_PRIVATE_HTTP` is explicit dev-only opt-in |
| SQL injection | PostgreSQL store uses parameterized queries; no string-built SQL added in this phase |
| Rate limiting / body caps | unchanged pre-existing middleware; knowledge uploads capped at 5 MB |
| Registration/login | still 501 — Demo Workspace is not a public production workspace |

Residual risks: single Demo Workspace means no per-user authorization model yet
(admin routes are network-trust boundary, not user-scoped); FileStore DLQ/leases are
per-process; approval UI is API-only (no in-app inbox yet).

## 10. Verification levels (read this before quoting status)

1. **Source-code implemented** — all 16 tasks.
2. **Unit tested** — yes: 51 backend + 8 frontend, all passing.
3. **Mock-integration tested** — yes: route-level tests via Fastify `inject`,
   including concurrent-approval races.
4. **Live-provider tested** — **NO.** No provider credentials exist in this
   environment. Every provider path returns `configuration-required` / `unavailable`
   / a labelled `demo` mode instead of inventing success.
5. **Live PostgreSQL tested** — **NO.** `DATABASE_URL` is unset; migrations 001+002
   are written and idempotent but **have not been applied to a real database**.
6. **Production deployed and verified** — **NO.** Nothing was deployed. Supabase is
   not connected/verified in this session.

## 11. Deployment

```bash
cp backend/.env.example backend/.env       # set CREDENTIAL_ENCRYPTION_KEY + provider creds
cd backend && npm install && npm run migrate && npm start   # API :8787
npm run build && npm run preview                           # static frontend
# or together: npm run dev:full  (Vite :3000 proxies /api -> :8787)
```
Required: `CREDENTIAL_ENCRYPTION_KEY` (32-byte key, 64 hex chars). Optional (all blank = `configuration-required`, never faked): `DATABASE_URL`
(enables the PostgreSQL store; the `vector` extension additionally enables real pgvector),
`PORT`, `ALLOW_PRIVATE_HTTP`, `WORKER_CONCURRENCY`, `MAX_EXECUTION_MS`,
`MCP_ALLOW_STDIO`, `OAUTH_REDIRECT_BASE_URL`, and the provider keys/env vars listed
in `backend/.env.example`. In production set a CORS allowlist and put TLS in front.

## 12. Known limitations

- MCP stdio requires an explicit env opt-in; untrusted shell environments must stay off.
- OAuth callback currently completes into the backend only (JSON result); no redirect
  back into a SPA route yet.
- PDF extraction handles text-based PDFs; scanned images need OCR (not implemented).
- Trigger polling only covers the 7 advertised events; nothing undocumented is claimed.
- Google Sheets trigger is polling-based (no push subscription).

## 13. Next steps

1. Apply migrations 001+002 to a real Supabase/PostgreSQL and re-run the suite against it.
2. Add provider credentials and re-verify OAuth, connectors, embeddings, agent tool calling.
3. Build an in-app approval inbox (API is ready; UI pending).
4. Add a Postgres advisory-lock claim for multi-worker deployments.
