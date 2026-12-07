# Changelog

## v0.5.8 — self-hosted source edition (2026-12-07)

- Retains Emma, Isabella, George and Lewis, the four British English Kokoro v0.19 voices.
- Adds safeguards against truncation of words beginning with sibilants (e.g. socks); uses conservative speech-edge preservation and checks for strong discarded audio in other words. Adds a regression fixture and real raw/processed listening comparisons. Human pronunciation review remains required.
- Removes n8n runtime dependencies, pins verified official model assets and locks patched MCP/validation dependencies.
- Requires independently generated operator secrets and a loopback listener; adds bounded sessions, job counts, deadlines, and artifact-path checks.
- Provides source-only Apache-2.0 distribution; each user installs and operates their own instance. No hosted API or compute from Cube.bg.
- Scope: a controlled single-operator/trusted-client installation. Not designed for public multi-tenant use.
