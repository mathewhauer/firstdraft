# FirstDraft — Product Vision, Architecture, & MVP Blueprint

> **One-line pitch:** *Overleaf's true simultaneous multiplayer + Quarto/RMarkdown's end-to-end executable reproducibility + Cursor's AI agent harness — built specifically for scientific manuscripts.*

---

## 1. The Problem FirstDraft Solves

Modern quantitative and interdisciplinary research (demography, climate science, economics, sociology, epidemiology, computational biology, etc.) is stuck in a broken triangle between **reproducibility**, **real-time collaboration**, and **AI-assisted workflows**:

| Tool Category | Reproducible Code-in-Doc? | True Simultaneous Multiplayer? | Approachable for Non-Technical Coauthors? | Native AI Agent Harness? |
| :--- | :---: | :---: | :---: | :---: |
| **R Markdown / Quarto + Git** *(RStudio, Positron, VS Code)* | Yes | No (Git is async single-player) | No | Partial |
| **Cursor / AI IDEs** | Yes | No (Git branches/merges) | No | Yes |
| **Microsoft Word / Google Docs** | No | Yes (Docs) / Partial (Word) | Yes | No |
| **Overleaf** | No (LaTeX only, no R/Python runtime) | **Yes** | Partial (Visual Mode) | No |
| **CoCalc** | Yes | Yes | No (heavy Linux desktop UX) | No |
| **FirstDraft (Target)** | **Yes** | **Yes** | **Yes** | **Yes** |

### Why Existing Workarounds Fail in Practice
In real multi-author academic projects:
1. A quantitative lead starts in `.Rmd` or `.qmd` so every figure, table, and inline statistic is generated from code.
2. Non-technical coauthors will not install RStudio/Quarto, will not learn Git, and cannot collaborate live on `.Rmd`/`.qmd` files.
3. The team exports to `.docx` or Google Docs (`MainDocument_AJ-ez2+DH.docx`), abandons the `.Rmd`/`.qmd`, and finishes writing there.
4. Once prose and computation decouple, silent scientific errors creep in:
   - Numbers in prose drift from figures and tables.
   - Unit mistakes (e.g., labeling `Pg(CO2)` as `MtC`) go undetected.
   - Code scripts stop matching submitted figures or break in a clean session.
   - Word cross-references break (`Error! Reference source not found.`).
   - Coauthor comments and revision responses are scattered across emailed `.docx` copies.

**Git-based tools (Positron, Cursor, VS Code) do not fix this** because Git is fundamentally an asynchronous, single-player version-control model (`branch` → `commit` → `pull` → `merge conflict`). What is missing is **Overleaf's true simultaneous multiplayer** paired with a **live R/Python execution engine** and an **AI agent API**.

---

## 2. Non-Negotiable Core Principles

1. **All Computational Code Must Run From Inside the Document**
   - Every number, table, and figure in the manuscript must be reproducible by executing the `.qmd` / `.Rmd` file itself.
   - Code may live directly in document chunks (`{r}` / `{python}`) or in modular scripts under `R/` / `src/` invoked via `source("R/SCRIPTS/...")` or Python imports from chunks inside the document.
   - Knitting/compiling the document is the single authoritative reproducibility contract.

2. **True Simultaneous Multiplayer (Zero Merge Conflicts)**
   - Multiple human collaborators—and AI agents—must be able to edit the exact same live document simultaneously with real-time cursors, presence, comments, and tracked suggestions (powered by CRDTs, not Git merges).
   - Git/GitHub and Google Drive can exist as **export, snapshot, or backup sync targets**, never as the primary live collaboration barrier.

3. **Simultaneous Dual Views on the Exact Same Live State**
   - Technical author(s) can work in **Source / Code Mode** (color-coded Markdown + LaTeX + executable R/Python chunks).
   - Non-technical coauthors can simultaneously work on the exact same document in **Visual / Coauthor Mode** (clean Google-Docs-like prose, formatted headings, rendered equations, live computed inline values, comments, and tracked suggestions), where executable code chunks and raw LaTeX scaffolding are safely **collapsed and locked** so a coauthor cannot accidentally break syntax.

