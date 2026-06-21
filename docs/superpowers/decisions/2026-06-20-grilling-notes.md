# docvi — Design grilling decisions

**Date:** 2026-06-20
**Source:** `/grill-me` session against `docs/superpowers/specs/2026-06-20-docvi-design.md`
**Status:** Decisions locked through 26 grilling rounds, used as reference when writing plans + code.
**Owner:** noland.pham@gmail.com

This document does NOT replace the spec — the spec remains the design overview. This file records decisions that fill gaps / refine the spec, following the decision-tree dependency order.

> **Note on UI strings:** Vietnamese strings shown in quotes (e.g., `"Chưa có folder"`) are the literal user-facing copy the app should ship with. They are intentionally kept in Vietnamese because the product targets Vietnamese readers (see CLAUDE.md). English glosses are added inline where helpful.

---

## 1. Architecture

### 1.1 Markdown parser location → **Main process only**

- `src/main/services/markdown-blocks.ts` is the single source of truth.
- The renderer requests `Block[]` via IPC every time it switches to the Translation tab (accept 1 round-trip before render).
- Consequence: must have an IPC `markdown:parse { content } → Block[]` (or fold it into `translate:document`).

### 1.2 `blockId` = `sha256(text)`

- Block order is NOT encoded in the id — kept in main-process memory: `Map<docId, blockId[]>`.
- Positive side effect: two blocks with identical text (e.g., two `---` lines, two empty paragraphs) share an id → share one translation → UI updates both in parallel.
- Cache key = `sha256(text + targetLang + modelId)` (per spec), separate from blockId.

### 1.3 Cache versioning: stale-while-revalidate

- Cache is never invalidated. Each new release (new model / new system prompt) writes a new version side-by-side with the old.
- Schema adds a `version` column to the `translations` table.
- Lookup: return the highest available version → UI renders IMMEDIATELY with a background marker (e.g., yellow tint) flagging "stale version" → simultaneously kick off translate with the current version → new result streams in, replaces the old, marker removed.
- Composite cache key: `(text, targetLang, modelId, version)`. There may be multiple rows for the same `(text, lang, model)`.

### 1.4 Cache eviction → **Never delete**

- Schema is designed cloud-sync-friendly from day one:
  - Primary key is text-derived (sha256) → idempotent merge across devices.
  - Avoid `AUTOINCREMENT INTEGER` as PK in the cache table (history keeps it because it is local-only).
  - Add a `synced_at INTEGER NULL` column up-front in the first migration.
  - Append-only by logic: never `UPDATE`, only `INSERT`.
- Hard UX cap: cache > 1 GB → toast "Cache is growing large; consider enabling cloud sync (coming soon)". No auto-delete.

---

## 2. Translation pipeline

### 2.1 Unified pipeline for every translation flow

- Drop IPC `translate:block`. Only `translate:document` exists.
- Inline popup + Quick Translate generate a virtual `popupId` (analogous to `docId`) — each is a "document" with one block.
- The renderer receives `translate:chunk` / `translate:done` identically for every surface.
- Cache hit → `translate:done` returns immediately with `fromCache: true`.

### 2.2 Queue: 3 slots per-provider, 2 lanes

- Concurrency limit = 3 in-flight per-provider (not per-doc, not global).
- Two priority lanes:
  - **`interactive`**: inline popup + Quick Translate.
  - **`background`**: document blocks.
- The tick picker prefers `interactive` first.
- To prevent starvation: always reserve 1 slot for `background` (interactive caps at 2 slots).
- Rate-limit per-provider separately (token bucket) — respects the real API quota.

### 2.3 Cancellation policy

| Event | Behavior |
|---|---|
| **Close tab** | Cancel immediately. In-flight requests stop. Half-done block is discarded, NOT written to cache. Already-completed blocks remain in cache. |
| **Switch to another tab (without closing)** | Continue translating in background but with a budget = **10 fresh translations** more, then pause. Cache hits do NOT count against the budget. Switch back → reset budget = unlimited, resume. |
| **App quit** | Cancel everything. OS kills the process, in-flight requests die naturally. Already-completed blocks remain in cache. No graceful drain needed. |

Implementation: per-doc state `{ status: 'active' | 'background', budgetRemaining: number }`. Each `translate:document` has an `AbortController`; closing the tab → `abort()`.

### 2.4 Settings hot-reload mid-translation → apply immediately, no snapshot

- Internal scope, user is themselves → skip snapshot complexity.
- Switch provider/model mid-flight → the next block in the queue uses the new config. The in-flight block runs to completion with the old one.
- Accept that the same doc may end up with mixed voice from two models.

### 2.5 Auto-translate on doc open

