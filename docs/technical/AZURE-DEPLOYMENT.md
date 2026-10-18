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
finished environment file. The deployment helper can generate a baseline only
when `.env.production` does not already exist; the explicit copy/edit flow above
remains the auditable path.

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
release_backup="/home/azureuser/backups/smart-back-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$release_backup"
chmod 700 "$release_backup"
git rev-parse HEAD > "$release_backup/release-before.txt"
cp --preserve=mode .env.production "$release_backup/.env.production"
docker compose -f docker-compose.prod.yml exec -T postgres \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > "$release_backup/database.dump"
test -s "$release_backup/database.dump"
```

Keep the existing PostgreSQL, Redis and file volumes. Never use `down -v` during
an update.

### Environment merge for the email release

An existing `.env.production` is intentionally not overwritten by the deploy
script. Pull the exact release after the backup, then compare variable names;
the following commands do not print values:

```bash
git pull --ff-only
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

The release migration chain `20261018130000` through `20261018194000` includes
the platform-billing contract migration as well as the email-delivery schema.
It must be applied while the old app binary is stopped. After these migrations,
an old image is not a safe application-only rollback; recovery requires the
verified pre-deploy database dump together with the old source and environment.
Build first, then stop only the public application services, run migrations
with the new image, and start the new app:

```bash
docker compose -f docker-compose.prod.yml config --quiet
docker compose -f docker-compose.prod.yml build app
docker compose -f docker-compose.prod.yml stop nginx app
docker compose -f docker-compose.prod.yml run --rm --no-deps app ./node_modules/.bin/prisma migrate deploy
docker compose -f docker-compose.prod.yml run --rm --no-deps app ./node_modules/.bin/prisma migrate status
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

# Destructive: also deletes PostgreSQL and Redis volumes
docker compose -f docker-compose.prod.yml down -v
```

Never commit `.env.production`. Add HTTPS and a domain before enabling Google
OAuth or Resend in a public environment. A code push, provider account creation,
API-key creation and real test send are separate operational actions and must
not be recorded as completed until they actually succeed.
