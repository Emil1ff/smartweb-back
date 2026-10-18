# Azure backend deployment

This deployment runs the NestJS API, PostgreSQL and Redis on one Ubuntu VM.
PostgreSQL and Redis remain inside the Docker network. The repository Nginx
configuration currently exposes the API over port `80`; production OAuth and
Resend webhooks require a public domain with HTTPS termination. Terminate TLS at
an Azure/Cloudflare edge or extend Nginx with a managed certificate before
enabling either integration.

Transactional email has an additional rollout contract. Read
[EMAIL-DELIVERY.md](EMAIL-DELIVERY.md) before deploying the Resend migrations or
activating the provider.

## Target VM

- Ubuntu Server 24.04 LTS
- `B1ms` (1 vCPU, 2 GiB RAM) or another VM with at least 2 GiB RAM
- 30 GiB Standard SSD
- Inbound ports: SSH (22), HTTP (80), and HTTPS (443) when TLS terminates on the
  VM. If an external edge terminates TLS, restrict the VM origin according to
  that provider's network guidance.
- Azure spending limit must remain enabled

## First deployment

Install Git and Docker on the VM, copy or clone the repository, and enter the
backend directory. Then create the production environment file:

```bash
cp .env.production.example .env.production
chmod 600 .env.production
nano .env.production
```

Replace every active `REPLACE_...`, `SERVER_PUBLIC_IP`, and example domain
value. Generate independent secrets on the VM with:

```bash
openssl rand -hex 32
```

Create a different generated value for every secret placeholder. Never copy a
development hash key into production, never reuse
`PLATFORM_SECRETS_MASTER_KEY` as `EMAIL_DELIVERY_HASH_KEY`, and never print the
finished environment file. The explicit copy/edit flow in this runbook is the
authoritative path. The historical `scripts/deploy-azure.sh` helper does not
implement the backup, placeholder, exact-release and no-old-binary gates in this
document and must not be used for a production update.

Before starting the stack, the following command must return no output. It
checks unresolved active placeholders without displaying configured values:

```bash
if grep -Eq '^[A-Z][A-Z0-9_]*=.*(REPLACE_|SERVER_PUBLIC_IP|your-domain)' .env.production; then
  echo 'Unresolved production environment placeholder' >&2
  exit 1
fi
```

Start the stack:

```bash
docker compose -f docker-compose.prod.yml config --quiet
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml logs -f app
```

Verify these URLs:

```text
https://api.your-domain.tld/api/health/live
https://api.your-domain.tld/api/health/ready
https://api.your-domain.tld/docs
```

## Updates

### Preflight and recoverable backup

Run the repository release gates before pushing the intended commit:

```bash
npm ci
npm run check
npm audit --omit=dev
npm run test:db:upgrade
ENV_FILE=.env.production.example docker compose -f docker-compose.prod.yml config --quiet
```

On the VM, verify that the checkout is on the intended branch and that there is
enough free space. Do not proceed from a dirty server checkout:

```bash
git status --short
git branch --show-current
git rev-parse HEAD
df -h
docker compose -f docker-compose.prod.yml ps
```

Create a restricted backup before pulling or applying migrations. The command
below stores a PostgreSQL custom-format dump, the current release SHA and a
permission-preserving environment backup without printing secrets:

```bash
set -euo pipefail
umask 077
release_backup="/home/azureuser/backups/smart-back-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$release_backup"
chmod 700 "$release_backup"
git rev-parse HEAD > "$release_backup/release-before.txt"
cp --preserve=mode .env.production "$release_backup/.env.production"
docker compose -f docker-compose.prod.yml exec -T postgres \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  < /dev/null \
  > "$release_backup/database.dump"
test -s "$release_backup/database.dump"
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_restore --list < "$release_backup/database.dump" \
  > "$release_backup/database.restore-list.txt"
test -s "$release_backup/database.restore-list.txt"
sha256sum "$release_backup/database.dump" \
  > "$release_backup/database.dump.sha256"
```

Keep the existing PostgreSQL, Redis and file volumes. Never use `down -v` during
an update.