- Open a doc → the Translation tab automatically kicks off the pipeline. No "Translate" button.
- Rule: whether translation runs depends on whether the tab is currently rendered (mounted).
- Re-open a partially-translated file → parse → cache lookup → already-translated blocks appear instantly, untranslated blocks resume from where they were cut off (natural cache mechanism, no separate state needed).

---

## 3. Provider + prompt

### 3.1 Prompt strategy

- **Fixed system prompt** (no context window, no document-level glossary).
- **No block chunking** even for large blocks. Send the whole block; accept possible truncation when output token limit is exceeded (internal user is aware).
- Inline elements: **mask strategy** — code spans become `[[C1]]`, URLs become `[[U1]]`, the prompt instructs the AI not to translate content inside `[[…]]`. Bold/italic/strikethrough are sent raw (`**`, `*`, `~~`).

### 3.2 Output guardrail → **Skip in v1**

- Trust the AI 100%. Whatever the output is gets cached.
- If quality problems show up later → enable the `output-guardrail` agent + the `translation-eval` skill (both already exist).

### 3.3 Block-type handling

| Type | Behavior |
|---|---|
| heading, paragraph, list-item, blockquote, footnote | Translate as paragraph |
| table | Translate each cell as a mini-block (each cell has its own cache key) |
| image | Translate alt text as a mini-block, keep the URL |
| code, mermaid | Passthrough, no translation |
| frontmatter, html_block, hr | Passthrough |

---

## 4. Workspace + file management

### 4.1 Multi-root workspace (VS Code style)

- Sidebar shows multiple top-level roots. "Add Folder to Workspace" to add one.
- Each tab is bound to one specific root.
- Settings: `workspaceRoots: string[]`.
- Path traversal validation: a file must reside inside ANY root (not a single root).

### 4.2 File watcher → **Watch only open files**

- `Map<filePath, FSWatcher>` in main. Open a tab → create a watcher. Close a tab → close the watcher.
- FileTree update: a manual Refresh button per root + auto-refresh when the user expands a folder.
- Avoid chokidar recursive on every root (RAM + FD expensive).

### 4.3 File watcher vs Monaco editor conflict (VS Code modal style)

- Track `lastKnownContent` (mtime + sha1) for each open file.
- File changed externally + buffer not dirty → silent reload.
- File changed externally + buffer dirty → modal "[Reload] [Keep edited version] [Compare diff]".
- File deleted externally → in-tab banner "[Close tab] [Save to recover]". Do NOT auto-close the tab.
- Translation running + file changed externally → finish translating against the old content, then modal "File changed, re-translate against the new content?".

---

## 5. UI / UX

### 5.1 Mandatory welcome wizard (first launch)

- 3 steps: Open Folder → Configure provider + API key → Test Connection.
- Cannot be skipped. Test Connection = send a real translation request ("Hello" → "Xin chào").
- Set `firstLaunchCompleted: true` in settings. Subsequent launches skip the wizard.
- If the user later clears the whole workspace → show empty state (do NOT re-trigger the wizard).

### 5.2 Session restore on app restart

| Saved | Not saved |
|---|---|
| workspace roots, tab list (path + viewMode + scrollY), activeTab, sidebar/history collapsed flags, sidebar width, theme, font, provider config | unsaved Monaco buffer (docvi is a viewer first, editing is secondary), Quick Translate input, inline popup state |

- No "You have unsaved files" modal on quit (because no buffer is saved).
- Persisted in `electron-store` under key `session: {...}`. Debounced write of 500 ms.

### 5.3 Translation-tab side-by-side alignment

- **Top-align both columns**. `row.height = max(source.height, translation.height)`.
- Standard CSS Grid with `display: grid; grid-template-columns: 1fr 1fr`.
- Both columns share the same scroll container → natural sync scroll, no JS needed.
- Code/mermaid block: both sides identical (passthrough).

### 5.4 WebView (local HTML) selection forwarding

- Mechanism: `webview.preload` script + `ipcRenderer.sendToHost`.
- Preload script inside the webview listens to `selectionchange` (debounced 250 ms) → sends `{ text, rect }` to the parent renderer via `sendToHost`.
- Parent renderer converts `rect` from webview-local → app-viewport coords, opens the inline popup.
- Webview partition: `''` (NOT persistent) — local HTML has no session/cookie to retain.
- CSP override: block external scripts in local HTML.

---

## 6. Streaming + IPC efficiency

### 6.1 Chunk batching → **Deferred**

- Question 20 pushed out. v1 starts with per-chunk IPC, optimize when a real perf issue surfaces.
- Reference options to revisit later: time-based (50 ms), size-based, RAF-based.

---

## 7. Phase 0 = 0.1 Spike (~1 week)

### 7.1 Scope FINAL (reverted to a true spike)

