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
| `APP_URL` | `http://localhost:3000` | Public URL; used in invite links, and by AI assistants to find the MCP server and sign in ([AI assistants](assistants.md)) |
| `SECURE_COOKIES` | `false` | Set `true` when served over HTTPS |
| `PORT` | `3000` | Port the API publishes on the host |
| `DB_PORT` | `5432` | Port Postgres publishes on `127.0.0.1` (local tools only) |
| `DRIPPY_IMAGE` | `drippy:local` | Image to run; Compose builds it from the Dockerfile |
| `SMTP_URL` | empty | Mail server, e.g. `smtp://user:pass@host:587` or `smtps://user:pass@host:465`. Empty: emails are written to the API log instead (see [Email](#email)) |
| `MAIL_FROM` | `Drippy <drippy@localhost>` | Sender of every email |
| `REQUIRE_EMAIL_VERIFICATION` | `true` when `SMTP_URL` is set, else `false` | New accounts must confirm their email before creating a workspace |
| `DRIPPY_SECRET_KEY` | empty | Encrypts two-factor secrets in the database. **Set it** (32+ random characters) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | empty | Turns on "Continue with Google" (see [Sign in with Google](#sign-in-with-google)) |
| `MAX_UPLOAD_MB` | `25` | Largest attachment, in MB |
| `WEBHOOK_ALLOW_PRIVATE` | `true` | Let webhooks call private and local addresses (an n8n on the same network). Set `false` on a server shared by several organisations |
| `S3_BUCKET` | empty | Store attachments in this S3-compatible bucket instead of the `files` volume (see [Files](#files)) |
| `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` | | The bucket's region, endpoint (leave empty for AWS), keys, and path-style URLs (MinIO needs `true`) |

The container itself understands:

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | set by Compose | Postgres connection string |
| `HOST` | `0.0.0.0` in the image | Bind address |
| `PORT` | `3000` | Port inside the container |
| `MIGRATE` | on | Set `false` to stop `api` and `worker` from migrating on start; then run the `migrate` role yourself |
| `DB_POOL_SIZE` | `10` | Database connections per process |
| `WEB_DIST` | `/app/web` | Built web app to serve |
| `STORAGE_DIR` | `/data/files` in the image | Folder for attachments and profile photos when `S3_BUCKET` is empty |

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

## Sign in with Google

Optional. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials):

1. Set up the OAuth consent screen (External, app name "Drippy" or yours, scopes `openid`, `email`,
   `profile`).
2. Create credentials › OAuth client ID › Web application, with the authorised redirect URI
   `<APP_URL>/api/auth/google/callback` (for example `https://work.example.com/api/auth/google/callback`).
3. Put the client ID and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` and restart.

The sign-in and sign-up pages then show **Continue with Google**. A Google sign-in uses the account
with the same email (linking it), or creates one with no password; people can add a password later
under **Your account**. Two-factor still applies. If an account with that email was never confirmed,
Google's confirmation wins: its password is removed and its sessions end, so nobody can hold an
address they don't own.

## Files

Attachments go to the `files` Docker volume by default, which is all a single server needs. To keep
them in object storage instead (Amazon S3, Cloudflare R2, Backblaze B2, MinIO, DigitalOcean
Spaces…), create a private bucket and set `S3_BUCKET`, `S3_REGION`, the keys, and for anything but
AWS, `S3_ENDPOINT`. Files are never public: every download goes through the API, which checks that
the person can see the task.

Files are stored as `<workspace id>/<attachment id>`. When an attachment, task, List, Space or
workspace is deleted, the worker deletes its files within ten minutes.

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

Back up the attachments too (skip this if they are in S3, which keeps its own copies):

```bash
docker run --rm -v drippy_files:/files -v "$PWD":/backup alpine tar czf /backup/files-$(date +%F).tgz -C /files .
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

## What a self-hosted Drippy does not include

The Drippy Console (browser-based fleet installs, upgrades and backups) runs Drippy Cloud and is not
part of the public core. A single server upgrades with `git pull` and `docker compose up -d --build`
and backs up as described above, which is all one team needs.
