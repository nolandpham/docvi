# docvi — Documentation Translation Viewer

**Date:** 2026-06-20
**Status:** Design approved, pending implementation plan
**Owner:** noland.pham@gmail.com

## 1. Purpose

`docvi` is a desktop application that helps the user **read and translate documentation** from source code projects (and local HTML files) into Vietnamese. It is preview-first with basic editing support. AI-powered translation is provided through a pluggable provider system with paragraph-level caching to minimize token cost.

### Primary use cases

1. Open a code repository, browse its markdown documentation, and read it in Vietnamese side-by-side with the original.
2. View AI-generated local HTML output and translate selected text on demand.
3. Use a "mini Google Translate" workflow — inline overlay for selected text, plus a Quick Translate panel — and accumulate a learning history for vocabulary review.

### Non-goals (v1)

- Full IDE / multi-file project edit experience (not VS Code competitor).
- Translating code comments inside source files (markdown only).
- Cloud sync / multi-user / collaboration.
- Translating content from arbitrary remote URLs (web view is for local HTML only).

## 2. Platform & Stack

- **Electron 33+** (chromium + Node main process)
- **React 18 + TypeScript** for renderer UI
- **Monaco Editor** for source view and basic editing
- **Vite** as the renderer build tool and dev server
- **better-sqlite3** for the cache and learning-history database (sync API, no worker overhead)
- **markdown-it** for markdown parsing
- **mermaid** (lazy-loaded) for diagram rendering
- **Shiki** (lazy-loaded) for code-block syntax highlighting in preview
- **electron-store** for app settings; **safeStorage** for API key encryption
- **zustand** for renderer state
- **zod** for IPC payload validation
- **electron-log** for structured logs

Security defaults: `contextIsolation: true`, `nodeIntegration: false`, strict CSP, sandboxed `<webview>` partition.

## 3. Features

### 3.1 File browsing and viewing

- Sidebar **File Tree** rooted at a user-selected directory; surfaces `.md` and `.html` files.
- Multi-tab editor area; each tab has four views: **Source**, **Preview**, **Translation**, **WebView** (WebView default for `.html`).
- File watcher (chokidar) emits change events; the renderer re-parses and re-translates only changed blocks.

### 3.2 Markdown preview

- `markdown-it` renders GFM.
- Code blocks: syntax highlighting via **Shiki** (lazy-loaded language packs).
- ` ```mermaid ` blocks render to SVG via Mermaid (lazy import on first occurrence).
- KaTeX math blocks supported via plugin.

### 3.3 Source view

- Monaco Editor with language auto-detected from file extension.
- Standard color themes (dark + light, matches OS preference by default).
- Editing limited to text edits + save (`Ctrl/Cmd+S`). No multi-file refactoring or LSP features.

### 3.4 Translation view

- Parses the markdown into ordered **blocks** (heading, paragraph, list-item, code, mermaid).
- Code and mermaid blocks are **not translated** — they are passed through verbatim.
- For each translatable block: compute `key = sha256(text + targetLang + modelId)`, check cache; on miss, enqueue for the active provider.
- Streamed output: tokens flow into the matching block in the UI as they arrive.
- Side-by-side layout with optional sync scroll. Each block shows a badge: `cached` / `fresh` / `loading` / `error`.

### 3.5 Local HTML web view

- `<webview>` tag in a dedicated sandbox partition (`persist:webview`).
- Loads `file://` paths only (path traversal guarded by main).
- Selecting text inside the webview surfaces the same inline translate popup as elsewhere.

### 3.6 Mini-translate (inline + Quick Translate)

- **Inline overlay**: when the user selects text in any text-bearing surface (Preview, Source, WebView), a small floating popup shows the Vietnamese translation. Actions: **Copy**, **Pin to history**.
- **Quick Translate panel**: a textarea in the left sidebar — paste, click Dịch, get the result.
- Both surfaces share the same `translate:block` IPC and the same caching path.

### 3.7 Learning History (right column)

- Dedicated right-hand panel listing items added by inline or Quick Translate actions.
- Each item shows: timestamp, origin badge (`inline` / `quick`), source text, translated text, star button, delete button.
- Search and filter (`all` / `inline` / `quick` / starred only).
- Virtual scroll. Items expand on click for full text.
- Duplicate guard: same `sourceText` within 60 s on top of the list is skipped.

### 3.8 Settings

- Active provider, fallback chain, per-provider configuration (API keys, model id, base URL, gateway URL).
- API keys stored via Electron `safeStorage`.
- "Test connection" button per provider.
- Theme (light / dark / system), editor font size, target language (default `vi`).