| Area | Decision |
|---|---|
| Provider | Cloudflare AI Gateway → Gemini only |
| API call | **Non-streaming** (`generateContent`, await the full JSON). No SSE. |
| View | Translation tab only, 2-column top-align |
| Entrypoint | **Hardcode** `TEST_FILE=/path/to/README.md` in `.env`. App launch → auto read + parse + translate. No "Open File" button. |
| Cache | In-memory `Map<key, string>` |
| Tab | One tab at a time |
| Settings | Hardcoded `.env`, no UI |
| Error handling | `alert()` + `console.error`. No retry, no classification, no per-block UI. |
| Folder structure | **C — minimal + commitment**: only create files that are actually used, but place them at their final spec §9 locations from day one (e.g., `src/main/services/providers/cloudflare-gateway.ts`). Do not create empty folders. |
| Out of 0.1, pushed to 0.2+ | Streaming SSE, file picker, per-block error UI, Retry button, cache persistence test, history, inline, Source/Preview/WebView, file watcher, multi-tab, multi-root, wizard, Settings UI, SQLite |

### 7.2 Done criteria (1–5 MUST)

| # | Criterion |
|---|---|
| 1 | `npm run dev` opens an Electron window |
| 2 | Window auto-loads the file from `TEST_FILE` env → switches to Translation view, 2-column layout |
| 3 | Left column shows the source markdown in correct block order |
| 4 | Right column shows the Vietnamese translation per block (no stream, one block at a time) when the pipeline completes |
| 5 | Code/mermaid blocks pass through, never sent to the AI |

Criteria 6 (cache persistence) and 7 (per-block error UX) push to 0.2.

### 7.3 Files needed for 0.1 (per spec §9)

```
docvi/
├── package.json
├── tsconfig.json
├── vite.config.ts (or electron.vite.config.ts)
├── .env (gitignored)
├── .env.example
├── src/
│   ├── main/
│   │   ├── index.ts                  ← main entry, creates BrowserWindow, reads TEST_FILE
│   │   ├── ipc/
│   │   │   └── handlers.ts           ← file + translate combined, will split in 0.2
│   │   └── services/
│   │       ├── file.ts               ← readFile only
│   │       ├── translation.ts        ← orchestrator + in-mem cache
│   │       ├── markdown-blocks.ts    ← parse
│   │       └── providers/
│   │           ├── types.ts          ← TranslationProvider interface
│   │           └── cloudflare-gateway.ts
│   ├── preload/
│   │   └── index.ts                  ← contextBridge exposes API
│   ├── shared/
│   │   ├── ipc-types.ts
│   │   └── block-types.ts
│   └── renderer/
│       ├── index.html
│       ├── main.tsx
│       ├── App.tsx
│       └── components/
│           └── TranslationView.tsx   ← 2-column, block-by-block
└── README.md
```

### 7.4 `.env.example`

```
CF_GATEWAY_URL=https://gateway.ai.cloudflare.com/v1/<account>/<gw>/google-ai-studio
GOOGLE_API_KEY=AIza...
MODEL=gemini-2.5-flash
TEST_FILE=/path/to/some/README.md
```

---

## 8. Open questions (to grill later)

Detailed decisions still pending — they do not block 0.1 but must be resolved before implementing the corresponding features:

- **History prune trigger** (every add when count > 5000? Background timer? Skip?)
- **Path traversal algorithm specifics** (path.resolve + startsWith with separator? Symlinks?)
- **Inline popup spam protection** (debounce? Dedup by text? Cap concurrent popups?)
- **IPC contract subset for 0.1 vs 0.2** (which channels exactly are needed when)
- **Final prompt-template wording** (draft already in Question 15, needs test/eval before locking)
- **Multi-root persistence shape** (recent workspaces? named workspaces? max roots?)
- **Markdown-it plugin set** (GFM, KaTeX, footnote, task-list… need concrete list)
- **Stream chunk batching strategy** (deferred from Question 20)
- **Streaming SSE parser library choice** when 0.2 starts (eventsource-parser? hand-rolled?)
- **Token estimate for Question 18 "smart auto-start"** if added later (deferred because 0.1 auto-starts unconditionally)

---

## 9. Cross-references

- Original spec: `docs/superpowers/specs/2026-06-20-docvi-design.md`
- All CLAUDE.md invariants still apply (cache key, block-level granularity, fire-and-forget history, never log content, etc.)

---

## 10. UI / UX detailed grilling (2026-06-21, Q1–Q14)

Follow-up grilling session after the 0.1 spike was running, focused on visual + interaction details for 0.2+. This section EXTENDS §5 (UI/UX) with per-component detail; it does NOT override §5.

### 10.1 Cross-cutting standards

