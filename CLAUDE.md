# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project state

This repo is **pre-implementation**. The only artifacts are `LICENSE` and the design spec at `docs/superpowers/specs/2026-06-20-docvi-design.md`. Before changing anything, read that spec — it is the source of truth for stack, architecture, IPC contracts, error taxonomy, and testing strategy.

## What docvi is

A desktop documentation translation viewer (Vietnamese-targeted). Primary use: open a code repo, browse its markdown docs, read them in Vietnamese side-by-side with the original. Also supports inline / Quick Translate flows with a Learning History column, and a sandboxed WebView for local AI-generated HTML output.

It is **preview-first** with basic editing. It is **not** a VS Code competitor.

## Stack (do not deviate without updating the spec)

- Electron 33+, React 18 + TypeScript, Monaco Editor, Vite
- better-sqlite3 (cache + history), markdown-it (+ lazy mermaid, lazy Shiki)
- electron-store + `safeStorage` for settings / API keys
- zustand (renderer state), zod (IPC validation), electron-log

Security defaults are non-negotiable: `contextIsolation: true`, `nodeIntegration: false`, strict CSP, sandboxed `<webview>` partition, all network I/O through main process.

## Architecture invariants

These come from the spec; preserve them in any change:

- **Translation cache key** is `sha256(text + targetLang + modelId)` — depends only on those three. Changing the prompt template means bumping a virtual `modelId` segment to invalidate.
- **Block-level granularity** for translation. Code and `mermaid` fences are never translated — passed through verbatim. Editing one of N blocks → exactly one API call.
- **Failover happens at the block level**, not the document level. One failed block must not abort the document.
- **Streaming**: partial output is shown immediately; cache is written only on full completion.
- **History writes are fire-and-forget** alongside the translate call — they must not block the user-facing result.
- **`blockId` is for UI streaming routing only**; cache identity is text-derived (see above).
- Translation cache and learning history live in the **same** SQLite file (`userData/cache.db`) but in **separate** tables.

## Where things will live

Per the spec's Project Structure section:

- `src/main/` — Electron main process. Services in `src/main/services/`. IPC handlers in `src/main/ipc/handlers/`. SQL migrations in `src/main/db/migrations/`.
- `src/preload/` — `contextBridge` exposure of typed IPC API.
- `src/shared/` — types shared by main and renderer.
- `src/renderer/` — React app. Components grouped by panel (`Sidebar`, `TabBar`, `TabContent`, `LearningHistory`, etc.).
- `tests/unit/` — vitest. `tests/e2e/` — Playwright + Electron, with mock HTTP server for providers.

## Commands (planned, not yet wired)

These are the scripts the spec mandates. Once `package.json` exists, they should match:

```bash
npm run dev         # vite renderer + tsc main + electron, concurrent
npm run test        # vitest (unit + integration)
npm run test:e2e    # playwright + electron
npm run typecheck
npm run lint
npm run build       # production build
npm run package     # electron-builder
```

Single test: `npx vitest run path/to/file.test.ts` (unit) or `npx playwright test tests/e2e/flows/<name>.spec.ts` (e2e).

## Working conventions

- No real API calls in unit tests — providers are mocked with MSW. E2E uses a local mock HTTP server for deterministic provider responses.
- Never log translated text content; log only metadata (`blockId`, `providerId`, `latencyMs`, `cacheHit`, `errorCode`).
- All IPC payloads validated with zod at the boundary.
- Performance budgets in the spec (Section 8.6) are part of the acceptance criteria, not aspirational — verify before claiming a task is done.

## UI language

User-facing strings are Vietnamese (the user is Vietnamese and the product targets Vietnamese readers). Internal code, comments, commit messages, and identifiers stay in English.