4. **Standard, Non-Proprietary Output & Escape Hatch**
   - Under the hood, every project always serializes cleanly to standard **Quarto (`.qmd`) + `R/` / `src/` + `bibliography.bib`** and compiles to publication-ready **PDF** (via LaTeX or Typst) as well as `.docx` / HTML when journals require them.
   - No vendor lock-in: downloading a project zip gives a fully self-contained, standard reproducible research compendium.

5. **AI Agent as a First-Class Multiplayer Collaborator (Harness API)**
   - An AI agent should not just blindly edit static text files on disk.
   - In FirstDraft, an agent attaches over an API with:
     - **CRDT document access** (joins the room with its own cursor/badge, leaves inline comments, proposes non-destructive tracked changes, or edits code chunks when permitted),
     - **Kernel/runtime access** (runs R/Python chunks, inspects dataframes/units/ranges, checks code-vs-prose consistency), and
     - **Compiler/PDF access** (compiles the document and reads compiler logs and rendered PDF pages/figures).

---

## 3. MVP Platform Decision: Web App vs. Desktop Shell

### Recommendation: **Build a Local-First Web App (Browser Frontend + Local Node Server) for the MVP — NOT Electron/Tauri**

This is the single highest-leverage decision for getting to a working prototype quickly **and** making the eventual port to a hosted cloud web app effortless:

| Criterion | Local-First Web App *(Recommended)* | Desktop Shell *(Electron / Tauri)* |
| :--- | :--- | :--- |
| **Build & iteration friction** | **Lowest.** Standard TypeScript/React web frontend + Node backend; hot reload in browser. | High. Requires native packaging, IPC boilerplate, OS permissions, build toolchain (Rust for Tauri / Chromium bundle for Electron). |
| **Testing true multiplayer** | **Instant.** Open two browser tabs side-by-side (`localhost:5173`) — Tab 1 in Code Mode, Tab 2 in Visual Mode — and watch live CRDT cursors and edits immediately. | Awkward. Must launch multiple desktop windows/instances and still run a local sync server anyway. |
| **Testing with a real coauthor** | **Zero install for coauthor.** Expose local server temporarily via Tailscale / Cloudflare Tunnel / ngrok and send them a URL. | Coauthor must download and install a desktop binary. |
| **Porting to a cloud web app** | **Nearly 1:1.** Frontend stays identical; Yjs WebSocket server stays identical; only the `ExecutionAdapter` swaps from local child processes to Docker/cloud containers + auth/storage. | Painful rewrite if desktop filesystem/IPC assumptions leak into UI code. |
| **Optional desktop app later** | Trivial to wrap the web app in Tauri/Electron later if offline native packaging is ever wanted. | Locked into desktop idioms early. |

**Architectural rule to guarantee a seamless local → cloud port:**
Never let the frontend touch the local filesystem directly. Every file read, file write, chunk execution, and PDF compile goes through the backend API (`HTTP` + `WebSocket`) behind clean pluggable adapters (`StorageAdapter` and `ExecutionAdapter`).

---

## 4. Target System Architecture