- **Theme tokens**: CSS custom properties (`--bg-primary`, `--text-primary`, `--accent`, `--border`, `--text-muted`, etc.). Do NOT hardcode hex in components. Two themes (dark default + light), `prefers-color-scheme` real-time listener.
- **Icon strategy**: two parallel sets — Lucide outline icons for UI chrome (folder, search, plug, wifi-off, etc.); custom inline SVG for file extensions in the FileTree (~15 types: md, mdx, ts, tsx, js, json, yml, html, css, py, rs, go, sh, folder, fallback).
- **Animation specs**: 200 ms ease-out for width transitions, 150 ms snappy for popups/cards, 100 ms content fade during collapse, 250 ms slide for wizard steps.
- **Lib choices**:
  - Splitter: `react-resizable-panels` (Vercel, ~5 KB)
  - Shortcuts: `react-hotkeys-hook` (~3 KB, React-friendly, scope-able)
  - Virtual list (History): `react-window` (~10 KB)
  - Floating UI (inline popup, tooltip): `@floating-ui/react`
  - Icons: `lucide-react` (tree-shake)
- **Toast/banner system**: 4 severity levels (info `#3b82f6` / success `#10b981` / warning `#f59e0b` / error `#ef4444`); toast bottom-right 360 px wide, 4 s default, max 3 stacked, drop oldest; banner full-width at top of the affected pane, persistent until dismissed; modals ONLY for destructive confirms.

### 10.2 Per-question decisions

#### Q1 — Visual identity → **Bundle B (Dev-tool)**

- Dark default, light optional, theme toggle in Settings ("System / Dark / Light")
- Font chrome: SF Pro (macOS) / Segoe (Win) / native sans
- Font content: same as chrome (system sans), default font size 13 px
- Font code: JetBrains Mono / Fira Code
- Accent: blue `#3b82f6` (VS Code parallel)

#### Q2 — TabBar UX → **Bundle B (Lean VS Code)**

- Close button hover-only (X)
- Drag-to-reorder ✅, middle-click close ✅, pin ❌, "+" button ❌
- Overflow = horizontal scroll (no dropdown)
- Dirty `●` dot replaces X when the file is dirty (design-ready for Monaco 0.2+)
- Tab title = filename; duplicates → disambiguate as `README.md — projectA`
- Hover tooltip = full path
- Active tab: lighter background + 2 px accent border-top
- Right-click menu: Close / Close Others / Close All / Reveal in Finder / Copy Path

#### Q3 — Sidebar FileTree → **Bundle B (Lean VS Code)**

- Inline subset SVG icons (~15 file types), generic folder
- Hidden-files toggle in Settings only (default off)
- Inline filter substring match, top of tree, debounce 150 ms, Cmd+F focus
- **Preview tab on single-click + pin on double-click** (italic title for preview)
- Drag from tree → tab area = pin immediately (skip preview)
- Folders-first sort, case-insensitive
- Refresh button per root + auto-refresh on folder expand
- Right-click: Open / Reveal in Finder / Copy Path / Copy Relative Path / Refresh / Add Folder / Remove Folder (root only)
- ❌ Create/Rename/Delete (defer to 0.3+ when edit mode exists)
- ❌ Git status badges (defer to 0.4+)
- ❌ Multi-select (defer to 0.3+)
- ❌ Cmd+P palette (defer to 0.3+ — needs a full file-index service)
- Click a folder = expand/collapse only

#### Q4 — Learning History panel → **Bundle B (Hybrid expandable)**

- Compact 2-line row default (~32 px); click expands inline (~120 px) smooth 150 ms
- Star ⭐ always-visible on the LEADING edge (left of row)
- Copy + Delete buttons reveal on hover on the TRAILING edge
- Filter chips on top: `All` `★ Starred` `Inline` `Quick`
- Search box top, debounce 200 ms, substring, scope = both source + translation
- Group by date with sticky headers: `"HÔM NAY"` (Today) / `"HÔM QUA"` (Yesterday) / `"7 NGÀY QUA"` (Last 7 days) / `"CŨ HƠN"` (Older)
- Source context "from `README.md` block N" — clickable navigation (silent reopen if file is closed)
- Origin pill text "inline" / "quick" top-right
- Virtual scroll required (`react-window`) — prune > 5000
- Sort fixed newest-first (starred filtered via the chip)
- Delete → undo toast (5 s), no confirm dialog
- ❌ Edit translation (archive, not workspace)
- Empty-state action: text + `"Mở Quick Translate ↗"` (Open Quick Translate) link

#### Q5 — Quick Translate panel → **Bundle A (Manual stacked)**

- Location: collapsible section at the bottom of the sidebar (horizontal split with FileTree, default 70/30)
- Stacked vertical (source top, translated bottom)
- **Manual button + Cmd+Enter** (NO auto-debounce — cost / rate-limit safety)
- Char limit 500 (warn at 450, hard cap)
- Char counter top-right of input: `0 / 500`
- Auto-add to History silently (origin='quick')
- Star = explicit opt-in via a button in the output
- Output: plain text (render raw markdown without stripping)
- After translation, input keeps its text (explicit `"Xoá"` (Clear) button)
- Source language hardcoded `any` → target VI
- Concurrency: same queue, no priority for QT
- Two-step Escape behavior: with text → clear; empty → blur

