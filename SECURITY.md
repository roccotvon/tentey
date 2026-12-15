# Security

Please report vulnerabilities privately to **roccos@provarion.ai**, not in a public issue. Include steps to reproduce. You'll get a reply within a few days.

How Tentey protects data:

- Every table has Postgres row-level security; accounts read only their own notes and teams they belong to.
- Audio is deleted once its note is written.
- Email sign-in uses OAuth with PKCE on the device; tokens stay in the iPhone keychain and the server never sees them. Scopes are send-only.
- MCP connector keys are stored only as SHA-256 hashes.