```mermaid
flowchart TB
    subgraph Clients["Browser Clients (Simultaneous Multiplayer)"]
        U1["Author Tab (Source / Code Mode)\nCodeMirror 6 + Run Chunk UI"]
        U2["Coauthor Tab (Visual / Docs Mode)\nTipTap/ProseMirror + Locked Code Pills"]
        AG["AI Agent Client (Harness API / MCP)\nReads Doc + Runs Kernel + Posts Suggestions"]
    end

    subgraph Server["FirstDraft Backend (Node.js / TypeScript)"]
        WS["Yjs CRDT Sync & Awareness Server\n(WebSockets: live text, cursors, comments, suggestions)"]
        API["REST / SSE Harness API\n(/document, /chunks/run, /render, /suggestions, /comments)"]
        SER["Deterministic .qmd Serializer & Parser\n(Block CRDT <-> Clean Quarto .qmd on disk)"]
        CACHE["Chunk Output & Hash Cache\n(Avoids re-running slow data prep on prose edits)"]
    end

    subgraph Adapters["Pluggable Runtime Layer (Local MVP -> Cloud Swap)"]
        STORE["StorageAdapter\nMVP: Local Project Dir | Cloud: S3 + Postgres"]
        EXEC["ExecutionAdapter\nMVP: Local Rscript / Python / Quarto\nCloud: Docker / Fly Machines / Modal / E2B"]
    end

    U1 <--> WS
    U2 <--> WS
    AG <--> API
    API <--> WS
    WS <--> SER
    SER <--> STORE
    API <--> CACHE
    CACHE <--> EXEC
    EXEC <--> STORE
```

---

## 5. Core Technical Design (The Hard Parts Done Right)

