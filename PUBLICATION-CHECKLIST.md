# Private source import and public-release gates

Review date: 2026-12-07. Source: supplied v0.5.8 installation archive. This is a preliminary review, not a penetration test or a legal opinion.

## Verified in the review environment

- [x] Archive inspected; no bundled node_modules, model weights, runtime job data, OAuth state or .env file.
- [x] No matches for common private-key, GitHub-token, AWS-access-key or OpenAI-key patterns in the supplied text files. This is not exhaustive secret scanning.
- [x] `npm test` passed all four component checks with Node.js 22.16.0 without installing dependencies.
- [x] JavaScript syntax checks passed for application and test sources.
- [ ] Full clean dependency install and audit (npm registry DNS unavailable in review environment).
- [ ] Real local speech synthesis and human listening QA on this exact review copy.
- [ ] OAuth and authenticated MCP transport integration tests in a dedicated non-production instance.

## Required before publication

- [x] Owner confirmed v0.5.8 (four voices) is the intended public baseline; no v0.5.9 parity is claimed.
- [x] Owner confirmed copyright ownership and authorized open-source redistribution. Apache-2.0 selected for original code; third-party obligations still require independent review.
- [ ] Verify all dependency licenses, the Kokoro v0.19 export and bundled eSpeak NG data provenance; retain upstream notices and do not bundle model assets in Git. See https://github.com/k2-fsa/sherpa-onnx/issues/4002 and https://app.unpkg.com/n8n-nodes-ttsbro@0.1.6/files/package.json.
- [ ] Upgrade the pinned MCP SDK from 1.30.0 to a supported patched version (at least 1.32.0 for the listed advisories), review upstream changes, and configure input limits. See https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-f897-62hf-6gxq and https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-46jr-4wx8-v453. Review the full security advisory list and the remaining locked dependencies. The precise applicability of each issue requires testing the server's own middleware and configuration.
- [ ] Review authentication, token and session isolation, authorization for job artifacts, signed-link handling, request limits, queue bounds, timeouts, retention, filesystem permissions and restart behavior. This is presently designed for a controlled deployment, not a public multi-tenant service.
- [ ] Remove or generalize environment-specific references and configuration from the public tree; scan all files and Git history with a dedicated secret scanner.
- [ ] Validate English setup instructions on a fresh machine, run unit and integration tests, and produce synthetic example audio with human listening approval.
- [ ] Obtain explicit owner approval before switching the GitHub repository to public. Do not claim external users, contributions, downloads or adoption without evidence.

## Program eligibility

A private source import is not public open-source activity. A public release with a valid license and genuine ongoing maintenance is a prerequisite for the intended application; it does not guarantee approval or ecosystem-impact eligibility.
