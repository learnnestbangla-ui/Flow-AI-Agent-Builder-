# FlowPro — Inspection & Integration Report

Updated: 2026-12-29 (final gap-closure phase).

## Phase 1 findings (source of truth = existing frontend)

The frontend already shipped a complete Claymorphism UI for dashboards, workflows,
the node editor, AI agents, integrations, executions, templates, security, billing,
admin, analytics and settings. Account registration/login intentionally stay
disabled — the app runs against one **Demo Workspace**.

## Phase 2 gap audit (what was actually missing in source)

Audited `backend/src` against the acceptance list. Confirmed absent or stubbed:

| Gap | Before | Now |
| --- | --- | --- |
| MCP client / server management | none | `backend/src/mcp.ts` (official SDK, Streamable HTTP + stdio) |
| MCP auth (bearer/headers/oauth/env) | none | encrypted via AES-256-GCM, sanitized before persistence |
| MCP tool/resource/prompt discovery | none | `discover()` + persisted `mcp_tools` |
| AI agent ↔ MCP orchestration | `runTool()` demo stub | `backend/src/agentOrchestrator.ts` with OpenAI/Gemini/Anthropic adapters |
| Human approval security | none | `backend/src/approvals.ts` (hash-only storage, one-time, replay-safe) |
| OAuth providers | preview UI only | `backend/src/oauth.ts` (7 providers, PKCE, state, refresh, revoke) |
| Connector registry / real actions | 16 seed rows, no calls | `backend/src/connectors.ts` (20 providers, live HTTP/DB) |
| Triggers | none | `backend/src/triggers.ts` + polling loop |
| Custom API builder | demo modal only | `backend/src/customapi.ts` |
| Vector knowledge | none | `backend/src/vector.ts` (pgvector detect + labelled fallback) |
| Migration for new tables | only `001` | `002_gap_closure.sql` |
| Queue reliability | no claim/lease/DLQ, UTC cron | atomic claim, leases, reaper, DLQ, IANA-timezone cron |
| Frontend wiring | mock/local state | `src/services/api.ts` + `src/pages/McpServerPage.tsx` + live OAuth tab |

## What was wired (UI/UX untouched — no layout, colour, typography or component changes)

All new surfaces reuse the existing `clay-card`, `clay-card-sm`, `clay-inset`,
`clay-banner`, `clay-btn-primary`, `clay-btn-secondary`, `clay-input` and
`clay-icon-tile` primitives from `src/index.css`. No existing component was
removed or redesigned.

- **MCP Servers page** (new route `mcp` in `PageRoute` + `AppShell` nav): add/edit/
  delete server, configure all five auth types, connect / disconnect / reconnect /
  test, discover tools + resources + prompts, enable/disable tools, require-approval
  toggles, per-tool schema viewer, assign tools to AI agents, tool execution history.
- **Security → OAuth Connections tab**: previously a static preview, now reads
  `GET /api/v1/oauth/connections` + `GET /api/v1/oauth/providers`, starts the real
  authorization-code flow, and revokes/deletes connections. Providers whose client
  credentials are absent render a disabled button labelled `Client credentials
  missing` — no fake "Connected" state.
- **API client** (`src/services/api.ts`): ~45 typed functions covering MCP, OAuth,
  connectors, custom APIs, knowledge, triggers, approvals, and agent tool
  permissions. Every call throws on non-2xx so pages show a real error instead of
  pretending success.

## Backend (new/extended, `backend/`)

60 new routes across MCP (16), OAuth (8), connectors (3), custom APIs (7),
knowledge (6), triggers (8), approvals (5), agent permissions (4), orchestration (3).
Total API surface: **133 routes**.

New node types registered in `src/nodes.ts` + `src/nodeLibrary.json` (33 → 37):
`n-mcp-tool`, `n-connector`, `n-custom-api`, `n-vector-search`, each with a real
engine handler in `src/engine.ts` (previously `custom-passthrough`).

## Defects found and fixed during the audit

These were live bugs, not style issues:

1. **Plaintext credential persistence** — an MCP server saved with bearer auth
   wrote the raw token into `mcpServers[].auth.token`. Now only `authEncrypted`
   holds the secret; the record keeps sanitized metadata (`sanitizeMcpAuth`).
   Verified: token absent from both API responses and `data/store.json`.
2. **Self-approvable approvals** — `validateApprovalToken` accepted status
   `pending`, so an agent could consume an approval no human had granted.
   Consumption now requires an explicit `approved` state.
3. **Broken workflow conditions** — the node library's default `n-if` expression is
   `{{$json.priority}} === "high"`, which the condition evaluator could not parse
   (only bare `$json.x == v` and `==` were supported). Template form and `===`/`!==`
   are now normalized, and numeric comparisons coerce interpolated strings
   (`"10" > 5` previously evaluated as a string compare → `false`).
4. **Branch over-pruning** — the editor emits generic React Flow handles
   (`bottom-source`). Any edge whose handle was not a branch token was treated as
   `false`, silently skipping downstream nodes. Non-branch handles now pass through.
5. **Missing collection buckets** — adding a collection without re-seeding made
   `FileStore.list()` return `undefined` and 500 the agent endpoints. `FileStore`
   now merges `emptyDb()` with the seed and lazily creates buckets.
6. **Corrupt-token 500s** — `publicOAuthConnection` threw on an undecryptable blob;
   masking is now defensive and returns `••••(unreadable)`.
7. **MCP connect rejected valid bearer configs** — validation ran against the
   sanitized metadata instead of the stored secret. Fixed via `effectiveMcpAuth()`.

## Honest limitations

See `docs/FINAL_IMPLEMENTATION_REPORT.md` § Verification levels for the full matrix.
In short: everything below is source-implemented + unit/mock tested. **No live
provider calls, no live PostgreSQL, and no deployment were performed in this
environment** — there are no provider credentials and no `DATABASE_URL`.
