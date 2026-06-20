---
name: perf-budget-check
description: Measure docvi runtime against the performance budgets in spec §8.6 (cold start, idle memory, memory under load, markdown render time, cache hit latency, renderer bundle size). Use before each release and after any PR that may affect performance (lazy-load boundaries, new dependencies, render-path changes).
---

# perf-budget-check

Measure each metric defined in `docs/superpowers/specs/2026-06-20-docvi-design.md` §8.6 against its target. Report pass/fail per metric.

## Targets (copy from spec §8.6)

| Metric | Target |
|---|---|
| Cold start (window ready) | < 1.5 s |
| Memory idle | < 200 MB |
| Memory with 5 tabs / 1000 blocks | < 500 MB |
| Markdown render (500 blocks) | < 300 ms |
| Cache hit latency | < 5 ms |
| Renderer bundle (gzipped) | < 5 MB |

## Procedure

Run the checks in this order. Each writes a line to a markdown report at `docs/perf-reports/<YYYY-MM-DD>-<git-short-sha>.md`.

### 1. Renderer bundle size (cheapest — run first)

```bash
npm run build
find dist/renderer -name '*.js' -exec sh -c 'gzip -c "$1" | wc -c' _ {} \; \
  | awk '{s+=$1} END {printf "%.2f MB\n", s/1024/1024}'
```

Compare to 5 MB. PASS if under.

### 2. Cold start

```bash
npm run build
# Launch with a marker that fires when first window is "ready-to-show"
ELECTRON_PERF_MARKER=1 npm run start:prod &
PID=$!
# Read marker timestamp from logs
```

Implementation note: add a one-line marker in `src/main/index.ts`:
```ts
window.once('ready-to-show', () => {
  console.log(JSON.stringify({ perf: 'ready-to-show', t: Date.now() }));
});
```

Measure: `t_marker - t_spawn`. Median of 5 runs. PASS if < 1500 ms.

### 3. Memory idle

After cold start, wait 30s with no user interaction. Capture:
```ts
process.memoryUsage()    // main process
app.getAppMetrics()      // all processes including renderer
```

Sum `workingSetSize` across all processes. PASS if < 200 MB.

Add a debug IPC handler `perf:memory` that runs `global.gc(); return app.getAppMetrics();` (requires `--js-flags="--expose-gc"` in dev). Trigger it from the skill via `electron-perf-helper.ts`.

### 4. Memory under load

Open the fixture repo `tests/fixtures/large-repo/` (1000-block document). Open 5 tabs. Translate one document fully (with mock provider returning instant cache hits). Wait 30s, GC, capture metrics.

PASS if < 500 MB total.

### 5. Markdown render (500 blocks)

In a Playwright e2e harness:
```ts
await page.goto('app://render-bench/?blocks=500');
const ms = await page.evaluate(() => window.__perf.lastRenderMs);
```

Where `app://render-bench/` is a hidden dev-only route that renders N blocks of synthetic markdown and reports `performance.now()` delta. PASS if < 300 ms.

### 6. Cache hit latency

```ts
// run in main, isolated, repeat 10000 times
const key = 'fixed-test-key';
cache.put(key, 'translated');
const t0 = performance.now();
for (let i = 0; i < 10000; i++) cache.get(key);
const ms = (performance.now() - t0) / 10000;
```

Median over 5 runs of the loop. PASS if < 5 ms per lookup. (Should comfortably be < 1 ms with better-sqlite3 + primary key.)

## Output Format

Write to `docs/perf-reports/<date>-<sha>.md`:

```markdown
# Performance Budget Check — 2026-06-20 (a1b2c3d)

Environment: macOS 14 / M2 Pro / 16 GB / Electron 33.1.0

| Metric | Target | Measured | Status |
|---|---|---|---|
| Renderer bundle (gzip) | < 5 MB | 4.7 MB | ✓ |
| Cold start | < 1.5 s | 1.2 s | ✓ |
| Memory idle | < 200 MB | 178 MB | ✓ |
| Memory (5 tabs / 1000 blocks) | < 500 MB | 612 MB | ✗ +22% |
| Markdown render (500 blocks) | < 300 ms | 240 ms | ✓ |
| Cache hit latency | < 5 ms | 0.8 ms | ✓ |

**Result: FAIL** — memory under load over budget.

**Suggested next steps:**
- Enable react-window virtual scrolling in TranslationView
- Profile heap with `--inspect` to find retained blocks
```

Also print the same table to stdout. Exit code: 0 if all PASS, 1 if any FAIL.

## When NOT to use this skill

- Mid-development micro-edits — too slow to run on every save
- Without a built `dist/` — run `npm run build` first
- On a battery-throttled laptop — results are noisy; plug in or run in CI

## CI integration

Add a job in `.github/workflows/perf.yml` that runs this skill on every push to `main` and on release tags. Failures comment on the PR but do NOT block merge by default — perf failures often need human triage.
