# FlowPro — Visual Automation & AI Agent Platform

Existing Claymorphism frontend (React 19 + Vite + Tailwind 4 + React Flow) now backed by a real
Node/TypeScript/Fastify backend in [`backend/`](backend/README.md). UI/UX is unchanged.

```bash
npm install --prefix backend && npm install   # once
npm run dev:backend   # API :8787  (Postgres via DATABASE_URL, else local file store)
npm run dev           # frontend :3000 (proxies /api, /hooks, /health to the backend)
```

- API docs: `http://localhost:8787/api/docs` · OpenAPI: `/api/openapi.json` · Health: `/health`
- Tests: `npm run test:backend` (15 backend tests) · Frontend: `npm run lint && npm run build`
- Inspection/integration notes: [`docs/INTEGRATION_REPORT.md`](docs/INTEGRATION_REPORT.md)
- Final report & deployment: [`docs/FINAL_IMPLEMENTATION_REPORT.md`](docs/FINAL_IMPLEMENTATION_REPORT.md)