#### Q6 — Translation column header → **Bundle B (Functional strip)**

- Strip 36 px sticky top, backdrop-blur when sticky
- Single full-width header (no per-column sub-headers)
- Label `"Source → Tiếng Việt"` (target hardcoded in v1, design-ready for a dropdown in 0.3+)
- Progress text `"12 / 20 blocks"` + 1 px accent progress bar under the strip
- Cache hit 100 % → instant fill + fade out 500 ms
- `"↻ Retry all errors (N)"` button, hidden when N = 0, retries only error blocks (skip-cache = right-click option per block)
- Provider indicator: muted text "via Gemini 2.5 Flash" + click → scroll to the provider section in Settings
- ❌ Cancel button (close tab = cancel)
- ❌ Force re-translate all (skip cache) in the strip — deferred to per-block right-click

#### Q7 — Per-block status UI → **Bundle B (Gutter icon + hover toolbar)**

- 14 px icon in the left gutter of the right column (24 px gutter width, outside content)
- Icons: ◌ pending / ◐ loading / ✓ done / ⇉ passthrough / ✕ error / ⚡ cache hit
- Color-only (no background tint on blocks)
- Streaming: blinking cursor `▊` at the end of the streamed text + ◐ rotating (RAF batched)
- Error: red icon + 1-line summary + chevron expand → full detail + Retry / More
- Block hover → floating toolbar top-right 32 px: `↻ Retry` `📋 Copy` `⋯ More`
- Right-click menu: Copy original / Copy translation / Retry / Force re-translate (skip cache, no warning) / Add to History
- Cache hit ⚡ purple (distinct from ✓ green fresh)
- Passthrough ⇉ muted + tooltip "code block — not translated"
- Hovering on one side highlights both columns `rgba(255,255,255,0.04)`
- Click block = select with a 2 px accent left border (Esc clears, does not persist across tab switches)
- Retry-success transition ✕ → ◐ → ✓ fade 200 ms
- Retry priority: prepend to queue

#### Q8 — Inline translate popup → **Bundle B (Button → Card)**

- Trigger: select text ≥ 2 chars → floating button "🇻🇳 VI" 28×28 px near the end of the selection → click → card expands
- Card 320 × max 360 px, vertical scroll if it overflows
- Header: source quoted (italic muted, truncate after 3 lines)
- Body: translation
- Footer actions: `📋 Copy` `★ Save` `↻ Retry` `✕ Close`
- Auto-add to History silently (consistent with QT)
- Auto-dismiss: click outside / Esc — NOT on scroll
- Keep the selection highlight while the popup is open
- Animation: scale 95 → 100 % + fade 150 ms, origin = anchor
- Loading: 3-line skeleton in body + `"⏳ Đang dịch..."` (Translating…) in the footer
- Position: above the selection, arrow points down; auto-flip if near the top of the viewport; auto-shift horizontally if it overflows the right edge (`@floating-ui`)
- WebView selection: convert webview-local rect → app-viewport coords via a utility `webviewToAppCoords(rect)` in `src/shared/`
- Allow translating inside code-block zones (user may want to translate comments)
- Single-popup invariant: selecting another span → close the old popup, open the new one immediately
- ❌ Edit translation (read-only)
- Long-selection cap: full translation request ≤ 2000 chars; beyond that → warn toast "Selection too long, only translating the first 2000 chars" + suggest Quick Translate / Translation tab
- Shortcut: `⌘⇧K` force-translate selection / word at cursor (refined from `⌘⇧T` to avoid the reopen-tab conflict)

#### Q9 — Settings page → **Bundle A (Modal overlay)**

- Centered modal 760 × 620 px, backdrop blur 8 px, Esc to dismiss
- Layout: 200 px left nav / 560 px right scrolling pane
- Auto-save on change (toast `"Đã lưu"` (Saved) 2 s); API key field saves **on blur** (not every keystroke)
- Inline error in 12 px red + ⚠ icon under the field
- API key UX: `type="password"` + 👁 reveal toggle (auto re-mask after 30 s) + paste trims whitespace + encrypted at rest via `safeStorage.encryptString`
- "Test Connection" button per provider → spinner → ✓/✕ toast with reason
  - Test = send "Hello", expect a non-empty response within 10 s
