# Self-hosting

A self-hosted Drippy has every feature. It is one container image, run twice (as the API and as the
worker), plus Postgres.

## Requirements

- A Linux server with Docker and Docker Compose (1 vCPU and 1 GB of RAM is enough for a small team)
- A domain name and HTTPS in front of it (Caddy, Traefik, nginx, or your host's load balancer)

## Install

```bash
git clone https://github.com/DrippyHQ/drippy.git
```

```bash
cd drippy
```

Create a `.env` file next to `docker-compose.yml`:

```bash
POSTGRES_PASSWORD=choose-a-long-random-password
APP_URL=https://drippy.example.com
SECURE_COOKIES=true
PORT=3000
SMTP_URL=smtp://user:password@smtp.example.com:587
MAIL_FROM=Drippy <drippy@example.com>
DRIPPY_SECRET_KEY=paste-32-or-more-random-characters-here
```

`openssl rand -base64 33` makes a good `DRIPPY_SECRET_KEY`. Keep a copy with your backups: without
it, nobody who turned on two-factor can sign in after a restore.

```bash
docker compose up -d
```

Point your HTTPS proxy at port 3000, open `APP_URL`, and create an account. Whoever creates a
workspace owns it. Invite your team from **People**.

Migrations run automatically when the API starts.

## Settings

Compose reads these from `.env`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | `drippy` | Database password. **Change it.** |
| `APP_URL` | `http://localhost:3000` | Public URL; used in invite links |
| `SECURE_COOKIES` | `false` | Set `true` when served over HTTPS |
| `PORT` | `3000` | Port the API publishes on the host |
| `DB_PORT` | `5432` | Port Postgres publishes on `127.0.0.1` (local tools only) |
| `DRIPPY_IMAGE` | `drippy:local` | Image to run; Compose builds it from the Dockerfile |
| `SMTP_URL` | empty | Mail server, e.g. `smtp://user:pass@host:587` or `smtps://user:pass@host:465`. Empty: emails are written to the API log instead (see [Email](#email)) |
| `MAIL_FROM` | `Drippy <drippy@localhost>` | Sender of every email |
| `REQUIRE_EMAIL_VERIFICATION` | `true` when `SMTP_URL` is set, else `false` | New accounts must confirm their email before creating a workspace |
| `DRIPPY_SECRET_KEY` | empty | Encrypts two-factor secrets in the database. **Set it** (32+ random characters) |

The container itself understands:

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | set by Compose | Postgres connection string |
| `HOST` | `0.0.0.0` in the image | Bind address |
| `PORT` | `3000` | Port inside the container |
| `MIGRATE` | on | Set `false` to stop `api` and `worker` from migrating on start; then run the `migrate` role yourself |
| `DB_POOL_SIZE` | `10` | Database connections per process |
| `WEB_DIST` | `/app/web` | Built web app to serve |

## Email

Drippy sends four kinds of email: the link that confirms a new account's address, password reset
links, workspace invites, and a security notice when a password or two-factor setting changes. Any
SMTP service works (Amazon SES, Postmark, Resend, Mailgun, your own server).

Without `SMTP_URL`, nothing is sent. Each email, link included, is printed in the API log
(`docker compose logs api`), email verification is not required, and invite links are shown to the
person who creates them. The `drippy admin` commands cover the rest:

```bash
docker compose run --rm api admin user:reset-link --email someone@example.com
docker compose run --rm api admin user:verify-email --email someone@example.com
```

## Two-factor authentication

Everyone can turn on two-factor sign-in (an authenticator app, plus ten one-time recovery codes) from
**Your account**. If someone loses both their phone and their recovery codes, check it is really them,
then:

```bash
docker compose run --rm api admin user:2fa-reset --email someone@example.com
```

## Upgrade

Back up first (below), then:

```bash
git pull
```

```bash
docker compose up -d --build
```

The new API applies migrations on start.

## Back up and restore

Data lives in the `db` volume. Back it up with `pg_dump`:

```bash
docker compose exec -T db pg_dump -U drippy -Fc drippy > drippy-$(date +%F).dump
```

Restore into an empty database:

```bash
docker compose exec -T db pg_restore -U drippy -d drippy --clean --if-exists < drippy-2026-12-09.dump
```

Run backups nightly (cron) and keep copies off the server. Test a restore now and then.

## Scale

The API is stateless and live updates travel through Postgres, so you can run more API copies
behind your proxy and more workers as needed. Postgres is the only thing that has to grow.

## Logs and health

```bash
docker compose logs -f api worker
```

`GET /api/health` answers `{ "ok": true }`; Compose's health check uses it.

## Not in v1 yet

- File attachments, and so no object storage in the Compose file.
- The Drippy Console (browser-based install and upgrades) described in the founding plan.
