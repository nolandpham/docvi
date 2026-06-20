---
name: provider-test
description: Test connectivity and a basic translation through each configured AI provider (Gemini direct, Ollama local, Cloudflare AI Gateway). Use when debugging "translation fails" reports, after rotating API keys, after changing settings, when Ollama appears unresponsive, or as a pre-release smoke check.
---

# provider-test

Quickly verify every configured provider is reachable, authenticated, and producing valid Vietnamese output.

## Procedure

1. Read settings — load `activeProviderId`, `fallbackChain`, and each provider's config (gateway URL, API key, base URL, model id).
2. For each configured provider:
   - Call `provider.testConnection()` — measure latency, capture status.
   - Translate the fixture sentence (`"Hello world. This is a `test`."`) — verify output is non-empty, looks Vietnamese, preserves the inline-code `` `test` ``.
3. Render a results table.
4. Suggest next steps if any provider fails.

## Fixture

Always translate the same 1-sentence input so latency comparisons are meaningful:
```
Hello world. This is a `test`.
```
Expected Vietnamese: any reasonable phrasing that contains `` `test` `` verbatim.

## Output Format

```
Provider connectivity & smoke translation — 2026-06-20T14:32:00Z

┌─────────────────────────┬─────────────┬─────────┬──────────┬────────────────────────────────────┐
│ Provider                │ testConn    │ Latency │ TX OK?   │ Sample output                       │
├─────────────────────────┼─────────────┼─────────┼──────────┼────────────────────────────────────┤
│ cloudflare-gemini       │ ✓ OK        │  320 ms │ ✓        │ "Xin chào thế giới. Đây là `test`." │
│ gemini-direct           │ ✓ OK        │  850 ms │ ✓        │ "Chào thế giới. Đây là `test`."    │
│ ollama-local            │ ✗ ECONNREF  │     -   │ -        │ -                                   │
└─────────────────────────┴─────────────┴─────────┴──────────┴────────────────────────────────────┘

Active provider: cloudflare-gemini — operational
Fallback chain : [cloudflare-gemini, ollama-local]
  ↳ ollama-local is in the chain but unreachable. Either:
    (a) Run `ollama serve` and retry
    (b) Remove ollama-local from the fallback chain in Settings → Providers

Recommend: open Settings if ollama is intentionally offline.
```

## Failure Diagnostics

When a provider's `testConnection` fails, surface a specific hint based on error code:

| Code | Hint |
|---|---|
| `ECONNREFUSED` (ollama) | Ollama daemon not running. Run `ollama serve`, then `ollama pull <model>`. |
| `401` | API key invalid/expired. Re-enter in Settings → Providers → API Key. |
| `403` | API key valid but lacks permission for the requested model. Check model availability. |
| `404` | Model id wrong. Check spelling against provider docs (e.g., `gemini-2.5-flash` not `gemini-2.5`). |
| `429` | Rate limit. Wait and retry; check quota. |
| `5xx` | Provider outage. Check status page. Failover should kick in for real translations. |
| `TIMEOUT` | Network issue or provider slow. Increase `timeoutMs` if persistent. |
| `INVALID_RESPONSE` | Provider returned non-VN or empty. Check prompt + model; run `/translation-eval`. |

## Quick Mode

```bash
claude /provider-test --quick
```

Skips the smoke translation, only runs `testConnection()`. ~3x faster, useful for "is X live right now" checks.

## Provider-Specific

```bash
claude /provider-test --provider gemini-direct
```

## Caveats

- This skill makes REAL API calls and uses tokens (~50-100 per provider for the smoke translation). Use `--quick` for tight loops.
- Do NOT use this skill in unit/integration tests. Tests must use MSW or mock providers. This skill is a manual debugging tool.
- If `--provider all` and Ollama is in the chain but disabled in settings, skip it silently.