- Reset-section link in the footer + confirm dialog
- Provider fallback chain = drag-to-reorder list with a ☰ handle
- Access points: ⚙ gear icon at the bottom of the sidebar + `⌘,` + deep-link hash `#provider`
- Sections: General / Appearance / Workspace / Translation / Providers / Cache & History / Keyboard (read-only in v1) / About
- Setting changes apply IMMEDIATELY (no snapshot) — consistent with §2.4
- Workspace-root remove: confirm "X tabs are open. Close tabs + remove?" Cancel / Confirm
- Clear cache: confirm "This cannot be undone" Cancel / Clear
- Clear history: confirm + offer "Export first?" (placeholder, defer export to 0.3+)
- Theme System: real-time `prefers-color-scheme` listener
- Font-size apply scope: content only (markdown render), NOT the UI chrome
- ❌ Settings search bar (defer to 0.4+ as field count grows)

#### Q10 — Welcome wizard visual → **Bundle B (Full-screen + horizontal stepper)**

- Full-screen takeover, brand "docvi" + version + tagline top-center
- Horizontal labeled stepper: `1. Folder ─── 2. Provider ─── 3. Test` (active = filled accent dot, done = ✓, pending = outline)
- 5 screens: Welcome (step 0) → Folder → Provider+Key → Test → Complete (step 4)
- Welcome: tagline + `"Bắt đầu →"` (Start →) button
- Folder: file-picker dialog (auto-add parent if a file is chosen)
- Provider+Key: provider dropdown + conditional fields + `"Lấy ở đâu? ↗"` (Where to get this?) help links + optional AIG token
- Test: `"Gửi request test"` (Send test request) button → shows "Hello" → "Xin chào" output; success unlocks `"Hoàn tất →"` (Finish →)
- Complete: ✓ `"Sẵn sàng!"` (Ready!) 1.5 s auto-dismiss → app
- Step content max-width 480 px centered
- Navigation: `"← Quay lại"` (Back) `"Tiếp →"` (Next) bottom right
- Block Next with red inline error + disabled button state
- Slide horizontal 250 ms (next = left, back = right)
- Keep standard window frame (Cmd+Q stays safe)
- Stepper click navigates back only to completed steps (no skip forward)
- Test timeout 10 s, counter `"Đang gửi... (8s)"` (Sending… (8s)) after 5 s
- Test failure does not allow skip (Finish stays disabled); Cmd+Q quit → save wizard progress `wizardState: { step, folder, providerDraft }` in electron-store, resume on next launch
- Theme during first-launch wizard: follow OS
- Provider switch mid-flight: clear the old API key field
- Basic validation: non-empty + URL format (no vendor-specific regex)
- `firstLaunchCompleted: true` is set on Complete; later workspace loss → empty state (do NOT re-trigger the wizard, per decisions §5.1)

#### Q11 — Empty states → **Bundle B (Icon + text + CTA)**

- Style: Lucide outline icon 40 px + 16 px title + 13 px muted subtitle + 0–1 CTA
- Tone: neutral-warm Vietnamese (`"Chưa có..."` (There is no…))
- Max one CTA per state (primary button OR text link)
- Inline shortcut hint with `<kbd>` styling
- 200 ms fade entrance when the panel transitions to empty
- Dark/light theme auto via CSS tokens

| # | Where | Icon | Title | CTA |
|---|---|---|---|---|
| 1 | Sidebar — no workspace | Folder | `"Chưa có folder trong workspace"` (No folder in workspace) | `"+ Thêm folder"` (+ Add folder) button |
| 2 | Tab area — no tab | FileText | `"Chưa mở file nào"` (No file open) | `"Mở file..."` (Open file…) link + ⌘P hint |
| 3 | History empty | BookOpen | `"Chưa có lịch sử dịch"` (No translation history) | `"Mở Quick Translate ↗"` link |
| 4 | Sidebar filter no match | Search 32 px | `"Không tìm thấy file"` (No files found) | `"Xoá bộ lọc"` (Clear filter) link |
| 5 | History filter/search no match | Search 32 px | `"Không có kết quả"` (No results) | `"Xoá bộ lọc"` link |
| 6 | Translation tab — empty file | FileX | `"File trống"` (Empty file) | (no CTA) |
| 7 | Translation tab — no md content | FileQuestion | `"Không có nội dung để dịch"` (No content to translate) | `"Xem dưới dạng Source ↗"` (View as Source) link |
| 8 | Settings — no provider | Plug | `"Chưa cấu hình provider"` (No provider configured) | `"+ Thêm provider"` (+ Add provider) button |
| 9 | Network offline | WifiOff | `"Mất kết nối mạng"` (Network disconnected) | `"Kiểm tra lại"` (Check again) link |

Network offline = app-level banner top (32 px red accent, sticky), affects QT + inline popup as well. Auto-detect via `navigator.onLine` + event listeners.