### Exact release transfer when the VM cannot authenticate to Git

Do not add a personal access token to the VM merely to make `git pull` work.
Create a verified bundle from the already pushed local `main`, copy it over SSH,
and fast-forward the existing deployment branch to the exact SHA:

```bash
# trusted workstation
set -euo pipefail
git switch main
test -z "$(git status --porcelain)"
git fetch origin
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)"
release_sha="$(git rev-parse HEAD)"
bundle_file="smart-back-${release_sha}.bundle"
git bundle create "$bundle_file" main
git bundle verify "$bundle_file"
ssh azureuser@SERVER_PUBLIC_IP 'install -d -m 700 /home/azureuser/releases'
scp "$bundle_file" azureuser@SERVER_PUBLIC_IP:/home/azureuser/releases/

# VM, inside /home/azureuser/smart-back
set -euo pipefail
test "$(git branch --show-current)" = 'deploy-production'
test -z "$(git status --porcelain)"
release_sha='PASTE_THE_VERIFIED_40_CHARACTER_SHA'
bundle_file="/home/azureuser/releases/smart-back-${release_sha}.bundle"
test -f "$bundle_file"
chmod 600 "$bundle_file"
git bundle verify "$bundle_file"
git fetch "$bundle_file" main
test "$(git rev-parse FETCH_HEAD)" = "$release_sha"
git merge-base --is-ancestor HEAD FETCH_HEAD
git merge --ff-only FETCH_HEAD
test "$(git rev-parse HEAD)" = "$release_sha"
test -z "$(git status --porcelain)"
```

The bundle is transport only; `origin/main` remains the source of truth and the
release SHA must already exist there. Keep bundle and backup filenames
release-specific so a later deploy cannot accidentally reuse an older artifact.

### Environment merge

An existing `.env.production` is intentionally not overwritten by the deploy
script. After the exact release has been transferred, compare variable names;
the following command does not print values:

```bash
comm -23 \
  <(grep -E '^[A-Z][A-Z0-9_]*=' .env.production.example | cut -d= -f1 | sort -u) \
  <(grep -E '^[A-Z][A-Z0-9_]*=' .env.production | cut -d= -f1 | sort -u)
```

For this release, confirm at minimum:

- `EMAIL_DELIVERY_HASH_KEY` is a new random 32-byte/64-hex production secret;
- `EMAIL_DELIVERY_HASH_KEY_VERSION=1` and
  `EMAIL_DELIVERY_HASH_PREVIOUS_KEYS={}` for the first key;
- `RETENTION_EMAIL_DELIVERY_DAYS` and `RETENTION_EMAIL_EVENT_DAYS` are set;
- the existing `PLATFORM_SECRETS_MASTER_KEY` remains unchanged, because it
  decrypts provider credentials already stored in the database;
- `SMTP_ENABLED=false` while Resend is intended to own production delivery;
- `CORS_ORIGINS`, `APP_FRONTEND_URL`, callback URLs and public domains use the
  real HTTPS hosts.

On a future hash-key rotation, increment the version and retain the exact old
key in `EMAIL_DELIVERY_HASH_PREVIOUS_KEYS` until all rows using it expire. The
full rotation procedure is in [EMAIL-DELIVERY.md](EMAIL-DELIVERY.md).

### No-old-binary migration window

The release migration chain `20261018130000` through `20261018210000` includes
the platform-billing and email-delivery contracts, immutable release protection,
SmartCare clinical identity/care-team tables and a forward-only Prisma drift
reconciliation.
It must be applied while the old app binary is stopped. After these migrations,
an old image is not a safe application-only rollback; recovery requires the
verified pre-deploy database dump together with the old source and environment.
Build first, then stop only the public application services, run migrations
with the new image, and start the new app. Keep the strict shell that created
`release_backup` open for this sequence; the guard below refuses an unset or
missing backup directory:

```bash
: "${release_backup:?release backup path is not set}"
test -d "$release_backup"
docker compose -f docker-compose.prod.yml config --quiet
docker compose -f docker-compose.prod.yml build app
docker compose -f docker-compose.prod.yml stop nginx app
docker compose -f docker-compose.prod.yml exec -T postgres \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  < /dev/null \
  > "$release_backup/database-final.dump"
test -s "$release_backup/database-final.dump"
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_restore --list < "$release_backup/database-final.dump" \
  > "$release_backup/database-final.restore-list.txt"
test -s "$release_backup/database-final.restore-list.txt"
sha256sum "$release_backup/database-final.dump" \
  > "$release_backup/database-final.dump.sha256"
docker compose -f docker-compose.prod.yml run --rm --no-deps app ./node_modules/.bin/prisma migrate deploy < /dev/null
docker compose -f docker-compose.prod.yml run --rm --no-deps app ./node_modules/.bin/prisma migrate status < /dev/null
docker compose -f docker-compose.prod.yml up -d app
docker compose -f docker-compose.prod.yml up -d nginx
```

PostgreSQL and Redis stay running during this window. The normal application
entrypoint also runs the image-local Prisma CLI's `migrate deploy`, then the
compiled seed, before NestJS starts, so the second migration/seed run is
idempotent and does not download packages at runtime. The final image is built
with `npm ci --omit=dev`; test/build tools are not shipped. Do not use `npx` with
an unpinned download, do not use `prisma db push` in production, and do not
restart an old image after the new migration chain has been applied.

### Post-deploy verification

Replace the host below with the real public API domain:

```bash
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs --tail=200 app
curl -fsS https://api.your-domain.tld/api/health/live >/dev/null
curl -fsS https://api.your-domain.tld/api/health/ready >/dev/null
curl -fsS https://api.your-domain.tld/docs-json >/dev/null
```

All containers must be healthy and every `curl` command must exit successfully.
Inspect logs for migration, environment validation and startup failures without
copying secret-bearing environment data into tickets or chat.

If the frontend proxies the backend under `/api`, verify both the origin and the
frontend edge. Netlify needs an exact `/api/docs-json -> ORIGIN/docs-json` rule
before the general `/api/* -> ORIGIN/api/:splat` rule:

```bash
# VM/origin
curl -fsS http://127.0.0.1/api/health/live >/dev/null
curl -fsS http://127.0.0.1/api/health/ready >/dev/null
curl -fsS http://127.0.0.1/docs-json >/dev/null

# frontend HTTPS edge
curl -fsS https://frontend.example/api/health/live >/dev/null
curl -fsS https://frontend.example/api/health/ready >/dev/null
curl -fsS https://frontend.example/api/docs-json >/dev/null
```

### Resend activation after deployment

Deployment alone does not activate email delivery:

1. Verify the sending domain's SPF and DKIM records in Resend; DMARC is strongly
   recommended.
2. Configure the exact public webhook URL
   `https://api.your-domain.tld/api/webhooks/email/resend` and subscribe to the
   lifecycle events listed in [EMAIL-DELIVERY.md](EMAIL-DELIVERY.md).
3. As a Root user, save `From`, optional `Reply-To`, the restricted API key and
   webhook signing secret in **Platform > Integrations > Resend**.
4. Send a real test to an explicitly selected operator address. API acceptance
   is not mailbox delivery; confirm the signed lifecycle result and inbox.
5. Activate Resend only after the test succeeds. Activation displaces the
   current `MAIL_DELIVERY` provider.

Do not use `onboarding@resend.dev`, a personal Gmail account, localhost, plain
HTTP or a relative webhook path as the production delivery setup.

## Operations

```bash
# Status
docker compose -f docker-compose.prod.yml ps

# Application logs
docker compose -f docker-compose.prod.yml logs --tail=200 app

# Stop without deleting database data
docker compose -f docker-compose.prod.yml down

```

Never run `docker compose ... down -v` on the production stack. Never commit
`.env.production`. Add HTTPS and a domain before enabling Google
OAuth or Resend in a public environment. A code push, provider account creation,
API-key creation and real test send are separate operational actions and must
not be recorded as completed until they actually succeed.
