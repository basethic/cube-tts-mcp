# Cube TTS MCP

A self-hosted British English text-to-speech (TTS) generator and Model Context Protocol (MCP) server for reproducible educational audio workflows. Developed for Cube.bg, it uses Kokoro through sherpa-onnx rather than a paid cloud TTS API.

> **Private review snapshot: v0.5.8.** This is a source-import candidate, not an open-source release or a security approval. Version 0.5.8 (four voices) is the owner-approved baseline. Do not expose this version to the public internet until the [publication checklist](PUBLICATION-CHECKLIST.md) is resolved.

## Features

- Manifest-driven generation of up to 100 WAV files per batch, with four en-GB voices: Emma, Isabella, George and Lewis.
- 24 kHz mono PCM16 audio, configurable speech speed, padding and peak normalization.
- An isolated-word mode with adaptive edge cleanup for short vocabulary recordings and explicit voice-fallback reporting for two validated lexical exceptions.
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

## Run locally

Requirements for this snapshot: Linux x86_64, Node.js 20 or later, Python 3.12+, curl and access to npm and the upstream model release for the initial setup. The runtime can operate offline after installation. Model weights and installed dependencies are not included in this repository.

```sh
npm ci
npm test
# Obtain the reviewed SHA-256 from the release review; never bypass verification.
bash scripts/install-model.sh EXPECTED_SHA256
npm run generate -- --manifest examples/tts-manifest.json --output-dir output/example
```

The last command requires the separate model files in `models/kokoro-int8-en-v0_19` (or an explicitly configured `CUBE_TTS_MODEL_DIR`). The model archive is obtained directly from the upstream sherpa-onnx release, not through n8n. The model digest and asset comparison remain release gates in this candidate. For the private MCP review, configure the three independent secrets `CUBE_TTS_TOKEN`, `CUBE_TTS_SIGNING_SECRET` and `CUBE_TTS_OAUTH_PASSWORD` in your environment, bind only to loopback, and start with `npm run mcp`. Do not commit the secrets or use an untrusted public endpoint. The original deployment guide is [DEPLOY-CPANEL.md](DEPLOY-CPANEL.md).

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
- [Original Bulgarian documentation](README.bg.md), [historical v0.5.8 test report](TEST-REPORT-0.5.8.md), and [third-party notices](THIRD-PARTY-NOTICES.md).

## License and status

The original project code is licensed under Apache-2.0 (see [LICENSE](LICENSE)). Copyright 2026 Dimo Dimov. This private review snapshot is not yet a public release. Third-party dependencies and model assets retain their respective licenses and are not relicensed here. Model weights and installed runtime files are not included. Publication remains subject to dependency/model provenance review and security testing.
