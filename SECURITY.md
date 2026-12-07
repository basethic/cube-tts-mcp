# Security policy

This version is a private review baseline. Do not expose it to untrusted clients or the public internet until the dependency and integration checks in PUBLICATION-CHECKLIST.md are complete. It is designed for a controlled, single-tenant environment, not a shared public service.

Report suspected vulnerabilities privately through GitHub's private vulnerability reporting feature if enabled, or contact the repository owner privately. Do not include production secrets or private learning content in public issues. Include the affected version, a minimal reproduction, and observed impact.

Known release gate: the pinned MCP SDK 1.30.0 must be upgraded to a supported patched version and its input limits configured before public release. See the upstream SDK security advisories. Do not assume updating a dependency alone establishes security.
