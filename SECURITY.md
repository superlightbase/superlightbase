# Security policy

## Reporting a vulnerability

Use the [private reporting page](https://github.com/superlightbase/superlightbase/security/advisories/new) if GitHub makes it available. If private reporting is unavailable, open a public issue requesting a private contact channel. Keep that request limited to contact arrangements.

Do not post vulnerability details, reproduction steps, credentials, private logs, database dumps or customer data in public issues or pull requests. In a private report, include the affected version, deployment type, impact and a minimal reproduction using synthetic data.

## Deployment guidance

- Keep Studio and PostgreSQL on private interfaces. Use the HTTPS gateway for application traffic.
- Keep `slb.json`, `.env`, `deploy/secrets`, backup keys and session tokens out of Git and browser bundles.
- Apply explicit grants and row-level policies. Verify isolation with separate users.
- Test backups and restoration on isolated infrastructure before upgrading.

The project is in pre-1.0 development. Include the exact commit or version with any report.
