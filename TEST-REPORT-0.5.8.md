# Cube Local TTS 0.5.8 — test report

## Scope

0.5.8 запазва без промяна adaptive isolated-word cleanup алгоритъма от 0.5.7 и добавя само прозрачна voice fallback политика за два човешки валидирани Isabella edge case-а.

## Production evidence before patch

- `they / Isabella / isolated_word`: остатъчен `breath_end` при 5 от 5 независими production генерации.
- `its / Isabella / isolated_word`: стабилен начален артефакт, възприеман като `inits`, при 5 от 5 независими production генерации.
- `its / Lewis`: човешки одобрен като clean.
- `they / Lewis`: човешки одобрен като clean.

## Policy

| Requested voice | Mode | Word | Actual voice | Reason |
| --- | --- | --- | --- | --- |
| Isabella | isolated_word | they | Lewis | stable trailing-breath artifact with Isabella |
| Isabella | isolated_word | its | Lewis | stable onset artifact with Isabella |

Всички други комбинации запазват поискания глас.

## Automated checks

- manifest/self-test
- adaptive isolated-word edge cleanup test
- voice fallback policy test
- artifact transport/path safety test
- local synthesis smoke test for fallback report metadata

## Report contract

QA report-ът включва requested/actual voice metadata и machine-readable fallback reason. `voice`/`voice_label` отразяват реално използвания глас.

## Status

TECHNICALLY VALID FOR DEPLOYMENT CANDIDATE. Human listening remains mandatory after deployment.

## Executed in build environment

- `npm test` — PASS
- `node --check src/tts-core.cjs` — PASS
- `node --check src/mcp-server.mjs` — PASS
- Local 3-item synthesis smoke (`they`, `its`, `we`, requested Isabella, isolated_word) — PASS:
  - `they`: actual Lewis, fallback applied;
  - `its`: actual Lewis, fallback applied;
  - `we`: actual Isabella, no fallback.
- Authenticated remote MCP artifact smoke was not run in the build container because the required deployment-only environment variables (`CUBE_TTS_TEST_BASE_URL`, `CUBE_TTS_TEST_TOKEN`, `CUBE_TTS_TEST_JOBS_DIR`) are intentionally unavailable. This check remains a post-deployment smoke step.
