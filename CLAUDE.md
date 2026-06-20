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

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **docvi** (61 symbols, 59 relationships, 0 execution flows). Use the GitNexus MCP tools to understand code, assess impact, and navigate safely.

> Index stale? Run `node .gitnexus/run.cjs analyze` from the project root — it auto-selects an available runner. No `.gitnexus/run.cjs` yet? `npx gitnexus analyze` (npm 11 crash → `npm i -g gitnexus`; #1939).

## Always Do

- **MUST run impact analysis before editing any symbol.** Before modifying a function, class, or method, run `impact({target: "symbolName", direction: "upstream"})` and report the blast radius (direct callers, affected processes, risk level) to the user.
- **MUST run `detect_changes()` before committing** to verify your changes only affect expected symbols and execution flows. For regression review, compare against the default branch: `detect_changes({scope: "compare", base_ref: "main"})`.
- **MUST warn the user** if impact analysis returns HIGH or CRITICAL risk before proceeding with edits.
- When exploring unfamiliar code, use `query({query: "concept"})` to find execution flows instead of grepping. It returns process-grouped results ranked by relevance.
- When you need full context on a specific symbol — callers, callees, which execution flows it participates in — use `context({name: "symbolName"})`.

## Never Do

- NEVER edit a function, class, or method without first running `impact` on it.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis.
- NEVER rename symbols with find-and-replace — use `rename` which understands the call graph.
- NEVER commit changes without running `detect_changes()` to check affected scope.

## Resources

| Resource | Use for |
|----------|---------|
| `gitnexus://repo/docvi/context` | Codebase overview, check index freshness |
| `gitnexus://repo/docvi/clusters` | All functional areas |
| `gitnexus://repo/docvi/processes` | All execution flows |
| `gitnexus://repo/docvi/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
|------|---------------------|
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->
