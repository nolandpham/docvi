# docvi

Documentation translation viewer — read source code docs in Vietnamese side-by-side with the original.

> **Status:** Phase 0.1 spike. See `docs/superpowers/decisions/2026-06-20-grilling-notes.md` for design decisions and `docs/superpowers/plans/2026-06-20-docvi-0.1-implementation.md` for scope.

## Phase 0.1 — Spike

### Setup

```bash
npm install
cp .env.example .env
# edit .env: fill CF_GATEWAY_URL, GOOGLE_API_KEY, MODEL, TEST_FILE
```

Set `TEST_FILE` to an absolute path of any markdown file. For a quick smoke test:

```
TEST_FILE=/Users/<you>/workspace/docvi/tests/fixtures/sample.md
```

### Run

```bash
npm run dev
```

Window opens → reads the configured `TEST_FILE` → parses markdown into blocks → translates each translatable block via Cloudflare AI Gateway (Gemini passthrough, non-streaming) → renders side-by-side: source on the left, Vietnamese on the right. Code and `mermaid` fences pass through verbatim.

### Tests

```bash
npm test          # vitest unit tests (markdown-blocks, cloudflare-gateway with MSW, translation orchestrator)
npm run typecheck # tsc --noEmit for main + web
npm run build     # electron-vite production build
```

### Done criteria (Phase 0.1)

| # | Tiêu chí | How to verify |
|---|---|---|
| 1 | `npm run dev` mở Electron window | Visual |
| 2 | Window tự load `TEST_FILE`, hiện Translation view 2 cột | Visual |
| 3 | Cột trái: source markdown đúng thứ tự block | Compare with source file |
| 4 | Cột phải: tiếng Việt từng block khi pipeline xong | Wait ~10–30s for full document |
| 5 | Code/mermaid blocks passthrough, không gửi AI | DevTools Network tab — count POST requests ≤ translatable block count |

## Stack

Electron 33 + React 18 + Vite + TypeScript + markdown-it + zod. SQLite, streaming, FileTree, history, Settings UI are all Phase 0.2+ scope.

## Documentation

- `docs/superpowers/specs/2026-06-20-docvi-design.md` — full design overview
- `docs/superpowers/decisions/2026-06-20-grilling-notes.md` — 26 design decisions from the grilling session
- `docs/superpowers/plans/2026-06-20-docvi-0.1-implementation.md` — implementation plan for this spike
