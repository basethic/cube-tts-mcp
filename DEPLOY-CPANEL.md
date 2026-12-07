# Cube Local TTS 0.5.8 — self-hosted cPanel deployment

This guide applies to your own server and domain. The Cube.bg production TTS service is private and is not available to external users. Use a single application process per trusted operator with private storage and secured HTTPS ingress; this is not a multi-tenant service.

## Node.js application

Create a cPanel Node.js application with:

| Field | Value |
| --- | --- |
| Node.js version | supported Node.js 22 LTS (or compatible >=20) |
| Application mode | `Production` |
| Application root | `cube-tts-server` |
| Application URL | `https://tts.example.com` |
| Application startup file | `app.js` |

Do not place the application inside `public_html` and do not reuse the document root of the main Cube.bg site.

## Environment variables

Add these in cPanel. Generate all secrets separately and never paste them into chat, source code, reports, or screenshots.

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `CUBE_TTS_HOST` | `127.0.0.1` |
| `CUBE_TTS_PUBLIC_BASE_URL` | `https://tts.example.com` |
| `CUBE_TTS_ALLOWED_HOSTS` | Optional comma-separated additional hostnames; `tts.example.com` is derived automatically from the public base URL |
| `CUBE_TTS_TOKEN` | random secret, at least 32 bytes |
| `CUBE_TTS_SIGNING_SECRET` | different random secret, at least 32 bytes |
| `CUBE_TTS_OAUTH_PASSWORD` | different operator-generated password (at least 16 characters) used only on your own OAuth approval page |
| `CUBE_TTS_OAUTH_ALLOWED_REDIRECT_ORIGINS` | `https://chatgpt.com` |
| `CUBE_TTS_CIMD_ALLOWED_ORIGINS` | Optional; defaults to `https://chatgpt.com` and normally should not be changed |
| `CUBE_TTS_RETENTION_DAYS` | `7` |
| `CUBE_TTS_DOWNLOAD_TTL_SECONDS` | `3600` |
| `CUBE_TTS_MCP_ARTIFACT_MAX_BYTES` | Optional; defaults to `8388608` (8 MiB), allowed range 65536–16777216 |

Do not set `PORT` or `CUBE_TTS_PORT` in cPanel. Passenger supplies its own listening target.

## Install and restart

1. Upload and extract the package contents into the application root.
2. Use cPanel **Run NPM Install**. Install exactly the committed npm lock (`npm ci --ignore-scripts` in a shell) and install the verified model archive separately with the documented `bash scripts/install-model.sh` command (or set `CUBE_TTS_MODEL_DIR` to the verified preinstalled model directory).
3. Restart the application.
4. Open `https://tts.example.com/health`. It must return service `cube-local-tts`, version `0.5.8`, status `ok`.
5. Do not expose or test the Bearer token in a browser address bar.

## MCP endpoint

The protected MCP endpoint is:

`https://tts.example.com/mcp`

Terminal administration can still use `Authorization: Bearer <CUBE_TTS_TOKEN>`. ChatGPT normally uses CIMD public-client identification and PKCE S256. DCR remains available as a fallback. Plugin Builder can also use a manually registered confidential client with `client_secret_post` when it omits PKCE. Generated WAV and QA links use a separate expiring HMAC signature and do not disclose either access token.

## OAuth endpoints

- Protected resource metadata: `https://tts.example.com/.well-known/oauth-protected-resource`
- Authorization server metadata: `https://tts.example.com/.well-known/oauth-authorization-server`
- Dynamic client registration: `https://tts.example.com/oauth/register`
- Authorization: `https://tts.example.com/oauth/authorize`
- Token exchange: `https://tts.example.com/oauth/token`
- Token revocation: `https://tts.example.com/oauth/revoke`

OAuth state is stored with restrictive permissions under `var/oauth`. Do not delete that directory while a ChatGPT connection is active.

The authorization metadata advertises `client_id_metadata_document_supported: true`. With CIMD, ChatGPT sends its own `https://chatgpt.com/oauth/.../client.json` URL as the `client_id`; no DCR request is expected. The server validates that document and uses public-client token exchange with PKCE.

## Operational behavior

- `generate_tts_batch` returns a queued job immediately.
- `get_tts_job` is polled until `technical_generation_complete` or `failed`.
- For every completed WAV and required JSON file, call `get_tts_artifact`; it returns the bytes inside the authenticated MCP response and does not require a separate request to `/jobs/...`.
- Jobs are processed one at a time. Defaults: 4 pending, 200 retained, 32 active sessions, 15 minutes idle expiry, 30 minutes per batch, 120 seconds per item. See SECURITY.md for settings. Configure disk quotas and reverse-proxy rate limits on your own server.
- Audio and reports are retained for the configured number of days.
- Every completed batch still requires human listening QA.

## First acceptance test

After the existing one-sentence TTS test, validate OAuth discovery, CIMD, DCR fallback, PKCE token exchange, confidential-client compatibility and an authenticated MCP initialization. For the current Plugin Builder use a manually registered `client_secret_post` client with the exact callback displayed by ChatGPT. Then generate a four-voice comparison before a complete lesson batch.

This source-release candidate preserves the four-voice v0.5.8 baseline with a lexical-preservation guard for initial sibilants, including socks, and retains the documented Isabella-to-Lewis fallbacks for they and its. The audit log records field presence and OAuth outcomes, but never stores authorization codes, client secrets, PKCE verifiers, access tokens or refresh tokens.
