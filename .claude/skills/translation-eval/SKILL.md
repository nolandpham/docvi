---
name: translation-eval
description: Run the golden Vietnamese translation set across all configured providers and output a diff/score table. Use after changing prompts, swapping models, adding providers, or investigating a quality regression. Required by the prompt-engineer agent before merging any prompt change.
---

# translation-eval

Evaluate translation quality by running the golden set through every configured provider and scoring against human-approved reference translations.

## Inputs

- **Golden set**: `tests/fixtures/golden-translations.json` (see `prompt-engineer` agent for schema and categories)
- **Provider config**: read from settings, or override via `--provider <id>` to test a single one
- **Baseline report** (optional): path to a previous eval report to diff against

## Score Function

Per block, per provider:

1. **Exact match** with `expected_vi` → 3 points
2. **Semantic match** (chrF ≥ 0.6) → 2 points
3. **Acceptable** (0.4 ≤ chrF < 0.6) → 1 point
4. **Regression** (chrF < 0.4) → -2 points

Total score = sum across all blocks. Max for a 50-block golden set = 150.

Use `chrf` from `sacrebleu` (npm has `js-sacrebleu` or call via Python sidecar). chrF is more forgiving than BLEU for short Vietnamese sentences and weighs character n-grams.

Optional **LLM-as-judge** mode (`--judge`): send `(input, expected, candidate)` to a strong model (Gemini 2.5 Pro or Claude Sonnet) with a strict rubric. More expensive, more accurate for subjective quality. OFF by default.

## Procedure

1. Load golden set. Default size = all blocks. `--sample N` for a quick smoke run.
2. For each provider in `settings.providers` (or `--provider`):
   - For each golden block:
     - Translate `input` via `provider.translate(input, 'vi')` collecting full text
     - Score against `expected_vi`
     - If `--judge` set, also collect judge verdict
3. Aggregate per provider: total score, count of improved / regressed / unchanged vs baseline
4. Write report to `docs/translation-evals/<YYYY-MM-DD-HHmm>-<run-id>.md`
5. Print summary table to stdout
6. Exit 0 if no regression vs baseline (when given); exit 1 otherwise

## Run Commands

```bash
# Default — all providers, full set
claude /translation-eval

# Single provider, quick smoke
claude /translation-eval --provider gemini-direct --sample 10

# With LLM-as-judge (slow + expensive — use sparingly)
claude /translation-eval --judge

# Diff vs previous run
claude /translation-eval --baseline docs/translation-evals/2026-06-15-1430-abc.md
```

## Output — stdout summary

```
Translation eval — golden set (50 blocks) — 2026-06-20T14:32:00Z

┌─────────────────────────┬───────┬──────────┬───────────┬─────────────┐
│ Provider                │ Score │ Improved │ Regressed │ vs baseline │
├─────────────────────────┼───────┼──────────┼───────────┼─────────────┤
│ cloudflare-gemini @v3   │ 145   │  9       │  1        │ +12         │
│ gemini-direct @v3       │ 142   │  7       │  2        │ +8          │
│ ollama qwen2.5:7b       │ 118   │  3       │ 11        │ -4          │
└─────────────────────────┴───────┴──────────┴───────────┴─────────────┘

Regressions (1):
  - cloudflare-gemini block g014 (code-mixed-prose):
      input    : "Use `fetch` to retrieve JSON"
      expected : "Dùng `fetch` để lấy JSON"
      got      : "Dùng tìm nạp() để lấy JSON"      ← code identifier translated

Improvements (9):
  - cloudflare-gemini block g021: more natural Vietnamese phrasing
  - ...

Report: docs/translation-evals/2026-06-20-1432-7f9.md
```

## Report — markdown file

Full per-block diff table with `input`, `expected`, each provider's output, score, and category. Used as artifact for PR review and CHANGELOG quality notes.

## Cost control

- Real API calls cost money. Default to running once per prompt change.
- Use `--sample N` for iteration. Full run only before merge.
- Cache golden-set responses keyed on `(providerId, modelId, input, promptVersion)` in `.translation-eval-cache/` (gitignored). Skip API call if cached.
- LLM-judge mode roughly 3x cost — only use when about to ship a major prompt change.

## CI integration

Add a job in `.github/workflows/translation-eval.yml` that runs on PRs touching:
- `src/main/services/providers/**/*.ts`
- `src/main/services/markdown-blocks.ts` (because block splitting affects what gets translated)
- `tests/fixtures/golden-translations.json`

The job uses the mock provider chain (set `DOCVI_USE_MOCK_PROVIDERS=1`) by default to avoid burning real tokens on every CI run. Real-API eval runs only on the `release-prep` branch or manually triggered.

## Maintaining the golden set

- Owner: `prompt-engineer` agent
- Add a new entry only after human Vietnamese-speaker review
- Never edit historical entries — append + supersede
- Cap size at ~100 entries (eval budget). Rotate stale categories rather than growing unbounded.
