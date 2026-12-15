# Contributing to Superlightbase

Start from `main` and use a focused branch. For a bug, include a minimal reproduction with synthetic data, the Core version, operating system and PostgreSQL version. Follow [Security](SECURITY.md) for sensitive reports.

## Local checks

Install the Go toolchain in [go.mod](go.mod), Node.js 22.12 or later, npm, Python 3, OpenSSL, curl and PostgreSQL 17 or 18. Include the PostgreSQL server tools in PATH. Run the tests as an unprivileged user.

```sh
sh scripts/build-core.sh
go test ./...
go vet ./...
(cd apps/studio && node --test ./*.test.js)
(cd packages/sdk && npm ci && npm test)
sh scripts/test-core.sh
```

The integration suite creates a disposable PostgreSQL cluster and uses loopback connections. Keep development and production credentials out of test environments. The full `sh scripts/release-check.sh` suite also needs zip and shasum. It exercises session handling, mail, OAuth, MFA, webhooks, recovery and pagination.

For a release candidate, use the [Docker test instructions](README.id.md#core-100-dan-verifikasi-paket) on a disposable Linux host. Only run trusted archives. These tests start and remove their own containers and volumes.

## Pull requests

- Explain the user-visible change and any compatibility implications.
- Format Go files with gofmt. Keep Studio text available in English and Indonesian.
- Test successful and denied access when changing permissions or data boundaries.
- Include upgrade and recovery notes for schema changes.
- Review your diff for credentials, local addresses, personal paths and data before pushing.
