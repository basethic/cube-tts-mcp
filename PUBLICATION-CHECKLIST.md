# Private source import and public-release gates

Review date: 2026-12-07. The owner-approved v0.5.8 four-voice baseline is unchanged on main; this candidate is under review. This is not a penetration test or a legal opinion.

## Verified on the release-candidate workflow

- [x] Installed reviewed candidate dependencies; MCP SDK 1.32.0, Zod 4.6.7 and removal of the n8n dependency chain.
- [x] npm audit reported 0 known vulnerabilities on the resolved dependency set on the review date.
- [x] Component tests, OAuth and authenticated MCP transport/artifact smoke tests passed.
- [x] Downloaded the official Kokoro archive, verified SHA-256 and compared all 358 inference files to the original pinned npm archive; no differences.
- [x] Synthesized four-voice samples and fallback test items; automated generation completed.
- [x] Owner confirmed copyright ownership and authorized open-source redistribution under Apache-2.0 for original code.
- [x] Committed the exact CI-generated lockfile and pinned model archive SHA-256 for reproducibility. Repeat CI passed on commit e68da79b1b8429bbaccf04108b8f307f65052caa.

## Remaining before public release

- [ ] Review the license files/notices of installed packages, the precise eSpeak NG snapshot and the redistribution obligations of any combined binaries or model bundles. No model assets or installed binaries will be committed.
- [ ] Verify request/input bounds against real HTTP integration tests, transport session lifetime/capacity, worker timeouts, queue limits, OAuth state handling, artifact authorization and retention. This is a controlled single-tenant service; not approved as a multi-tenant public service.
- [ ] Perform dedicated secret scanning of the full tree and Git history, and inspect remaining deployment-specific data.
- [ ] Validate English setup instructions on a fresh instance using the final committed lock and fixed model checksum.
- [ ] Owner reported truncated socks sample. Candidate adds a conservative lexical guard and regression tests; listen to corrected four-voice samples and raw comparisons before release.
- [x] Owner confirmed source-only public distribution: each user installs their own copy; no external access to Cube.bg service.
- [ ] Complete remaining gates and change repository visibility separately; do not claim external adoption or approval from Anthropic without evidence.

See [release review](RELEASE-REVIEW.md). A private source import is not public open-source activity and the ecosystem-impact criterion is not yet demonstrated.
