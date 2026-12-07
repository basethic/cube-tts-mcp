# Cube TTS MCP — npm preview

**Published preview, 2026-12-07.** The maintainer received npm publication confirmation and the official MCP publisher reported successful registration. Package: [`@basethic/cube-tts-mcp@0.5.8-registry.1`](https://www.npmjs.com/package/@basethic/cube-tts-mcp); MCP name: `io.github.basethic/cube-tts-mcp`. This preview packages the four-voice v0.5.8 source edition. No Cube.bg inference endpoint or credentials are provided. See [the publication record](https://github.com/basethic/cube-tts-mcp/pull/10) for test evidence and the reviewed artifact.

## Operator installation

Linux x86_64, Node.js 22+, Python 3.12+, bash, curl, coreutils and network access to the public npm registry and the original model release for initial setup. Use a dedicated account and directory. Do not copy model weights, npm dependencies or generated audio into the npm package.

```sh
npm install --global --ignore-scripts @basethic/cube-tts-mcp@0.5.8-registry.1
cube-tts-mcp install-model
export CUBE_TTS_TOKEN="$(openssl rand -hex 32)"
export CUBE_TTS_SIGNING_SECRET="$(openssl rand -hex 32)"
export CUBE_TTS_OAUTH_PASSWORD="$(openssl rand -hex 24)"
cube-tts-mcp start
```

Connect a trusted Streamable HTTP MCP client to `http://127.0.0.1:31415/mcp` and configure the Authorization header as Bearer followed by the same operator token. The package runner supports local HTTP only, not stdio. Clients unable to start or connect to a local HTTP server require manual configuration. The port is fixed; stop another local instance before starting. Never share credentials or expose this listener directly. Remote self-hosted installations should follow the separate source deployment instructions.

The package writes model assets, OAuth state and jobs beneath `CUBE_TTS_DATA_DIR` (defaults to your user data directory); `CUBE_TTS_MODEL_DIR` can select an existing verified model. The explicit install-model command fetches the pinned upstream archive and verifies its SHA-256. No download is performed during server startup. CLI mode is available via `cube-tts-mcp generate --manifest FILE --output-dir DIR`.

The original source is Apache-2.0. See THIRD-PARTY-NOTICES.md; model weights, phonemization data and installed runtime dependencies have their own licenses and are not bundled. Read SECURITY.md for trust boundaries. Human listening review is required. This is a trusted single-operator server, not a multi-tenant SaaS.

## Maintainer release steps for future versions

1. Confirm ownership/availability of the proposed npm scope and package name; adjust metadata together if needed.
2. Review the build-only CI result and source tarball. Review any new dependency findings; never publish failing candidates.
3. Build from the reviewed commit using `node scripts/stage-npm-candidate.mjs NEW_DIRECTORY`, then `npm pack --ignore-scripts` in that directory. The root source checkout retains its original private npm setting.
4. Only after explicit publication approval, sign in to npm on your own machine and publish the reviewed tarball using `npm publish ./reviewed-package.tgz --access public --tag preview` (npm may require 2FA).
5. Verify published package name, version and mcpName. Install the official mcp-publisher CLI; authenticate as basethic with `mcp-publisher login github`. Publish the reviewed metadata using `mcp-publisher publish registry/server.json`.
6. Verify the official Registry listing and its installation metadata. No remote endpoint is listed.

References: https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/quickstart.mdx and https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/package-types.mdx .