## 4. Architecture

### 4.1 Process model

```
┌─────────────────────────────────────────────────────────┐
│ Main Process (Node.js)                                  │
│  ├─ FileService        — fs read/write + chokidar watch  │
│  ├─ TranslationService — orchestrator, block pipeline    │
│  ├─ ProviderRegistry   — Gemini / Ollama / CF Gateway    │
│  ├─ CacheService       — SQLite, paragraph-level         │
│  ├─ HistoryService     — SQLite, learning history        │
│  └─ SettingsStore      — electron-store + safeStorage    │
└─────────────────────────────────────────────────────────┘
              ▲  IPC (typed, validated by zod)
              ▼
┌─────────────────────────────────────────────────────────┐
│ Renderer Process (React + TS)                           │
│  ├─ Sidebar (left)     — FileTree + QuickTranslatePanel  │
│  ├─ Tabs area (middle) — Source / Preview / Translation /│
│  │                       WebView                         │
│  ├─ Learning History (right) — collapsible               │
│  └─ InlineTranslatePopup — global overlay                │
└─────────────────────────────────────────────────────────┘
```

### 4.2 Layout

```
┌────────────┬──────────────────────┬────────────┐
│ Sidebar    │ Tabs area            │ Learning   │
│ (left)     │                      │ History    │
│            │ ┌──────────────────┐ │ (right)    │
│ FileTree   │ │ Tab: foo.md      │ │            │
│            │ ├──────────────────┤ │ ┌────────┐ │
│ ────────   │ │ Source │ Prev   │ │ │ Item 1 │ │
│ Quick      │ │ Trans  │ Web    │ │ │ raw    │ │
│ Translate  │ ├──────────────────┤ │ │ dịch   │ │
│ panel      │ │                  │ │ └────────┘ │
│            │ │   content        │ │            │
└────────────┴──────────────────────┴────────────┘
```

Both side columns are collapsible.

## 5. Components

### 5.1 Main process

- **FileService** (`src/main/services/file.ts`)
  - `listFiles(rootPath)`, `readFile(path)`, `writeFile(path, content)`
  - `watchDirectory(rootPath, onChange)` — emits `file:changed` (debounced 250 ms)
  - Validates that paths stay inside the selected root.

- **ProviderRegistry** (`src/main/services/providers/`)
  - Interface:
    ```ts
    interface TranslationProvider {
      id: string;
      modelId: string;
      translate(text: string, targetLang: string, opts?: TranslateOpts): AsyncIterable<string>;
      testConnection(): Promise<{ ok: boolean; message?: string }>;
    }
    ```
  - Implementations: `GeminiProvider`, `OllamaProvider`, `CloudflareGatewayProvider`.
  - Registry selects active provider and an ordered fallback chain from settings.

- **CacheService** (`src/main/services/cache.ts`)
  - Sync better-sqlite3 wrapper.
  - Schema:
    ```sql
    CREATE TABLE translations (
      key TEXT PRIMARY KEY,
      source_text TEXT NOT NULL,
      translated_text TEXT NOT NULL,
      target_lang TEXT NOT NULL,
      model_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      hit_count INTEGER DEFAULT 0
    );
    CREATE INDEX idx_lang_model ON translations(target_lang, model_id);
    ```
  - API: `get(key)`, `put(key, value)`, `stats()`.
  - DB file: `app.getPath('userData')/cache.db`.

- **HistoryService** (`src/main/services/history.ts`)
  - Same DB file, separate table:
    ```sql
    CREATE TABLE learning_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_text TEXT NOT NULL,
      translated_text TEXT NOT NULL,
      target_lang TEXT NOT NULL,
      origin TEXT NOT NULL,           -- 'inline' | 'quick'
      source_context TEXT,
      starred INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX idx_history_created ON learning_history(created_at DESC);
    CREATE INDEX idx_history_starred ON learning_history(starred, created_at DESC);
    ```
  - API: `add`, `list`, `toggleStar`, `delete`, `clear`.
  - Auto-prune unstarred items above N = 5000.
  - 60 s duplicate guard against the most recent item.

- **TranslationService** (`src/main/services/translation.ts`)
  - Orchestrates the block pipeline (see Data Flow).
  - Concurrency-limited queue (default 3 in-flight requests) with per-provider rate limiting.
  - Emits streaming events to renderer.

- **SettingsStore** (`src/main/services/settings.ts`)
  - electron-store schema validated by zod.
  - API keys encrypted with `safeStorage.encryptString`.

### 5.2 Renderer (React)

