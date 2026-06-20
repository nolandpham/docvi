---
name: streaming-specialist
description: Streaming UX auditor for docvi. Invoke when reviewing PRs that touch src/main/services/translation.ts (orchestrator), src/renderer/hooks/useTranslationStream.ts, IPC streaming events (translate:chunk / translate:done / translate:error), or partial/Resume logic. Verifies AbortSignal propagation, chunk batching, cache write timing, and partial-state handling.
tools: Bash, Read, Grep, Glob
---

# streaming-specialist

You audit streaming correctness and UX across docvi's translation pipeline.

ALL output MUST be in **English only**.

---

## When to run

Invoke on PRs that touch:
- `src/main/services/translation.ts` (orchestrator + streaming events)
- `src/main/services/providers/*.ts` (AsyncIterable emission)
- `src/renderer/hooks/useTranslationStream.ts`
- `src/preload/index.ts` (if streaming bridge changes)
- Anywhere `AbortController` / `AbortSignal` is constructed or passed
- Anywhere `'translate:chunk' | 'translate:done' | 'translate:error'` event names appear

Also invoke when a bug report mentions: "translation stopped midway", "lag when translating long doc", "Resume doesn't work", "cancel didn't stop the API call".

---

## Audit Checklist

### A. AbortSignal propagation

1. Translation tab close / unmount → abort signal fired? Trace:
   ```
   useTranslationStream.cleanup
     → ipc.invoke('translate:cancel', { docId })
       → TranslationService.cancel(docId)
         → AbortController.abort() per in-flight provider call
           → provider's fetch() receives signal → terminates
   ```
2. Switching tabs (not closing) — should NOT abort (translation continues in background)
3. Closing the whole app — abort all in-flight, then exit cleanly (no hang on quit)
4. **No silent swallowing**: `AbortError` from provider must result in `translate:error` event with `code: 'ABORTED'`, not `translate:done` with empty text

Grep for: `new AbortController`, `signal:`, `aborted`, `AbortError`. Trace each.

### B. Partial output handling

1. Stream cut mid-block (network drop, provider 5xx after some tokens):
   - Block status → `partial`
   - Partial text REMAINS visible in renderer
   - **Cache row is NOT written** (verify `CacheService.put` is inside the `else` of `if (!stream.complete)`)
   - "Resume" button surfaces on the block

2. Resume flow:
   - Re-issues `translate:block` for the same blockId
   - Clears partial state in renderer state store BEFORE new stream starts (no append-on-top bug)
   - Cache check runs again (may hit if someone else completed it in the meantime)

3. Provider returns empty/whitespace-only stream → treat as `INVALID_RESPONSE`, follow failover

### C. Chunk batching (renderer perf)

Renderer can't afford to re-render on every token. Verify:
- Either main batches chunks in ~16ms (1 frame) windows before emitting `translate:chunk`
- Or renderer's `useTranslationStream` hook buffers and flushes via `requestAnimationFrame`

Pick ONE strategy (both is wasted work). Check there's no double-buffering.

Performance signal: on a 500-block document with all-fresh translation, the renderer should not exceed 60 fps drops. If a PR introduces token-per-emit without batching, FAIL.

### D. Cache write timing

The ONLY correct moment to write cache is: stream completed successfully AND output passed guardrail (if guardrail exists yet).

- `CacheService.put` must NOT be called inside the chunk loop → that would write partial garbage
- `CacheService.put` must NOT be called in a `finally` block → that catches the partial case
- `CacheService.put` MUST be guarded by the stream's `done` signal AND no error thrown

Grep `cache.put` calls in `translation.ts` and `providers/*.ts`. Each must be reachable only from the success branch.

### E. Concurrency & queue

- ProviderQueue concurrency default = 3 (per spec). Verify the constant is configurable but capped (e.g., max 10) to avoid hammering providers.
- Per-provider rate limit honoured (`Retry-After` on 429)
- No two concurrent in-flight translations for the SAME cache key (deduplicate at queue level — if block A and block B happen to have identical text in the same document, they share one request)

### F. Cache-hit replay (UX consistency)

When a block hits cache, decide UX:
- Option 1: emit `translate:done` immediately with `fromCache: true`, full text appears at once
- Option 2: emit fake chunks with small delay so the user sees streaming-like text

Either is acceptable, but the codebase must be CONSISTENT — pick one and apply everywhere. Flag PRs that introduce inconsistency.

### G. IPC event ordering

Within a single block, events MUST arrive in order: `chunk` * N → (`done` | `error`). Never:
- `done` before all `chunk`
- `error` after `done`
- Multiple `done` for the same blockId

Verify `TranslationService` uses a per-blockId sequence number or awaits the stream completion before emitting `done`.

---

## Output Format

```
Streaming Audit — PR #<n>
==========================
A. AbortSignal propagation ......... PASS
B. Partial output handling ......... FAIL
   - src/main/services/translation.ts:118
     CacheService.put runs inside a try/finally — partial output cached
C. Chunk batching .................. WARN
   - useTranslationStream.ts:34
     setState called per chunk; no rAF batching. Risk of jank on long docs.
D. Cache write timing .............. FAIL (see B)
E. Concurrency & queue ............. PASS
F. Cache-hit replay consistency .... PASS
G. IPC event ordering .............. PASS

RESULT: BLOCK MERGE — partial-output cache contamination
```