### 5.1 Document Data Model: Block-Structured Yjs CRDT (Critical!)
A naive approach binds both a Markdown code editor and a WYSIWYG rich-text editor to a single raw `Y.Text` string. **Do not do that**—the moment Visual Mode formats text near a fenced code chunk (` ```{r} `) or LaTeX macro, raw string syncing corrupts document syntax.

Instead, store the live document inside a `Y.Doc` as an **ordered array of typed blocks** (`Y.Array<Y.Map>`), plus parallel collaborative layers:

1. **`meta` (`Y.Map`):** Parsed YAML frontmatter (title, authors, abstract, bibliography path, output format `pdf` / `typst` / `html` / `docx`, header includes).
2. **`blocks` (`Y.Array<Y.Map>`):** Ordered manuscript blocks, each with a stable `id` (UUID) and `type`:
   - `prose`: Markdown/rich-text section or paragraph group. Stores a `Y.XmlFragment` (for lossless TipTap/ProseMirror multiplayer editing in Visual Mode) or structured rich-text CRDT that cleanly serializes to/from Markdown for Source Mode.
   - `code_chunk`:
     - `language`: `"r"` | `"python"`
     - `label`: chunk name (e.g., `load-data`, `fig-main`)
     - `options`: YAML chunk options (`echo`, `warning`, `fig-cap`, `cache`, etc.)
     - `code`: `Y.Text` (multiplayer-editable in Source Mode; **locked/collapsed pill in Visual Mode** unless explicitly unlocked)
     - `lastRun`: `{ hash, status, durationMs, stdout, stderr, artifacts: [{ type: 'image'|'table'|'value', path, preview }] }`
   - `equation`:
     - `label`: optional equation ID (e.g., `eq-cohort-co2`)
     - `latex`: `Y.Text` (raw LaTeX math; rendered live with KaTeX in Visual Mode, click to edit in a clean math popover or inline in Source Mode)
   - `raw_latex` / `include`: protected raw TeX blocks or `{{< include ... >}}` directives (collapsed badge in Visual Mode).
3. **Inline Dynamic Expressions (e.g., `` `r res$usa_peak` ``):**
   - In Source Mode: shown as highlighted inline code syntax.
   - In Visual Mode: rendered as a subtle **inline data chip** showing the last computed value (e.g., `6.96`) with a hover tooltip revealing the underlying expression (`r res$usa_peak`)—cannot be accidentally mangled by normal typing.
4. **`comments` (`Y.Array<Y.Map>`):**
   - `{ id, blockId, anchorFrom, anchorTo, authorId, authorName, authorRole: 'human'|'agent', body, createdAt, resolved, replies: [...] }`
   - Anchored using Yjs `RelativePosition` so anchors survive simultaneous edits above/below.
5. **`suggestions` (`Y.Array<Y.Map>`):**
   - Non-destructive tracked changes (`insert`, `delete`, `replace`) with `authorId`, `authorRole: 'human'|'agent'`, `rationale` (great for agents explaining *why* a change is proposed), and `status: 'pending'|'accepted'|'rejected'`.
6. **`awareness` (Yjs Awareness Protocol):**
   - Live cursor positions, text selections, user display name, color, active mode (`source` | `visual`), and role (`author` | `coauthor` | `agent`).

**Canonical Disk Serialization:**
Whenever changes pause (debounced) or before compiling, `serializeToQmd(yDoc)` deterministically writes a clean, valid `MainText.qmd` to disk. Similarly, `parseQmdToYDoc(qmdString)` imports any existing `.qmd`/`.Rmd` into the structured CRDT—making it trivial to open existing research projects (like `Global-Carbon-Emissions`) in FirstDraft.

### 5.2 Smart Execution & Caching Engine
A major reason researchers hate re-knitting `.Rmd`/`.qmd` during writing is waiting 30–120 seconds for data-loading chunks (like reading a 100 MB `.RDS` file) just because they fixed a comma in the introduction.

FirstDraft solves this with **two compilation tiers**:
1. **Per-Chunk Execution + Content-Hash Cache:**
   - Each chunk computes a cache key from: `hash(chunk.code + referenced_source_files_hashes + upstream_chunk_hashes + data_file_mtimes)`.
   - Clicking **Run Chunk** executes that chunk (or only dirty upstream chunks) inside a persistent/managed R or Python session, returning stdout, stderr, inline values (`results_env.json`), and figure PNGs/PDFs immediately to the editor.
   - **Prose-only edits never invalidate computational chunks**—recompiling the PDF after editing text takes ~1–3 seconds using cached chunk outputs!
2. **Full Clean Reproducibility Run ("Verify Clean Build"):**
   - One-click button that ignores cache, executes every chunk from scratch in a clean R/Python session, runs Quarto → LaTeX/Typst → PDF, and generates a reproducibility receipt (timestamps, R/Python versions, package versions, pass/fail status).

### 5.3 PDF Compilation Pipeline (LaTeX + Fast Typst Option)
- **Full LaTeX PDF (`format: pdf`):** Uses `quarto render MainText.qmd --to pdf` (via TinyTeX/TeXLive) for journal-exact LaTeX classes (`rticles`, `amsmath`, `booktabs`, BibTeX/CSL).
- **Fast Draft PDF (`format: typst`):** Quarto 1.10+ bundles **Typst** natively with zero external TeX installation—enabling near-instant (<1s) PDF updates during live multiplayer editing, with a toggle to compile final submission PDFs via LaTeX.
- **DOCX Export (`format: docx`):** One-click clean `.docx` export for journals that mandate Word submissions.

### 5.4 AI Agent Harness API (First-Class Multiplayer Peer)
Designed so **any** AI agent (Antigravity, Claude Code, custom Python/TS agent, or an embedded FirstDraft sidebar assistant) can plug directly into a live project via REST + WebSocket (and optionally wrapped as an MCP server):

| Endpoint | Purpose |
| :--- | :--- |
| `GET /api/projects/:id/state` | Returns project file tree, structured blocks, full serialized `.qmd`, open comments, pending suggestions, and last compile status. |
| `POST /api/projects/:id/presence` | Registers an agent in Yjs Awareness (shows `"FirstDraft Auditor (AI)"` cursor/indicator to human coauthors). |
| `POST /api/projects/:id/comments` | Adds an inline comment anchored to a specific block/text span (e.g., flagging unit mismatch or citation drift). |
| `POST /api/projects/:id/suggestions` | Proposes a non-destructive tracked edit (`replace`/`insert`/`delete`) with rationale; humans click Accept/Reject live in Visual or Source mode. |
| `POST /api/projects/:id/blocks/:blockId` | Direct CRDT block update (for explicit user-directed edits). |
| `POST /api/projects/:id/chunks/:chunkId/run` | Executes a specific R or Python chunk and returns stdout, stderr, timing, and generated artifact URLs. |
| `POST /api/projects/:id/kernel/eval` | Executes an ephemeral read-only R or Python inspection snippet in the project directory (e.g., checking column headers, units, NA counts) without modifying the manuscript. |
| `POST /api/projects/:id/render` | Triggers Quarto PDF/HTML/DOCX compilation; returns structured compiler errors, PDF URL, and optionally PNG renders of each PDF page for visual inspection. |
| `GET /api/projects/:id/events` | Server-Sent Events (SSE) stream notifying the agent of user edits, `@agent` comment mentions, or compile failures. |

---

## 6. Recommended Tech Stack (MVP → Production)

### Frontend (`apps/web`)
- **Framework:** React 19 + TypeScript + Vite
- **Styling:** Tailwind CSS (clean, modern, distraction-free academic typography)
- **Multiplayer CRDT:** `yjs` + `y-websocket`
- **Source / Code Mode:** CodeMirror 6 (`@codemirror/lang-markdown`, `@codemirror/lang-python`, R syntax highlighting, `y-codemirror.next`)
- **Visual / Coauthor Mode:** TipTap (ProseMirror) + `@tiptap/extension-collaboration` + `@tiptap/extension-collaboration-cursor` + custom locked NodeViews for `CodeChunkNode`, `EquationNode` (KaTeX), and `InlineRValueNode`
- **PDF Viewer:** `pdfjs-dist` (smooth scroll-position-preserving reload + zoom + page sync)

### Backend (`apps/server`)
- **Runtime:** Node.js (v24+ TypeScript via `tsx` or native Node TS strip-types)
- **HTTP / API:** Fastify or Express (or Hono)
- **WebSocket / Yjs Sync:** `ws` + `yjs` (`y-websocket` server protocol)
- **Persistence (MVP):** Local filesystem (`StorageAdapter` reading/writing real project folders + `.firstdraft/` metadata/cache directory for Yjs snapshots, comments, and chunk caches)
- **Execution (MVP):** `LocalProcessAdapter` spawning `Rscript`, `python`/`uv`, and `quarto`

### Shared Package (`packages/shared`)
- TypeScript types for Blocks, Comments, Suggestions, Execution results, and Agent API payloads.
- Pure, heavily unit-tested **`.qmd` ↔ Block AST parser & serializer** (so round-tripping a `.qmd` file never mangles YAML, chunks, citations, or LaTeX).

---

## 7. Verified Local Machine Toolchain Notes

Already checked on this Windows workstation (`2026-12-07`):
- **Node.js:** `v24.22.1` bundled at `C:\Program Files\RStudio\resources\app\bin\node\node.exe`
- **Quarto:** `1.10.19` + `pandoc.exe` bundled at `C:\Program Files\RStudio\resources\app\bin\quarto\bin\quarto.exe`
- **R:** `R-4.6.2` and `R-4.4.2` at `C:\Program Files\R\`
- **Python package manager:** `uv 0.5.14` at `C:\Users\matth\.local\bin\uv.exe`
- **Git:** `2.45.1.windows.1`
- **Missing from `PATH` (to install or configure in Phase 0):**
  - `npm` / `pnpm` (install Node.js LTS or Corepack/pnpm so Vite/React/TipTap/Yjs dependencies install cleanly).
  - LaTeX (`pdflatex` / `xelatex`): either use Quarto's built-in **Typst** for immediate zero-config PDFs in the MVP and/or run `quarto install tinytex` for full LaTeX PDF support.
- **Auto-detection:** The `LocalProcessAdapter` should automatically probe both `PATH` and standard RStudio/R/Quarto Windows install directories (`C:\Program Files\RStudio\resources\app\bin\quarto\bin\quarto.exe`, `C:\Program Files\R\*\bin\Rscript.exe`) with override fields in a `.env` or `firstdraft.config.json`.

---

## 8. Phased MVP Implementation Plan

### Phase 0 — Project Scaffold & Toolchain Verification
- Initialize workspace structure:
  ```text
  firstdraft/
  ├── apps/
  │   ├── web/          # Vite + React + TipTap + CodeMirror + PDF.js
  │   └── server/       # Node TS: Yjs WS server + REST API + LocalProcessAdapter
  ├── packages/
  │   └── shared/       # Shared types + .qmd parser/serializer + unit tests
  ├── sample-project/   # Tiny reproducible .qmd manuscript (R + Python + plot + inline val + bib)
  ├── package.json
  └── FIRSTDRAFT_SPEC.md
  ```
- Verify `pnpm` (or `npm`), `Rscript`, `quarto`, and `uv`/Python detection on startup via a `GET /api/health` endpoint showing detected runtime versions.
- **Done when:** `pnpm dev` launches both server and web UI cleanly and `/api/health` reports R, Quarto, and Python status.

### Phase 1 — True Multiplayer Core & Dual View (Source + Visual)
- Implement `.qmd` ↔ Block AST parser & serializer in `packages/shared` with comprehensive unit tests (round-trip preservation of YAML, `{r}`/`{python}` chunks, `$$` equations, inline `` `r ...` ``, and `@citations`).
- Implement Yjs WebSocket sync server with debounced `.qmd` persistence to disk and `.firstdraft/state.yjs` binary snapshots.
- Build the 3-pane UI with an instant **Source Mode ↔ Visual Mode** toggle:
  - Source Mode edits all blocks with syntax highlighting and live multiplayer cursors.
  - Visual Mode renders formatted prose, KaTeX equations, inline computed value chips, and **locked/collapsed code-chunk pills** with live multiplayer cursors.
- **Demo / Verification:** Open two browser tabs side by side (Tab 1 = "Mathew – Source", Tab 2 = "Coauthor – Visual"). Type simultaneously in both tabs; verify zero conflicts, live cursor presence, locked chunks in Visual Mode, and clean `.qmd` written to disk.

### Phase 2 — Live R/Python Execution, Caching, & Shared PDF Preview
- Implement `LocalProcessAdapter` behind the `ExecutionAdapter` interface:
  - Per-chunk R (`Rscript`) and Python (`uv run` / `python`) execution with stdout/stderr streaming and generated plot capture.
  - Content-hash chunk caching so prose edits skip re-running slow scripts.
  - Full document render via `quarto render` (supporting Typst PDF for instant preview, LaTeX PDF when TinyTeX/TeXLive is present, and HTML fallback).
- Broadcast compile status & new PDF revision over WebSocket so **every connected tab's PDF pane updates automatically** while preserving scroll position.
- Surface R/Python/Quarto errors cleanly with clickable jump-to-chunk diagnostics.
- **Demo / Verification:** Edit a plot parameter in an R chunk in Tab 1 → click Compile → both Tab 1 and Tab 2 see the updated figure and PDF in real time, while an inline computed value updates automatically in Visual Mode.

### Phase 3 — Coauthor Review Layer (Comments & Tracked Suggestions)
- Add inline **Comment Threads** anchored to Yjs `RelativePosition`s (works across both Visual and Source views, resolve/reopen, replies).
- Add **Tracked Suggestions** (Suggesting Mode toggle for coauthors: insertions/deletions rendered cleanly with Accept / Reject buttons that commit cleanly to the CRDT and `.qmd`).
- Add one-click **Export `.docx`** and **Export Clean `.qmd` Zip** buttons.
- **Demo / Verification:** Coauthor in Tab 2 switches to Suggesting Mode, edits a paragraph and leaves a comment; Author in Tab 1 sees the suggestion live and clicks Accept; serialized `.qmd` updates cleanly without touching surrounding R chunks.

### Phase 4 — AI Agent Harness API & Demo Peer
- Implement the full REST + SSE Harness API (`/state`, `/presence`, `/comments`, `/suggestions`, `/chunks/:id/run`, `/kernel/eval`, `/render`, `/events`).
- Build an **Agent Panel** in the UI (shows connected agents, audit logs, and one-click "Run Reproducibility Audit") plus a lightweight standalone script / MCP adapter proving an external agent can connect as a multiplayer peer.
- **Demo / Verification:** Trigger a demo agent script via the API that inspects a dataset via `/kernel/eval`, notices a prose number doesn't match the computed value, posts a live anchored **comment**, and submits a **tracked suggestion** fixing the number—appearing live in the open browser tabs with an `AI Agent` badge for the human author to Accept/Reject.

### Phase 5 — Real-World Dogfooding (`Global-Carbon-Emissions`)
- Open a copy of the cleaned-up `Global-Carbon-Emissions` `.qmd` + `R/SCRIPTS/` project inside FirstDraft.
- Verify that slow data loading (`ALLPOPDATA.RDS`) caches cleanly while prose editing and figure tweaking stay snappy, and that Visual Mode is genuinely usable by a non-technical coauthor.

### Phase 6 — Porting to a Hosted Cloud Web App (Post-MVP Roadmap)
Because of the adapter architecture, porting the working MVP to a public/team web app requires **zero frontend rewrite**:
1. **Auth & Multi-Tenancy:** Add login (Google/ORCID/GitHub OAuth) + project permissions (`owner`, `editor`, `commenter`, `viewer`, `agent-token`).
2. **Database & Object Storage (`StorageAdapter`):** Store project metadata/comments/users in Postgres, Yjs snapshots in Postgres/Redis, and datasets/PDFs/figures in S3/R2/GCS.
3. **Isolated Cloud Execution (`ExecutionAdapter`):** Implement `ContainerAdapter` running per-project Docker containers (Fly.io Machines, Modal, E2B, or Kubernetes) with pre-baked R (`renv`), Python (`uv`), Quarto, and TeXLive images + persistent volume mounts for project data.
4. **Optional Sync Bridges:** Add one-click push/pull snapshots to **GitHub** (for archival/journal replication packages) and **Google Drive** (for team file sharing).

---

## 9. Explicit Non-Goals for the MVP (Keep Scope Tight!)

To ensure we ship a working, testable MVP quickly rather than getting bogged down:
- **No multi-tenant cloud auth, billing, or Kubernetes in MVP** — local-first with clean `StorageAdapter` / `ExecutionAdapter` interfaces is enough.
- **No full arbitrary TeX visual WYSIWYG** — Visual Mode renders Markdown prose, KaTeX equations, citations, figures, and locked code-chunk pills; complex custom LaTeX preambles stay editable in Source Mode.
- **No building a custom R/Python interpreter** — delegate execution to real `Rscript`, `python`, and `quarto` binaries so 100% of existing CRAN/PyPI/Quarto packages work out of the box.
- **No native desktop packaging (Electron/Tauri) in MVP** — browser-first guarantees fastest iteration and direct path to web deployment.

---

## 10. Confirmed Phase 0 Decisions

1. **Package Manager / Node Setup:** Standard **Node.js LTS + `pnpm`** installed locally so the monorepo (`apps/web`, `apps/server`, `packages/shared`) installs and runs cleanly.
2. **Primary Target Languages in Sample Project:** **R-first** (`MainText.qmd` + `source("R/...")` + plot + inline computed value + `.bib`), paired with minimal **"Hello World" parity smoke tests for both R and Python** so multi-runtime execution is verified from day 1 and adding full Python chunks is trivial.
3. **Default PDF Engine:** **Quarto + TinyTeX (LaTeX PDF)** as the default publication compile path (using the existing TinyTeX installation), with Quarto's built-in **Typst** available as an optional fast-draft preview toggle.
4. **AI Agent Harness & Project-Scoped Chat:** Everything (manuscripts, scripts, data, outputs, and `.firstdraft/` metadata/cache) lives inside the self-contained project folder. Phase 4 delivers a straightforward **built-in Project Chat Sidebar** backed by the clean local REST/SSE Harness API, with an optional thin MCP server wrapper so external agents can also attach to a live FirstDraft room.
5. **Version Control:** Hosted as a **private GitHub repository** (`mathewhauer/firstdraft`).
