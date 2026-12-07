# Source release verification — v0.5.8

Review date: 2026-12-07. Scope: original project source and documentation, not a hosted service or a bundled runtime. This is not a penetration test or a legal opinion.

## Completed gates

- [x] Copyright owner authorized open-source redistribution of original code under Apache-2.0.
- [x] Owner confirmed four-voice v0.5.8 baseline and approved source-only distribution with independent user installations; no external access to Cube.bg.
- [x] Locked dependency install; MCP SDK 1.32.0 and Zod 4.6.7; n8n dependency chain removed.
- [x] npm audit reported 0 known vulnerabilities on the review date.
- [x] Source/component, OAuth, authenticated MCP artifact and negative HTTP/session/signed-artifact checks passed on the reviewed runtime commit 2497f18c91929bdb0169d1122145ad18eedef592.
- [x] Official model SHA-256 verified; 358 inference files compared to the original distribution, 0 differences.
- [x] Corrected isolated-word regression tests, synthetic audio, WAV headers, hashes and clipping checks passed. Owner confirmed the corrected audio files sound good on 2026-12-07; every new batch still requires human listening QA.
- [x] Reachable Git history scan passed (102 blobs, 18 commits, no scope findings or Gitleaks detections) at the reviewed commit.
- [x] Installed license inventory: 94 packages, 0 metadata discrepancies. Documented missing standalone sherpa-onnx npm notice and unresolved upstream eSpeak NG data revision.
- [x] Reproducible installation instructions and English/Bulgarian documentation; runtime tested from the committed lock and fixed model digest in CI.
- [x] Owner authorized finalization of the source edition after listening review.

## Scope and known limitations

- Not a public multi-tenant service: trusted clients of a single operator share instance-wide job access. Deploy separate instances for separate trust domains.
- Resource limits are defense in depth; not all load, deadline, restart and OAuth edge cases are independently stress tested. Operators must secure ingress, storage and quotas.
- Exact upstream eSpeak NG snapshot remains unresolved. Do not redistribute combined model/data/runtime bundles under this repository's Apache-2.0 license. Users obtain upstream assets independently.
- Dependency audit and secret scan results are dated; neither establishes absolute security. Review advisories before deploying.
- Public visibility is a separate repository owner action. No claim of external adoption or program eligibility is made. See [release evidence](RELEASE-REVIEW.md).
