# Changelog

These entries summarize development milestones. The current candidate is 0.9.9. Earlier versions are listed for context and may not have published GitHub releases.

## 0.9.9 — Release candidate

- Added a deployment preflight check for missing secrets, unsafe file permissions and exposed service ports.
- Added a clean Docker installation test and a 0.9.8 to 0.9.9 upgrade and rollback drill.
- Added release automation for Core, Studio, the SDK and the agent skill.
- Made the emulator SSH destination explicit through `--host` or `SLB_EMULATOR_HOST`.
- Added English project documentation and the Apache 2.0 license.

The database schema is unchanged from 0.9.8. See the [upgrade guide](deploy/README.md) before replacing a deployment.

## 0.9.8

- Added local readiness reporting, Storage directory checks and recovery tests for PostgreSQL, Core and S3.

## 0.9.7

- Added primary-key pagination, SDK 0.8.3 and transaction queue metrics.

## 0.9.6

- Added performance charts, configurable PostgreSQL connection limits and Raspberry Pi load tests.

## 0.9.5

- Added Linux ARM64 and AMD64 deployment packages with private PostgreSQL, HTTPS and health checks.

## 0.9.0–0.9.4

- Added signed database webhooks, an agent skill, read-only MCP tools, scoped agent credentials and migration previews with guarded rollback.

## 0.1–0.8

- Introduced Go Core, PostgreSQL migrations, REST, authentication, Studio, Storage, encrypted backups, Realtime and the JavaScript SDK.
- Added email verification, OAuth and TOTP-based multi-factor authentication.
