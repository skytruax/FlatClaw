# FlatClaw

FlatClaw is a single-tenant Private AI Platform. The Portal, agent runtime, credentials, connectors, and inference are designed to run inside a customer-controlled environment.

## Repository layout

| Path | Purpose |
|---|---|
| `portal/` | Next.js Portal, SQLite persistence, authentication, and OpenClaw integration |
| `mcp/public/` | Self-contained public MCP connectors |
| `infra/control/` | Combined control image and startup scripts |
| `infra/inference/` | SGLang inference image and entrypoint |
| `infra/scripts/` | Tenant provisioning and operational scripts |
| `web/` | Statically exported marketing site |
| `adrs/`, `pdrs/`, `roadmap/` | Architecture decisions, product decisions, and planned work |

Read any nested `AGENTS.md` before changing files in that directory.

## Working rules

- Follow the existing code style and keep changes scoped to the task.
- Never commit environment files, credentials, tokens, tenant IDs, private service addresses, or client-specific data. Only `.env.example` files belong in git.
- Public code must not contain client or prospect names, personal email addresses, or details that only apply to one deployment.
- OpenClaw is the source of truth for sessions, transcripts, cron, agent configuration, and per-agent memory. Portal SQLite owns users, credentials, settings, and audit data.
- Manage gateway policy through versioned code, not manual changes to a running tenant.
- OpenClaw is pinned in `portal/lib/openclaw/version-pin.ts`. Use the installed package documentation and `openclaw config schema` as the reference for its behavior.
- The Portal uses Next.js 16. Read the relevant guide in `portal/node_modules/next/dist/docs/` before changing Next.js code and heed deprecation notices.
- Do not add a separate memory service. Memory is OpenClaw's per-agent `MEMORY.md` and `memory/*.md` storage with keyword search.

## Common commands

```bash
# Portal development
cd portal
npm run dev
npm run build

# Marketing site, served on port 3001
cd web
npm run dev
npm run build
```

## Verification

Run the relevant checks before finishing:

```bash
cd portal
npm run lint
npm run typecheck
npm test
```

For changes to the contract between the Portal and OpenClaw, also run:

```bash
cd portal
npm run test:gateway
```

State which checks were not run and why. Do not claim behavior was verified without running it.
