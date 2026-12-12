# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| Latest 1.x release | Yes, once v1.0.0 is published |
| Latest published beta | Best-effort fixes on `main`, released in the next beta |
| Older betas, release candidates and earlier releases | No |

No stable release is published yet. See the [versioning policy](docs/operate/versioning.md).

## Reporting a vulnerability

Report privately through GitHub: on the repository's **Security** tab, choose **Report a
vulnerability**. This is the only private reporting channel; no email address is published.

If that button is not shown, private reporting is not active for the repository. Open a public
issue that asks the maintainer for a private contact and says nothing else about the problem.

Do not include secrets, credentials, private collection data, or exploit details in a public issue.
No response time is promised.

## Security model

Florabase uses backend-owned local accounts, opaque PostgreSQL-backed sessions in HttpOnly cookies,
same-origin checks, and session-bound CSRF tokens. Public deployments require an operator-managed
HTTPS reverse proxy and exact canonical-origin configuration. See the detailed
[security architecture](docs/operate/security.md) and [installation guide](docs/operate/installation.md).

Personal access tokens for the [stable API](docs/reference/public-api.md) start with `fbt_` so
secret scanners can recognise them. Florabase shows a token once and stores only its SHA-256
digest. Tokens reach only the stable operations, cannot manage tokens or the password, and can be
revoked one by one in Settings; the offline password reset revokes all of them. Treat a token like
a password: keep it out of shell history, logs and repositories, and revoke it if it leaks.

Never commit `.env`, database dumps, uploads, access tokens, or real credentials. If a secret is
exposed, revoke or rotate it immediately and remove it from current and historical publication as
appropriate; deleting only the latest file is not sufficient.