- `App.tsx` — root layout, theme provider, three-column grid.
- `Sidebar/FileTree.tsx` — `rc-tree` or `react-arborist`.
- `Sidebar/QuickTranslatePanel.tsx`.
- `TabBar/Tabs.tsx`.
- `TabContent/SourceView.tsx` — Monaco wrapper.
- `TabContent/PreviewView.tsx` — markdown-it + lazy Shiki + lazy Mermaid.
- `TabContent/TranslationView.tsx` — side-by-side, per-block badges, retry button.
- `TabContent/WebView.tsx` — sandboxed `<webview>`.
- `InlineTranslatePopup/` — positioned overlay, `selectionchange` listener (250 ms debounce).
- `LearningHistory/LearningHistoryPanel.tsx` + `HistoryItem.tsx` — virtual list, filters.
- `Settings/` — provider config UI.
- `hooks/`: `useIpc`, `useTranslationStream`, `useFileTree`.
- `stores/` (zustand): `tabs`, `settings`, `history`.

### 5.3 IPC contract

```ts
// renderer → main (invoke)
'file:list'           { root: string }                            → FileNode[]
'file:read'           { path: string }                            → { content: string }
'file:write'          { path: string; content: string }           → { ok: true }
'translate:block'     { text: string; targetLang: string }        → { text: string; fromCache: boolean }
'translate:document'  { docId: string; blocks: Block[] }          → { ok: true }   // streams via events
'history:add'         { sourceText; translatedText; targetLang; origin; sourceContext? } → { id: number }
'history:list'        { limit; offset; filter; search }           → HistoryItem[]
'history:star'        { id: number }                              → { ok: true }
'history:delete'      { id: number }                              → { ok: true }
'settings:get'        {}                                          → Settings
'settings:set'        Partial<Settings>                           → Settings
'provider:test'       { providerId: string }                      → { ok: boolean; message?: string }
'cache:stats'         {}                                          → { count: number; sizeBytes: number; hitRate: number }

// main → renderer (events)
'translate:chunk'     { docId; blockId; deltaText }
'translate:done'      { docId; blockId; fullText; fromCache }
'translate:error'     { docId; blockId; code; message }
'file:changed'        { path }
'history:added'       { item: HistoryItem }
```

All payloads validated with zod at the IPC boundary.

## 6. Data Flow

### 6.1 Open and translate a markdown file

1. User clicks a file → `ipc.invoke('file:read', { path })` → tab opens on Source.
2. User switches to Translation tab → renderer parses markdown into ordered blocks (same logic as main, to keep `blockId` aligned).
3. `ipc.invoke('translate:document', { docId, blocks })` kicks off the pipeline.
4. For each block: skip if code/mermaid; otherwise compute key, cache lookup.
   - Hit → emit `translate:done { fromCache: true }`.
   - Miss → enqueue to the provider queue.
5. Provider produces an `AsyncIterable<string>`; each chunk → `translate:chunk` event.
6. On completion: `CacheService.put(key, fullText)` + `translate:done { fromCache: false }`.

### 6.2 Inline translate (Flow B)

1. User selects text → debounced 250 ms → popup opens with spinner.
2. `ipc.invoke('translate:block', { text, targetLang: 'vi' })`.
3. Result rendered in popup with Copy / Pin actions.
4. In parallel: `ipc.invoke('history:add', { sourceText, translatedText, origin: 'inline', sourceContext })`.
5. Main emits `history:added` → right column prepends item.

### 6.3 Quick Translate panel (Flow C)

1. User pastes text → clicks Dịch.
2. `ipc.invoke('translate:block', …)` → result shown in panel.
3. Parallel `history:add` with `origin: 'quick'` and `sourceContext: null`.

### 6.4 Edit and re-translate

1. Save in Source → `file:write`.
2. Watcher emits `file:changed` (debounced).
3. Renderer re-parses blocks; diff against the previous list:
   - Unchanged block → keep translation (cache still valid because the key is text-derived).
   - Changed block → new key → cache miss → re-translate only that block.

### 6.5 Local HTML view

1. User clicks `.html` file → tab opens in WebView mode.
2. `<webview src="file:///…">` renders the page.
3. Selection inside the webview → preload script forwards selection to renderer → same inline popup.

### 6.6 Invariants

- Cache key depends only on `(text, targetLang, modelId)`. Changing prompt templates means bumping a virtual `modelId` segment to invalidate.
- Block-level granularity: editing one of N blocks results in exactly one API call.
- Streaming UX: partial output is visible immediately; only complete output is cached.

## 7. Error Handling

### 7.1 Provider configuration

