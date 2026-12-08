# Vellum

**Multiplayer scientific manuscript authoring environment:** Overleaf's true simultaneous multiplayer + Quarto/RMarkdown's end-to-end executable R/Python reproducibility + a project-scoped AI Agent Harness & Chat Sidebar.

## Workspace Layout

```text
vellum/
├── apps/
│   ├── web/              # React 19 + Vite + TypeScript frontend
│   └── server/           # Fastify Node/TS backend + LocalStorageAdapter + LocalProcessAdapter
├── packages/
│   └── shared/           # Shared domain types, adapter contracts, & tests
├── sample-project/       # Self-contained sample manuscript (R-first + R/Python hello-world parity)
├── VELLUM_SPEC.md        # Full vision, architecture, and phased implementation blueprint
└── vellum.config.example.json
```

## Quick Start

```powershell
pnpm install
pnpm dev
```

- **Web UI:** http://127.0.0.1:5173
- **Server API:** http://127.0.0.1:4173/api/health

## Useful Commands

- `pnpm dev` — Run backend (`apps/server`) and frontend (`apps/web`) together
- `pnpm build` — Build `@vellum/shared`, `@vellum/server`, and `@vellum/web`
- `pnpm typecheck` — Run TypeScript typechecking across all packages
- `pnpm test` — Run unit tests across the workspace

## Documentation

- **[VELLUM_SPEC.md](./VELLUM_SPEC.md)** — Product vision, block-CRDT architecture, pluggable local-to-cloud execution layer, AI Agent Harness API, and phased implementation plan.
