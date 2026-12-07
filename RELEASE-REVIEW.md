# Release candidate review — 2026-12-07

Source baseline: v0.5.8, four en-GB voices, owner-approved Apache-2.0 project code.
Private PR #1: https://github.com/basethic/cube-tts-mcp/pull/1
Tested candidate commit: 1ad7cdc1c418ce33df0e4df766569f6cad0b8133
CI run: https://github.com/basethic/cube-tts-mcp/actions/runs/47848247667

## Dependency remediation
- Previous candidate: npm audit reported 14 findings (5 moderate, 7 high, 2 critical).
- New candidate: removed the n8n-nodes-ttsbro runtime dependency and the n8n-workflow peer chain. The model assets are installed separately.
- Patched MCP SDK 1.32.0 and Zod 4.6.7; non-forced lockfile remediation.
- The generated package and lock artifacts were retrieved and checked against Git blob hashes: package.json 22abd278d49467abfd2d6a3565c486161c66dc4e; package-lock.json c8d57f552a072027caef3cd9016a7819299c1ad1.
- 95 entries in the lockfile including the root; metadata license identifiers Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, MIT.
- npm audit --omit=dev --audit-level=high: **found 0 vulnerabilities** on 2026-12-07. This is a dated advisory scan, not proof of application security.

## Model provenance and reproducibility
Official archive: https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-en-v0_19.tar.bz2
SHA-256: c9f0dd393615805b0bab050c340834d5e684e732aec91c0e860cd30e982c08bd
CI obtained the digest from the upstream GitHub release metadata and validated the downloaded archive. The installer now pins that exact digest.
Original distribution: n8n-nodes-ttsbro 0.1.6 tarball verified against original npm SHA-512 lock integrity, without executing or installing the package.
Comparison: model.int8.onnx, voices.bin, tokens.txt and phonemization data: 358 original and 358 upstream inference files; 0 differences.
Kokoro v0.19 upstream weights are Apache-2.0; eSpeak NG data carries separate GPL-3.0-or-later obligations. The source repository does not redistribute the upstream archive, model, data or installed runtime.

## Tests
- Clean dependency install: pass.
- Source/component checks: pass.
- Local OAuth and authenticated MCP artifact smoke checks: pass.
- Verified official model installation and byte comparison: pass.
- Synthetic audio generation (four voice comparison plus isolated fallback examples): technical_generation_complete.
- Listening samples: CI artifact named four-voice-listening-samples. Human listening is still required.
- Final npm audit: pass, 0 known vulnerabilities.

The committed lock and fixed installer digest are intended to reproduce this result. The full final commit must be retested; public release remains blocked by remaining source security checks, licensing review and manual audio QA. No production changes.
