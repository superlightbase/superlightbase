# Superlightbase

[![Core release checks](https://github.com/superlightbase/superlightbase/actions/workflows/release.yml/badge.svg)](https://github.com/superlightbase/superlightbase/actions/workflows/release.yml)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

A self-hosted PostgreSQL backend for small servers and Raspberry Pi. The Go executable serves the API and **Superlightbase Studio**, a browser interface for managing your database, users, files and service health.

**Core 1.1.0** · [Documentation](https://superlightbase.github.io/docs/) · [Bahasa Indonesia](README.id.md) · [Changelog](CHANGELOG.md) · [Deployment](deploy/README.md)

## One-command Linux installation

For a fresh ARM64 or AMD64 host, install Docker Engine and Compose supporting `up --wait-timeout`, Bash, Python 3.9+, curl, OpenSSL, tar and sha256sum. Allow at least 2 GB of free space plus room for data. Run as a user with Docker access. [Review the installer](scripts/install.py) before running it.

Use the [official GHCR image](https://github.com/orgs/superlightbase/packages/container/package/core) for Linux ARM64 and AMD64. The installer pins the multi-platform digest. Omit `--ghcr` to build Core locally with BuildKit.

```sh
bash -o pipefail -c 'curl -qfsSL https://raw.githubusercontent.com/superlightbase/superlightbase/main/scripts/install.py | python3 -I - --ghcr'
```

This installs Core 1.1.0 and PostgreSQL in a new Compose project under `~/superlightbase`. The installer checks the release archive against its pinned SHA-256. Open [Studio](http://127.0.0.1:18090/) on the host or use an SSH tunnel. The HTTPS API listens on loopback port 8443. From the installation directory, run `docker compose exec core slb studio-admin admin@example.com` with your email address. Enter a password when prompted and sign in to Studio.

Existing projects and directories are refused. If startup fails after extraction, preserve the directory and secrets and check `docker compose ps` there. For upgrades, use the [deployment guide](deploy/README.md).

## Install a release

For Linux ARM64 or AMD64, use the deployment archive from [GitHub Releases](https://github.com/superlightbase/superlightbase/releases). Verify it against the trusted SHA256SUMS file before extracting it into an empty private directory. The archive includes both architectures. Docker Compose selects the appropriate binary. Skip the source build and follow the [Docker steps](#deploy-with-docker-compose).

Core 1.1.0 applies migrations 00016 and 00017. Stop older Core processes and back up PostgreSQL, storage, configuration and secrets before upgrading. Restore the pre-upgrade backup to roll back. After upgrading from 1.0.0, create the first Owner with `docker compose exec core slb studio-admin admin@example.com` using your own email. Preserve the Compose project name and volumes. See the [upgrade and rollback guide](deploy/README.md). The [two-hour Raspberry Pi test](benchmarks/load/results/0.9.9/endurance.md) used the 0.9.9 candidate.

## JavaScript and TypeScript

Install [@superlightbase/sdk](https://www.npmjs.com/package/@superlightbase/sdk) in your application directory.

```sh
npm install @superlightbase/sdk
```

The ESM client includes TypeScript declarations. See the [private notes example](https://superlightbase.github.io/docs/#auth) for sign-in and row-level security. Keep application keys on the server.

## Local project wizard

After building from source with `sh scripts/build-core.sh`, use a local PostgreSQL server that accepts TCP on `127.0.0.1`. The PostgreSQL user needs access to the `postgres` database and the `CREATEDB` privilege.

```sh
slb="$PWD/bin/slb"
mkdir -m 700 ../studio-project && cd ../studio-project && "$slb" setup
```

Open the private terminal link within 15 minutes. Choose a new project and database, check the PostgreSQL connection, enter Owner credentials and review before creating. Use `setup --port 8091` if the default Studio port 8090 is occupied. Enter the PostgreSQL port separately in the wizard.

**Create project** creates a new database, writes a private `slb.json`, applies migrations, creates the Owner and starts Core. Keep the link and file private. The file contains an API key and the PostgreSQL password if provided. This mode uses local storage. REST role provisioning remains a separate step using `scripts/enable-api.sql`. Restart with `"$slb" start` from the project directory.

The wizard never replaces a configuration or deletes databases. If setup is interrupted after creation, inspect the project directory. If configuration exists but Owner creation failed, use `start` and run `studio-admin EMAIL` in a second terminal. Test setup and restart with `python3 scripts/test-setup.py` from the repository root.

## Run locally

Use a dedicated PostgreSQL database. The first start applies database migrations. Use a local development account with permission to create databases, schemas and roles. Install Go as specified in [go.mod](go.mod), Node.js 22.12 or later, npm and PostgreSQL with its command-line tools.

```sh
git clone https://github.com/superlightbase/superlightbase.git
cd superlightbase
sh scripts/build-core.sh
createdb -h 127.0.0.1 superlightbase_core
./bin/slb init
./bin/slb start
```

The default connection uses PostgreSQL at `127.0.0.1:5432`. If your authentication settings differ, set `SLB_DATABASE_URL` in the server environment before starting Core. Keep the generated `slb.json` private.

Open [Studio](http://127.0.0.1:8090/) on the same machine. In a second terminal, check the server and create the Studio administrator once per database. Replace the example email and enter at least 12 characters at the password prompt.

```sh
curl -fsS http://127.0.0.1:8090/health
./bin/slb healthcheck --deep
./bin/slb studio-admin admin@example.com
```

To enable the REST API on the local development database, use the same development account in a second terminal. The script provisions the cluster-wide NOLOGIN roles `slb_api_user` and `slb_authenticated`. The optional notes example adds a table with per-user row-level security.

```sh
psql -X -h 127.0.0.1 -d superlightbase_core -f scripts/enable-api.sql
psql -X -h 127.0.0.1 -d superlightbase_core -f examples/notes.sql
```

Sign in with this account. Browser sessions last eight hours across reloads and menu changes. Sign out to revoke the current session. Emergency recovery with `--reset` replaces Owner credentials, disables Owner 2FA, clears Owner recovery codes and revokes all Studio browser sessions. Built-in backups exclude this account and its sessions. Create an administrator after restoring to a new database.

Migration 00017 preserves the existing administrator as the only Owner and invalidates legacy browser sessions. Back up PostgreSQL and stop older Core processes before upgrading. Built-in Studio backups exclude the entire admin team.

Open **My account** to edit the profile and password, revoke sessions, or enable authenticator verification. Confirm the QR setup within five minutes and store the eight single-use recovery codes offline. Sensitive changes require the current password and a fresh code when 2FA is active.

Only the Owner manages team membership. Admin manages project operations, Developer reads schema and logs, and Viewer monitors the overview and metrics. Data tools still require application credentials. Share initial passwords privately and have members change them on first use. Changing roles or removing members revokes their sessions.

Application users cannot sign in to Studio. CLI automation can still use 15-minute bearer tokens. Health, readiness, metrics and the API schema catalog remain accessible locally. Keep the port on loopback and use an SSH tunnel for remote access.

### Navigate Studio

Press ⌘K or Ctrl+K to search pages and tables available to your role. Use the arrow keys to select a result, Enter to open it, or Esc to close search. Collapse the sidebar on desktop or use the bottom navigation and menu on mobile. Settings saves your language and theme (light, dark or system) in the browser.

On Overview, choose requests per second, P95 latency, HTTP 5xx percentage, Core CPU usage or Go heap. Focus the chart and use the left and right arrows to inspect individual samples.

## Deploy with Docker Compose

For a fresh 1.1.0 installation on Linux ARM64 or AMD64, run these commands from the extracted release directory or from the repository root after building from source. Docker provides PostgreSQL and the HTTPS gateway for this installation.

```sh
sh deploy/up.sh
python3 deploy/verify.py 127.0.0.1 --expected-version 1.1.0
curl --cacert deploy/ca.crt https://127.0.0.1:8443/health
```

Studio is available at [localhost port 18090](http://127.0.0.1:18090/). Preserve the Compose project name, named volumes and `deploy/secrets` across upgrades. Read the [deployment and rollback guide in Indonesian](deploy/README.md) before changing an existing installation.

## What you can build

| Area | Capabilities | Example or guide |
| --- | --- | --- |
| Data API | REST CRUD, primary-key pagination, related rows and transactional RPC | [Point of sale](examples/pos.sql) |
| Authentication | User sessions, refresh rotation, OAuth, TOTP and recovery codes | [JavaScript and TypeScript SDK](packages/sdk/README.md) |
| Private data | PostgreSQL row-level security and per-user Realtime subscriptions | [Personal notes](examples/notes.sql) |
| Storage | Local files, S3-compatible storage and encrypted backups | [Storage guide](README.id.md#storage) |
| Operations | Schema previews, migrations, logs, metrics and readiness probes | [Recovery tests](benchmarks/load/README.md) |
| Integrations | Signed webhooks, read-only MCP access and an AI agent skill | [Agent guide](skills/superlightbase/SKILL.md) |

The API discovers explicitly granted tables with primary keys in the `slb_api` schema. Use the user's JWT for private rows. Review the grants and policies in the examples before applying them.

## Development

Core lives in [cmd/slb](cmd/slb) and [internal](internal). Studio lives in [apps/studio](apps/studio) and is embedded during the build. The Node.js application at the repository root is an earlier prototype with a separate API.

See [Contributing](CONTRIBUTING.md) for local checks and [Security](SECURITY.md) for reporting sensitive issues.

## License

Superlightbase is licensed under the [Apache License 2.0](LICENSE). Third-party dependencies retain their respective licenses.