Tab-area empty (#2) only shows when `tabs=[]` after session restore (decisions §5.2 locks activeTab restore).

#### Q12 — Loading & error states → **Bundle B (Standard)**

- **Splash 1.5 s** on startup: logo + version + 24 px spinner. No Esc skip. Solid background. After 5 s without ready → splash transitions to "Startup failed, check logs". Native `dialog.showErrorBox` for unrecoverable errors.
- **Shimmer skeleton** (gray gradient, 1.2 s loop) for file content + history list
- **Inline 14 px spinner** at the leading edge of buttons + label changes (`"Đang test..."` (Testing…))
- **1 px thin accent progress bar** in the Translation strip (Q6); 2 px inside long-running toasts
- **Toast**: bottom-right 360 px, max 3 stacked, 4 s default, drop oldest on overflow, ✕ to dismiss; group similar errors via dedup key `error.code + provider` → one toast "10 blocks failed rate limit" + "Details" → modal listing per-block errors
- **Banner**: full-width top of the affected pane, persistent until dismissed, stack vertically by severity (critical/error on top)
- **Inline error** (form): on-blur trigger (not on submit), 12 px red text + ⚠ icon
- **Modal**: ONLY for destructive confirms
- **4 severity colors**: info `#3b82f6` / success `#10b981` / warning `#f59e0b` / error `#ef4444` (critical deferred to 0.4+)
- **Retry pattern**: `"↻ Thử lại"` (Retry) button in the same position (trailing) inside toast/banner/inline; re-executes the same action with the same params; cap 3 manual retries in 30 s
- **Error detail modal**: click `"Chi tiết"` (Details) → full code / stack / message + 📋 Copy button; do NOT auto-send (defer opt-in to 0.4+)
- **Cancel button inside loading**: only for document translate (close tab = cancel per §2.3); short actions (Test 10 s) have no cancel
- **Persistent vs transient rule**: state still true after 5 s → banner; otherwise → toast

#### Q13 — Keyboard shortcuts → **Bundle B (VS Code-aligned standard)**

| Shortcut (macOS) | Win/Linux | Action |
|---|---|---|
| `⌘,` | `Ctrl+,` | Settings |
| `⌘/` | `Ctrl+/` | Show shortcuts help modal |
| `⌘B` | `Ctrl+B` | Toggle Sidebar |
| `⌘J` | `Ctrl+J` | Toggle Learning History |
| `⌘O` | `Ctrl+O` | Open folder → Add to Workspace |
| `⌘W` | `Ctrl+W` | Close current tab |
| `⌘⇧T` | `Ctrl+Shift+T` | Reopen recently closed tab (LIFO stack of 10, not persisted) |
| `⌘1`..`⌘9` | `Ctrl+1..9` | Jump to tab N |
| `⌘⌥←/→` | `Ctrl+Alt+←/→` | Prev / Next tab |
| `⌘F` | `Ctrl+F` | Find in current view |
| `⌘R` | `Ctrl+R` | Reload current tab from disk |
| `⌘⇧R` | `Ctrl+Shift+R` | Hard reload (skip cache, re-translate) |
| `⌘⇧L` | `Ctrl+Shift+L` | Focus Quick Translate input |
| `⌘⇧K` | `Ctrl+Shift+K` | Force-translate selection / word at cursor |
| `Esc` | `Esc` | Close inline popup if open |
| `⌘⇧Left/Right` | `Ctrl+Shift+Left/Right` | Resize active panel ±50 px (when the handle is Tab-focused) |
| `⌘⌥I` | `Ctrl+Shift+I` | Toggle DevTools (dev only) |
| `⌘P` | `Ctrl+P` | Placeholder — toast "Coming in 0.3+" (Quick Open file) |
| `⌘⇧P` | `Ctrl+Shift+P` | Placeholder — toast "Coming in 0.4+" (Command Palette) |

- Library: `react-hotkeys-hook` (scope-able per focus context)
- View-mode switching: UI button only in v1 (defer shortcut to 0.3+ via the `Cmd+K` leader sequence)
- Cmd+K leader sequence: defer to 0.3+
- Customization UI: defer to 0.4+ (Settings → Keyboard section is read-only in v1)
- Help overlay (`⌘/`): modal with a categorized list + search bar
- Modal/popup state: Welcome wizard allows only Esc + Cmd+Q; Settings disables layout shortcuts (Cmd+B/J) so layout doesn't change while configuring; inline popup closes on Esc
- macOS-native shortcuts (Cmd+H, Cmd+M, Cmd+Q) are handled by Electron — do not register them ourselves
- Force-translate (`⌘⇧K`) with no selection: use the word at the cursor; if absent → no-op + toast hint

#### Q14 — Responsive / resize / splitter → **Bundle B (Resizable + animated)**

- Library: `react-resizable-panels`
- Sidebar: default 280 px, min 200, max 480
- History: default 320 px, min 240, max 480
- Tab area: min 480 px
- Window min size: 800×500 (unchanged from current code)
- Resize handle: 4 px hit area, 1 px visible `var(--border)` line, hover after 200 ms delay → 2 px accent, cursor `col-resize` / `row-resize`
- 200 ms ease-out width animation + 100 ms content opacity fade on collapse/expand
- Snap-to-collapse: drag < 80 px → snap collapse; > 100 px → snap open (hysteresis)
- Double-click handle = toggle collapse/expand to default width (tooltip "Double-click to reset")
- Collapsed panel: 32 px bar with an expand icon (do NOT hide completely)
- Auto-collapse when window is small: < 1000 px → collapse history; < 760 px → also collapse sidebar. Do NOT auto-expand when the window grows again (preserve user intent).
- Internal sidebar split (FileTree / QT): 4 px horizontal handle, FileTree min 200 px, QT default 30 %, QT collapse → 32 px header `▸ Quick Translate`
- Keyboard resize: Tab to focus handle → `⌘⇧Left/Right` ±50 px
- Session persist (electron-store, 500 ms debounced write) — extends decisions §5.2:
  - `sidebarWidth`, `sidebarCollapsed`
  - `historyWidth`, `historyCollapsed`
  - `qtCollapsed`, `qtHeightRatio` (0–1)
  - `windowBounds: { x, y, width, height }` — validate against the current display; multi-monitor off-screen detection → re-center to the primary display
- History panel position fixed on the right in v1 (defer reorder to 0.4+)
- No reflow debounce when resizing the translation column (modern browsers handle it OK)
- ❌ Drag column reorder (defer to 0.4+)
- ❌ Content zoom Cmd+/- (defer to 0.4+, font-size in Settings is enough)
- ❌ Tab detach to floating window (defer to 0.5+)
- ❌ Frameless option (defer to 0.4+)

### 10.3 Deferred items consolidated from Q1–Q14

| Item | Defer to | Reason |
|---|---|---|
| Cmd+P Quick Open file | 0.3+ | Needs a full file-index service + ranking |
| Cmd+Shift+P Command Palette | 0.4+ | Needs an action registry |
| Cmd+K leader sequence | 0.3+ | State machine + visual indicator + ~2 dev days |
| View-mode shortcut (Cmd+K S/P/T/W) | 0.3+ | Depends on Cmd+K leader |
| Customizable shortcuts UI | 0.4+ | Conflict detection + JSON persist + UI |
| Settings search bar | 0.4+ | When field count grows |
| Git status badges in FileTree | 0.4+ | `simple-git` integration + invalidation |
| FileTree multi-select | 0.3+ | When bulk ops exist |
| FileTree Create / Rename / Delete | 0.3+ | When edit mode exists |
| Full `vscode-icons` library | — | Skip — subset SVG is sufficient |
| History export | 0.3+ | Placeholder button in v1 |
| Edit translation in History | 0.4+ | Archive principle |
| Provider switch in-place (mid-translation) | — | Skip — footgun |
| Quick Translate auto-debounce | 0.3+ | Once cache + rate limiter are mature |
| Quick Translate slide-over fullsize | 0.3+ | Cmd+Shift+T trigger |
| Inline-popup edit translation | 0.4+ | Defer edit features |
| Auto-send error report | 0.4+ | Privacy + consent UI |
| Critical severity color | 0.4+ | Overkill in v1 |
| Drag column reorder | 0.4+ | Low ROI |
| Content zoom Cmd+/- | 0.4+ | Font size in Settings is enough |
| Tab detach to floating window | 0.5+ | Complex IPC routing |
| Frameless window option | 0.4+ | Power-user feature |
| Shake animation on form error | — | Skip — accessibility issue |
| Force re-translate all (skip cache) in Translation strip | 0.3+ | Per-block right-click is enough |
| Mid-translation provider switch UI | — | Skip — footgun |
| Welcome wizard cancel/skip | — | Skip — decisions §5.1 mandatory |

### 10.4 Cross-references

- §5.1 Mandatory welcome wizard ↔ §10.2 Q10 (visual refinement)
- §5.2 Session restore ↔ §10.2 Q14 (extend session keys)
- §5.3 Translation 2-col top-align ↔ §10.2 Q6, Q7 (header + per-block)
- §5.4 WebView selection forwarding ↔ §10.2 Q8 (coord conversion utility)
- §2.3 Tab close/switch behavior ↔ §10.2 Q6 (no cancel button in strip)
- §2.4 Settings hot-reload ↔ §10.2 Q9 (apply immediately, no snapshot)
- §4.1 Multi-root workspace ↔ §10.2 Q3 (FileTree per-root refresh) + §10.2 Q9 (workspace section in Settings)
- §3.1 popupId architecture ↔ §10.2 Q8 (single-popup invariant)