```ts
{
  activeProviderId: 'cloudflare-gemini',
  fallbackChain: ['cloudflare-gemini', 'ollama-local'],
  providers: {
    'cloudflare-gemini': {
      type: 'cloudflare-gateway',
      gatewayUrl: 'https://gateway.ai.cloudflare.com/v1/<account>/<gw>/google-ai-studio',
      apiKey: '<safeStorage>',
      model: 'gemini-2.5-flash',
      timeoutMs: 30000,
    },
    'gemini-direct': { type: 'gemini', apiKey: '<safeStorage>', model: 'gemini-2.5-flash' },
    'ollama-local':  { type: 'ollama', baseUrl: 'http://localhost:11434', model: 'qwen2.5:7b' }
  }
}
```

### 7.2 Error taxonomy

| Code | Source | Handling |
|---|---|---|
| `NETWORK` | timeout / DNS / ECONNREFUSED | Exponential backoff 250 ms → 1 s → 4 s, max 3 retries |
| `RATE_LIMIT` | HTTP 429 | Honor `Retry-After`; one retry then fallover |
| `AUTH` | HTTP 401 / 403 | No retry; show "check API key" hint |
| `QUOTA` | provider-specific | Switch to next provider in fallback chain; toast |
| `INVALID_RESPONSE` | parse fail / empty | One retry, then error |
| `PROVIDER_UNAVAILABLE` | Ollama down / gateway down | Failover |
| `CACHE` | SQLite locked / disk full | Log + skip cache; still translate |
| `FILE` | ENOENT / EACCES | Modal; never crash |

```ts
class TranslationError extends Error {
  constructor(
    public code: 'NETWORK' | 'RATE_LIMIT' | 'AUTH' | 'QUOTA' | 'INVALID_RESPONSE' | 'PROVIDER_UNAVAILABLE' | 'CACHE' | 'FILE',
    public providerId: string,
    public retryable: boolean,
    message: string,
    public cause?: Error
  ) { super(message); }
}
```

### 7.3 Retry & failover policy (block-level)

```
translateBlock(text):
  for providerId in [active, ...fallbackChain]:
    for attempt in 1..maxRetries(providerId):
      try: return await provider.translate(text)
      catch err:
        if !err.retryable || err.code == 'AUTH': break
        await sleep(backoff(attempt))
    // try next provider
  throw AllProvidersFailedError
```

Failover happens at the **block** level — a single failed block does not abort the document.

### 7.4 User-facing error UX

- TranslationView: failed block shows a ⚠ icon and a Retry button.
- Toast on failover: "Đã chuyển sang Ollama do Gemini gặp lỗi."
- InlineTranslatePopup: "Không dịch được" with a Retry button.
- Settings: per-provider Test Connection.

### 7.5 Streaming interruptions

- Partial output is preserved; block status = `partial`; Resume re-sends from the beginning.
- Cache is written only on full completion.

### 7.6 Security

- `contextIsolation: true`, `nodeIntegration: false`.
- API keys via `safeStorage`.
- `<webview>` sandboxed, separate session partition, `nodeintegration` off.
- Strict CSP: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'`. All network I/O originates from main.
- File access validated to stay inside the user-selected root (path traversal).
- Telemetry off by default; no silent auto-update.

### 7.7 Logging

- `electron-log` → `userData/logs/main.log`. INFO by default, DEBUG when `DOCVI_DEBUG=1`.
- Log metadata only (blockId, providerId, latencyMs, cacheHit, errorCode) — never the translated text.
- Rotation: 5 MB × 5 files.

### 7.8 Graceful degradation

- DB init failure → app runs in no-cache mode with a warning toast.
- All providers fail → viewer-only mode (Source/Preview/WebView still work); Translation tab shows a banner.
- Mermaid lazy import failure → fall back to a raw code block.

## 8. Testing Strategy

### 8.1 Unit (vitest)

| Module | Focus |
|---|---|
| `markdown-blocks` | Boundary correctness; stable blockId; code/mermaid blocks intact |
| `cache` | put/get round-trip; LRU; concurrent access |
| `translation` orchestrator | Cache hit short-circuit; failover; idempotent retry |
| `providers/*` | Mocked fetch; request shape; response parsing; 401/429/5xx |
| `history` | Duplicate guard; pruning; star filter |
| `errors` | TranslationError survives IPC serialization |

Provider tests use MSW. No real API calls in unit tests.

### 8.2 Integration (vitest)

| Test | Verifies |
|---|---|
| Full pipeline with mocked provider | 10 blocks → 6 cached + 4 fresh; 4 new cache rows |
| Failover | Provider A 429 → B succeeds; history shows provider B |
| File watcher | Edit → debounce → re-translate only changed block |

