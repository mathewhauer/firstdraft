# FirstDraft

**Open-source authoring and verification environment for AI-assisted reproducible research.**

FirstDraft unifies **Overleaf-style collaborative manuscript editing**, **Quarto's end-to-end R/Python reproducibility**, and a **runtime-grounded AI agent harness**—keeping the executable `.qmd` scientific compendium as the single source of truth from first draft to submission.

> **Status:** Working local-first MVP (used daily to author and compile real Quarto/LaTeX manuscripts). Released under the [GNU AGPL-3.0 License](./LICENSE).

---

## Why FirstDraft?

Generative AI makes writing statistical code and scientific prose faster than ever—and just as easy to introduce silent numerical drift, unverified edits, and circular AI validation when teams export `.qmd` manuscripts to Word or Google Docs for coauthors.

FirstDraft keeps **code, prose, collaboration, and AI verification** in one vertically integrated environment built directly on standard **Quarto** (`.qmd`, `R/` or `src/`, `.bib`). Exporting a `.zip` or pushing to GitHub always yields a 100% standard, zero-lock-in Quarto scientific compendium.

---

## What Works Today (Current MVP)

- **Overleaf-Style Split-Pane IDE:** Light/Dark/System themes, File Tree CRUD, live document Outline, word count, and BibTeX citation picker (`@key` insertion).
- **Quarto-Aware CodeMirror 6 Editor:** Syntax shading for `{r}` and `{python}` executable chunks, YAML frontmatter, LaTeX equations, inline `` `r ...` `` expressions, and citations, plus an initial read-only Visual Mode preview.
- **Scroll-Preserving PDF.js Viewer:** Custom PDF canvas preview with zoom/fit controls that stays anchored to your reading position across live recompiles.
- **End-to-End Quarto Compilation (R & Python Parity):** Compiles standard Quarto projects to **LaTeX PDF** (`pdflatex`/TinyTeX), **Typst PDF**, **Word (`.docx`)**, and standalone **Source `.zip`** archives via clean `StorageAdapter` and `ExecutionAdapter` interfaces.
- **Multi-Project Manager & Per-Project GitHub Sync:** Manage standalone manuscript repositories with built-in clone, replication-repo setup, push/pull, and `.gitignore` controls.
- **Minimal AI Agent Harness (Freehand-Style):** Project-scoped AI sidebar with sandboxed shell/file tooling, persistent `.firstdraft/agent-context.json` memory, live token/cost metering, Markdown rendering, and SSE streaming with automatic file and PDF refresh. Supports **Antigravity CLI**, **Google Gemini**, **Anthropic Claude**, **OpenAI**, and local **Ollama**.

---

## Roadmap Toward v1.0

- **Simultaneous Multiplayer & Live Visual Mode:** Block-structured Yjs CRDT sync (`packages/shared` lossless `.qmd` ↔ Block AST parser/serializer) with simultaneous Source Mode (CodeMirror 6) and live-editable TipTap Visual Mode (locked executable code pills).
- **Coauthor & AI Review Layer:** Yjs-anchored inline comments and non-destructive tracked suggestions (`authorId`, `isAgent`, `modelId`, `rationale`, one-click Accept/Reject).
- **Two-Tier Reproducible Execution:** Content-hash per-chunk caching for fast prose edits + one-click **Verify Clean Build** emitting a machine-readable `reproducibility-receipt.json`.
- **Grounded Verification Suite & Open MCP Server:** Read-only `/kernel/eval` snapshot inspection endpoint, standalone AGPL-3.0 MCP verification server, numerical drift / unit / clean-session verification agents, and an open verification benchmark suite.
- **Hosted & Self-Hostable Deployment:** Docker Compose stack (`Postgres`/`S3` `StorageAdapter` + sandboxed Docker R/Python `ExecutionAdapter`) alongside zero-backend local execution.

---

## Quick Start

### Prerequisites

- **Node.js** (v20+) and **pnpm** (v9+)
- **Quarto** CLI (with **TinyTeX** for LaTeX PDF builds: `quarto install tinytex`)
- **R** (`Rscript` + `knitr`/`rmarkdown`) and/or **Python** (`python3`/`uv`)

### Install & Run Locally

```bash
git clone https://github.com/mathewhauer/firstdraft.git
cd firstdraft
pnpm install
pnpm dev
```

- **Web IDE:** `http://127.0.0.1:5173`
- **Server API:** `http://127.0.0.1:4173/api/health`

To configure an AI provider (Gemini, Claude, OpenAI, Ollama, or Antigravity CLI), copy [`firstdraft.config.example.json`](./firstdraft.config.example.json) to `firstdraft.config.json` or configure it directly inside the AI Chat settings drawer.

### Development Commands

```bash
pnpm dev        # Run Fastify backend (apps/server) and React frontend (apps/web) together
pnpm build      # Build @firstdraft/shared, @firstdraft/server, and @firstdraft/web
pnpm typecheck  # Run TypeScript typechecking across all packages
pnpm test       # Run Vitest unit tests across the workspace
```

---

## Architecture & Workspace Layout

```text
firstdraft/
├── apps/
│   ├── web/                        # React 19 + Vite + CodeMirror 6 + PDF.js frontend
│   └── server/                     # Fastify Node/TS backend, adapters, Git sync, & AI harness
├── packages/
│   └── shared/                     # Shared domain types, adapter contracts, & unit tests
├── sample-project/                 # Self-contained sample Quarto manuscript (R + Python parity)
├── FIRSTDRAFT_SPEC.md              # Full architecture, CRDT spec, & phased roadmap
├── firstdraft.config.example.json  # Example AI provider & project configuration
└── LICENSE                         # GNU AGPL-3.0 License
```

---

## Documentation & License

- **[FIRSTDRAFT_SPEC.md](./FIRSTDRAFT_SPEC.md)** — Full design specification, block-CRDT architecture, pluggable `StorageAdapter`/`ExecutionAdapter` interfaces, and AI verification harness design.
- **License:** [GNU AGPL-3.0 License](./LICENSE) — © 2026 Mathew E. Hauer.
