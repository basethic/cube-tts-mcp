# Security and deployment scope

Cube TTS MCP is source-only self-hosted software. The Cube.bg instance is private and is not offered to external users. There is no shared service or public inference API associated with this repository.

Run a separate instance per trusted operator/organization. All valid credentials are trusted with instance-wide job access; there is no user-level tenancy or authorization model. The MCP session is bound to the first authenticated client identity. Public protocol discovery does not grant tool access. Protect network ingress with a private network or an owner-controlled HTTPS reverse proxy, firewall, request limits and monitoring. Never expose a public anonymous inference service.

The listener defaults to loopback and rejects direct non-loopback binding. Three distinct operator-generated secrets are required for server startup (token and signing secret at least 32 characters, OAuth password at least 16). CLI usage does not require credentials. Use separate storage, filesystem permissions, process isolation, disk quotas, backups and rotation. Signed artifact URLs are bearer capabilities until expiry: do not log/share them. Do not use shared credentials between installations.

Default resource limits: pending jobs 4 (1–20), retained jobs 200 (1–1000), sessions 32 (1–128), idle session seconds 900 (60–3600), batch seconds 1800 (60–7200), item worker timeout 120 seconds. Set `CUBE_TTS_MAX_PENDING_JOBS`, `CUBE_TTS_MAX_RETAINED_JOBS`, `CUBE_TTS_MAX_SESSIONS`, `CUBE_TTS_SESSION_IDLE_SECONDS` and `CUBE_TTS_BATCH_TIMEOUT_SECONDS` as needed. Limit storage and proxy traffic separately. HTTP/MCP input limits and negative integration tests are part of CI. These controls are defense in depth, not a penetration-test certification.

Report vulnerabilities privately through GitHub private vulnerability reporting if enabled or contact the maintainer privately. Include affected version and reproduction; omit credentials, generated learner content and production host details. The first public source version is based on v0.5.8; the older private import is not a recommended deployment. Review advisories before each installation.