In-memory SQLite for isolation.

### 8.3 E2E (Playwright + Electron)

| Flow | Steps |
|---|---|
| Open & translate | Launch → open fixture repo → README.md → Translation tab → VN text appears |
| Inline translate | Open file → select in Preview → popup → Pin → History has item |
| Quick translate | Paste → Dịch → result + History entry |
| WebView | Open `.html` → renders → select → popup appears |
| Settings | Switch provider → translate → uses new provider |

Local mock HTTP server provides deterministic provider responses.

### 8.4 Coverage targets

- Main services ≥ 80%.
- Renderer components ≥ 60%.
- E2E covers the five golden flows.

### 8.5 CI

GitHub Actions, matrix `ubuntu-latest` / `macos-latest` / `windows-latest`. Steps: install → lint → typecheck → unit + integration → build → E2E (ubuntu only). `electron-builder` produces installers per OS and uploads artifacts.

### 8.6 Performance budget

| Metric | Target |
|---|---|
| Cold start (window ready) | < 1.5 s |
| Memory idle | < 200 MB |
| Memory with 5 tabs / 1000 blocks | < 500 MB |
| Markdown render (500 blocks) | < 300 ms |
| Cache hit latency | < 5 ms |
| Renderer bundle (gzipped) | < 5 MB |

Measured with `electron --inspect` + Performance API; recorded in a per-release perf log.

## 9. Project Structure

```
docvi/
├── package.json
├── electron-builder.yml
├── tsconfig.json
├── vite.config.ts
├── .eslintrc.cjs
├── docs/
│   └── superpowers/specs/2026-06-20-docvi-design.md
├── src/
│   ├── main/
│   │   ├── index.ts
│   │   ├── ipc/
│   │   │   ├── router.ts
│   │   │   ├── handlers/{file,translate,history,settings}.ts
│   │   │   └── schema.ts
│   │   ├── services/
│   │   │   ├── file.ts
│   │   │   ├── cache.ts
│   │   │   ├── history.ts
│   │   │   ├── settings.ts
│   │   │   ├── translation.ts
│   │   │   ├── markdown-blocks.ts
│   │   │   └── providers/
│   │   │       ├── types.ts
│   │   │       ├── registry.ts
│   │   │       ├── gemini.ts
│   │   │       ├── ollama.ts
│   │   │       └── cloudflare-gateway.ts
│   │   ├── db/
│   │   │   ├── connection.ts
│   │   │   └── migrations/{001_init.sql,002_history.sql}
│   │   └── util/{logger,errors,safe-storage}.ts
│   ├── preload/
│   │   └── index.ts
│   ├── shared/
│   │   ├── ipc-types.ts
│   │   ├── block-types.ts
│   │   └── settings-types.ts
│   └── renderer/
│       ├── index.html
│       ├── main.tsx
│       ├── App.tsx
│       ├── theme.ts
│       ├── components/
│       │   ├── Sidebar/{FileTree,QuickTranslatePanel}.tsx
│       │   ├── TabBar/
│       │   ├── TabContent/{SourceView,PreviewView,TranslationView,WebView}.tsx
│       │   ├── InlineTranslatePopup/
│       │   ├── LearningHistory/{LearningHistoryPanel,HistoryItem}.tsx
│       │   └── Settings/
│       ├── hooks/{useIpc,useTranslationStream,useFileTree}.ts
│       ├── stores/{tabs,settings,history}.ts
│       └── lib/{markdown,mermaid-lazy,shiki-lazy}.ts
├── tests/
│   ├── unit/
│   │   ├── main/
│   │   │   ├── cache.test.ts
│   │   │   ├── markdown-blocks.test.ts
│   │   │   ├── translation.test.ts
│   │   │   └── providers/{gemini,ollama}.test.ts
│   │   └── renderer/components/
│   └── e2e/
│       ├── fixtures/sample-repo/
│       └── flows/{open-and-translate,inline-translate,learning-history}.spec.ts
└── scripts/
    ├── dev.ts
    └── build.ts
```

## 10. Development workflow

```bash
npm run dev         # vite renderer + tsc main + electron, concurrent
npm run test        # vitest (unit + integration)
npm run test:e2e    # playwright
npm run typecheck
npm run lint
npm run build       # production build
npm run package     # electron-builder
```

## 11. Open questions / future work

- Export Learning History to Anki deck (CSV/TSV) — likely v1.1.
- Per-language packs lazily downloaded on demand (Shiki) instead of bundling all.
- Token cost estimation per document before translating.
- Optional translation of code comments — needs language-specific parsing (out of scope v1).
