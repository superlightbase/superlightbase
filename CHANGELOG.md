# Changelog

## 1.1.0

- Added a local setup wizard, Studio sign-in with email and password, device session management, authenticator verification and recovery codes.
- Added Owner, Admin, Developer and Viewer roles. Studio navigation reflects each role's access.
- Redesigned the overview with interactive metrics, keyboard search, mobile navigation and system, light and dark themes.
- Migrations 00016 and 00017 add Studio accounts. Stop older Core processes and back up PostgreSQL, storage and secrets before upgrading. Create the first Owner with `slb studio-admin EMAIL` when upgrading from 1.0.0. An existing 00016 account becomes Owner and browser sessions must sign in again. See [deployment notes](deploy/README.md).

## 1.0.0

- Core packages the PostgreSQL REST API, authentication, Realtime, Storage and Studio in one executable for Linux ARM64 and AMD64.
- The JavaScript SDK remains at 0.8.3. The Superlightbase agent skill is packaged separately with Core 1.0.0.
- Added a two-hour Raspberry Pi endurance test with session rotation. The [recorded results](benchmarks/load/results/0.9.9/endurance.md) are for 0.9.9.
- Fixed the isolated benchmark setup to include deployment preflight checks. Added a 0.9.9 to 1.0.0 upgrade and rollback drill.

The API and database schema are unchanged from 0.9.9. Review the [deployment guide](deploy/README.md) before upgrading.

Earlier development milestones may not have corresponding GitHub releases.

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
