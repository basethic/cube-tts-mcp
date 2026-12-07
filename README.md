# Cube TTS MCP

A self-hosted British English text-to-speech (TTS) generator and Model Context Protocol (MCP) server for reproducible educational audio workflows. Developed for Cube.bg, it uses Kokoro through sherpa-onnx rather than a paid cloud TTS API.

> **v0.5.8 — self-hosted source edition.** This repository is software, not a hosted API. Cube.bg does not provide an endpoint, access credentials, inference quota or compute to external users. Install and run your own instance on your own hardware or server. This is a single-operator/trusted-client service, not a public multi-tenant SaaS.

## Features

- Manifest-driven generation of up to 100 WAV files per batch, with four en-GB voices: Emma, Isabella, George and Lewis.
- 24 kHz mono PCM16 audio, configurable speech speed, padding and peak normalization.
- An isolated-word mode with adaptive edge cleanup, conservative preservation of ambiguous lexical onsets (including *socks*) and explicit voice-fallback reporting. Automated processing does not prove phonetic correctness.
- Sequential worker-based generation, asynchronous job status and machine-readable quality reports.
- Authenticated MCP artifact retrieval with SHA-256 integrity metadata; expiring signed download links for manual retrieval.
- OAuth authorization-code flow, PKCE S256, CIMD, dynamic client registration and an administrative bearer-token option.

The original implementation was designed to support language-learning audio, including H5P content assembly. It produces audio assets, not complete H5P lessons. Automated audio checks do not replace listening review.

## Architecture

```text
Manifest -> CLI or authenticated MCP endpoint -> sequential batch worker
         -> local Kokoro inference -> isolated-word cleanup / WAV processing
         -> audio files, manifest and quality report -> MCP resource retrieval
```

## Installation options

The npm preview `@basethic/cube-tts-mcp@0.5.8-registry.1` was published by the maintainer on 2026-12-07 and registered as `io.github.basethic/cube-tts-mcp` in the official MCP Registry. See the [npm installation guide](registry/NPM-INSTALL.md), [npm package](https://www.npmjs.com/package/@basethic/cube-tts-mcp), and [MCP Registry](https://registry.modelcontextprotocol.io/). The npm preview is Linux x86_64, local HTTP only, with an explicit separate model installation step. No public Cube.bg service is provided.

## Run locally from source

Tested on Linux x86_64 with Node.js 22. Requirements: a supported Node.js version (22 LTS recommended), Python 3.12+, Git, curl, bash, OpenSSL and access to npm and the upstream model release for the initial setup. The runtime can operate offline after installation. Model weights and installed dependencies are not included in this repository.

```sh
git clone https://github.com/basethic/cube-tts-mcp.git
cd cube-tts-mcp
npm ci --ignore-scripts
npm test
bash scripts/install-model.sh
npm run generate -- --manifest examples/tts-manifest.json --output-dir output/example
```

The last command requires the separate model files in `models/kokoro-int8-en-v0_19` (or an explicitly configured `CUBE_TTS_MODEL_DIR`). The model archive is obtained directly from the upstream sherpa-onnx release, not through n8n. The installer checks a fixed SHA-256. CI confirmed that all 358 inference files match the original pinned distribution byte-for-byte; see [release review](RELEASE-REVIEW.md). For an MCP instance, configure your own three independent secrets (CLI generation needs no server secrets):

```sh
export CUBE_TTS_TOKEN="$(openssl rand -hex 32)"
export CUBE_TTS_SIGNING_SECRET="$(openssl rand -hex 32)"
export CUBE_TTS_OAUTH_PASSWORD="$(openssl rand -hex 24)"
export CUBE_TTS_HOST=127.0.0.1
export CUBE_TTS_PUBLIC_BASE_URL=http://127.0.0.1:31415
npm run mcp
```

Connect a trusted MCP client to **your** `http://127.0.0.1:31415/mcp` with the operator bearer token, or configure OAuth on your own HTTPS reverse proxy with an appropriate access policy. Never publish your token, password, model output or production address. Direct non-loopback binding is rejected. For remote deployment see [DEPLOY-CPANEL.md](DEPLOY-CPANEL.md); use a private network or a properly secured owner-managed reverse proxy. Do not expose unauthenticated inference or use the Cube.bg server.

All authenticated clients on one instance are trusted by the same operator and can access that instance's jobs. For independent users or organizations, use separate deployments, secrets, storage and quotas. Default limits: four pending jobs (one worker at a time), 32 active sessions, 15-minute idle session expiry, 200 retained jobs, 30-minute batch deadline and 120-second per-item worker deadline. Adjust these within documented bounds for your own server. See [SECURITY.md](SECURITY.md).

## MCP tools

| Tool | Purpose |
| --- | --- |
| `list_tts_voices` | List installed supported voice identifiers |
| `generate_tts_batch` | Validate a manifest and queue synthesis |
| `get_tts_job` | Check progress and obtain artifact metadata |
| `get_tts_artifact` | Retrieve one WAV or generated JSON report as an MCP resource |

Example manifest for an isolated vocabulary word:

```json
{
  "version": "1.0",
  "voice": "lewis",
  "items": [
    {"id": "book-01", "filename": "book.wav", "text": "book", "mode": "isolated_word"}
  ]
}
```

Poll a queued job until `technical_generation_complete` or `failed`, retrieve each required artifact separately, verify its SHA-256, and review the pronunciation manually before including it in learning materials.

## Development and review

- `npm test`: manifest validation, isolated-word edge cleanup, voice fallback, artifact-path and transport tests.
- `npm run test:oauth`: integration smoke test with its required test environment.
- `npm run test:artifact-mcp`: authenticated MCP artifact smoke test with a dedicated test instance and required environment variables.
- [Bulgarian installation guide](README.bg.md), [historical v0.5.8 test report](TEST-REPORT-0.5.8.md), and [third-party notices](THIRD-PARTY-NOTICES.md).

## License and status

The original project code is licensed under Apache-2.0 (see [LICENSE](LICENSE)). Copyright 2026 Dimo Dimov. This source-only edition is not a hosted service. Third-party dependencies and model assets retain their respective licenses and are not relicensed here. Model weights and installed runtime files are not included. See [release validation](RELEASE-REVIEW.md), [known limitations](SECURITY.md) and [third-party notices](THIRD-PARTY-NOTICES.md). The repository-root package is intentionally marked `private: true` to prevent accidental npm publication. The separately staged npm preview is public. This does not restrict the Apache-2.0 rights granted for the repository source.
