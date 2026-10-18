# Azure backend deployment

This deployment runs the NestJS API, PostgreSQL and Redis on one Ubuntu VM.
PostgreSQL and Redis remain inside the Docker network. The repository Nginx
configuration currently exposes the API over port `80`; production OAuth and
Resend webhooks require a public domain with HTTPS termination. Terminate TLS at
an Azure/Cloudflare edge or extend Nginx with a managed certificate before
enabling either integration. The Netlify browser edge being HTTPS does **not**
encrypt Netlify-to-origin traffic when its rewrite target is an `http://` VM
address. Bearer tokens and tenant payloads still cross that hop in cleartext;
therefore authenticated production traffic remains a security/release-readiness
blocker until the origin uses standard `443` TLS or a private/authenticated
managed TLS path. Do not describe an HTTP-origin rollout as transport-hardened
or production-ready.

Transactional email has an additional rollout contract. Read
[EMAIL-DELIVERY.md](EMAIL-DELIVERY.md) before deploying the Resend migrations or
activating the provider.

Release-safe field migrations also have a separate state, write-fence and
operator contract. Read
[SCHEMA-CHANGE-WORKFLOW.md](SCHEMA-CHANGE-WORKFLOW.md) before deploying
`20261018230000_release_safe_schema_change_plans` or enabling its Studio UX.

## Target VM

- Ubuntu Server 24.04 LTS
- `B1ms` (1 vCPU, 2 GiB RAM) or another VM with at least 2 GiB RAM
- 30 GiB Standard SSD
- Inbound ports: SSH (22), HTTP (80), and HTTPS (443) when TLS terminates on the
  VM. If an external edge terminates TLS, restrict the VM origin according to
  that provider's network guidance.
- Azure spending limit must remain enabled

### Remaining origin-TLS gate

The current demo VM is not yet on this target: Azure effective network rules do
not admit public `443`, the Compose Nginx service publishes only `80`, and the
frontend rewrite still targets the origin with HTTP. Close the gate as a
separate two-phase change so a missing certificate cannot prevent Nginx from
starting:

1. confirm the Azure public IP is static and add an inbound TCP `443` allow rule
   to every effective NIC/subnet NSG before advertising HTTPS;
2. keep `80` available for HTTP-01 and first add a dedicated ACME webroot mount
   and `/.well-known/acme-challenge/` location without redirecting existing
   traffic;
3. obtain a certificate and verify direct origin HTTPS without `-k`; a normal
   API domain with managed renewal is preferred;
4. only after that switch both Netlify proxy targets to the HTTPS origin and
   verify health, docs and authenticated traffic through the edge;
5. retain the ACME exception, enable renew/reload automation and alert before
   expiry, then redirect non-ACME HTTP traffic.

Let's Encrypt also supports public-IP certificates, but they are short-lived
(160 hours) and require Certbot `5.4+` for IP webroot issuance. Ubuntu 24.04's
older apt package is not sufficient for that path. Use the current snap client,
an explicit deploy hook that validates and reloads Nginx, and a successful
renewal dry run before relying on an IP certificate. See the official
[IP-certificate/Certbot guidance](https://letsencrypt.org/2026/03/11/shorter-certs-certbot)
and [general-availability notice](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability).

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

### Repository CI and release evidence

The backend `Backend CI` workflow runs on pull requests and pushes to `main` or
`master`, with read-only repository permissions and superseded-run cancellation.
Its current jobs are:

- `quality`: locked install, Prisma generate/validate, changed-TypeScript
  formatting check, non-mutating lint, production type-check, unit tests, build,
  production dependency audit and Compose manifest validation;
- `database-contracts`: PostgreSQL 16 + Redis 7, legacy-upgrade verification,
  clean E2E database preparation, release-safe schema-plan DB guard audit, API
  E2E and immutable-release DB audit;
- `release-audit`: isolated main/retention test databases, compiled server health
  gate, MVP HTTP matrix and account-billing audit. The MVP record-engine phase
  includes the schema-change API happy path; the focused schema-plan DB trigger/
  partial-index audit runs separately in `database-contracts` after database
  preparation. The standalone schema-change API alias is intentionally not run
  again because it invokes the same full record-engine audit.

The frontend workflow independently runs locked install, lint, its complete test
suite, AZ/EN/RU locale JSON/key parity, build and production dependency audit.

Workflow YAML is not deployment evidence. Do not write “all checks green”,
“required status check enabled” or “production live” without the corresponding
GitHub run, branch-protection setting, hosting-provider result and live probes.
A push may trigger those systems; it does not prove their outcome.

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

### Retired SmartCare phase-1 preflight

Before deploying a build that contains the vertical-agnostic appointment
provider, count legacy config and retained storage without printing full config
or business rows:

```bash
docker compose -f docker-compose.prod.yml exec -T postgres sh -c \
  'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
WITH appointment_installations AS (
  SELECT
    status,
    COALESCE(config ? 'requireCareRelationship', false) AS has_legacy_key,
    config -> 'requireCareRelationship' AS legacy_value
  FROM "ApplicationCapability"
  WHERE "capabilityKey" = 'scheduling.appointments'
)
SELECT
  status,
  count(*) AS total,
  count(*) FILTER (WHERE has_legacy_key) AS with_legacy_key,
  count(*) FILTER (WHERE legacy_value = 'false'::jsonb) AS safe_false,
  count(*) FILTER (WHERE legacy_value = 'true'::jsonb) AS blocked_true,
  count(*) FILTER (
    WHERE has_legacy_key
      AND legacy_value IS DISTINCT FROM 'false'::jsonb
      AND legacy_value IS DISTINCT FROM 'true'::jsonb
  ) AS blocked_malformed
FROM appointment_installations
GROUP BY status
ORDER BY status;

WITH current_release_capabilities AS (
  SELECT
    application.id AS application_id,
    application."publishedVersion" AS published_version,
    capability -> 'config' AS config
  FROM "Application" AS application
  JOIN "PublishedVersion" AS release
    ON release."applicationId" = application.id
   AND release.version = application."publishedVersion"
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(release."capabilityManifest" -> 'capabilities') = 'array'
        THEN release."capabilityManifest" -> 'capabilities'
      ELSE '[]'::jsonb
    END
  ) AS manifest_entry(capability)
  WHERE application."publishedVersion" > 0
    AND capability ->> 'key' = 'scheduling.appointments'
)
SELECT
  count(*) AS current_release_appointments,
  count(*) FILTER (
    WHERE COALESCE(config ? 'requireCareRelationship', false)
  ) AS with_legacy_key,
  count(*) FILTER (
    WHERE config -> 'requireCareRelationship' = 'false'::jsonb
  ) AS safe_false,
  count(*) FILTER (
    WHERE config -> 'requireCareRelationship' = 'true'::jsonb
  ) AS blocked_true,
  count(*) FILTER (
    WHERE COALESCE(config ? 'requireCareRelationship', false)
      AND config -> 'requireCareRelationship' IS DISTINCT FROM 'false'::jsonb
      AND config -> 'requireCareRelationship' IS DISTINCT FROM 'true'::jsonb
  ) AS blocked_malformed
FROM current_release_capabilities;

SELECT
  (SELECT count(*) FROM "PatientProfile") AS patient_profiles,
  (SELECT count(*) FROM "PractitionerProfile") AS practitioner_profiles,
  (SELECT count(*) FROM "CareTeamAssignment") AS care_team_assignments,
  (
    SELECT count(*)
    FROM "CapabilityAppointment"
    WHERE "patientProfileId" IS NOT NULL
       OR "practitionerProfileId" IS NOT NULL
  ) AS linked_appointments;
SQL
```

Record these counts with the release evidence. `blocked_true` and
`blocked_malformed` must be zero in both current installation state and current
published manifests before generic appointment runtime is accepted. If either is
non-zero, use the normal versioned API: suspend the active installation, PATCH a
complete replacement config that **omits** `requireCareRelationship`, reactivate,
publish a new immutable release, and rerun the query plus an appointment smoke
test. The retired key is not accepted by new update input; an existing exact
`false` value may run temporarily but must be omitted at the next config change.
There is no remediation UI and direct SQL update is forbidden.

Non-zero profile/assignment/link counts are not permission to delete or null the
rows. Preserve phase-1 storage, export tenant-scoped data, measure impact, verify
a restore drill, and obtain explicit approval for a separate forward-only
migration. Until then, a legacy-linked appointment fails reschedule with
`APPOINTMENT_LEGACY_LINK_MIGRATION_REQUIRED`; a published `true`/malformed legacy
config fails all appointment runtime access with
`APPOINTMENT_LEGACY_CONFIG_MIGRATION_REQUIRED`.

The production read-only phase-1 preflight run on 2026-10-18 returned
`0|0|0|0|0|0`: installations containing the legacy key `0`, strict `true`
installations `0`, patient profiles `0`, practitioner profiles `0`, care-team
assignments `0`, and legacy-linked appointments `0`. This is evidence for that
snapshot only; every deployment must collect fresh counts, including the current
published-manifest query above.

### No-old-binary migration window

The historical release migration chain `20261018130000` through
`20261018210000` includes the platform-billing and email-delivery contracts,
immutable release protection, the now-retired SmartCare prototype's clinical
identity/care-team tables, and a forward-only Prisma drift reconciliation. The
SmartCare tables remain in phase-1 inert retention only: the current runtime does
not expose their routes, create/mutate rows, use them as business authority, or
return their identifiers. It may read minimal legacy config/reference metadata
only to enforce the fail-closed migration guards described above. Do not rewrite
or delete the applied migration history. Physical cleanup requires a separate
forward-only migration after tenant-scoped export and a verified backup/restore
drill.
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

The later `20261018230000_release_safe_schema_change_plans` migration was applied
to the current demo production VM on 2026-10-18 together with backend release
`889df070feb789fc8b104805c78071f7da399329`. Production moved from 62 to 63
finished migrations; the schema-plan table, update guard trigger and partial
unresolved-plan index were verified before the matching frontend was enabled.
The release-specific backup directory and measured dump hashes are recorded in
[the Worklog](../WORKLOG.md). This is historical evidence for that one release,
not a reusable preflight result: every later deployment must record its own exact
target commit, current/target migration status, backup paths and fresh checksums
instead of copying these values.

The later generic Workspace invitation release
`1871e434eec647b1be39fc9eb42ca729f3ce8118` was deployed to the same VM on
2026-10-18 through a verified Git bundle. It contained no Prisma schema or
migration, production environment-contract, Dockerfile, or production Compose
change. Its verified pre-deploy backup is
`/home/azureuser/backups/smart-back-20261018T175022Z-889df07-to-1871e43`;
the custom-format database dump is `1,484,549` bytes with SHA-256
`56aef809e8e054bbad3650af951eae89554e4c28b03da26ed23a91e574891429`, the
environment copy retained mode `600`, and the rollback image tag is
`smart-back-rollback:889df07-before-1871e43`. The deployed app image ID is
`sha256:45e57f52a4e062ea33cb85baa9a3c0080338dc3374f190e5bb8fd4afe63d49b9`.

Post-deploy database evidence showed `63` finished migrations, `0` unresolved
migrations, and one separate historical rolled-back migration row. App,
PostgreSQL, and Redis were healthy, Nginx was running, and every container had a
zero restart count. Origin and Netlify-edge live, ready, and OpenAPI probes
returned `200`; an unauthenticated origin request to
`POST /api/az/workspace-invitations/accept` returned the expected `401`, and the
compiled container contained the `WORKSPACE_INVITATION` path. These checks prove
the code and queue route rollout only. A metadata-only production audit found no
SMTP/RESEND integration row, no active `MAIL_DELIVERY` slot, no delivery-ledger
row, and an environment fallback with `SMTP_ENABLED=false` plus no configured
SMTP host/user/password. Real invitation delivery is therefore unavailable
until the separate operator activation sequence below is completed; no signed
webhook lifecycle or mailbox receipt is claimed. GitHub Actions also stopped at
startup because the account billing lock prevents workflow execution, so the
remote run is not a green release signal. Standard origin port `443` TLS (or an
equivalent private/authenticated managed-TLS path) remains an open
transport-hardening gate. SmartCare was present in that release as an optional
prototype, but it is retired from the current runtime; its retained phase-1
database storage is not an active capability. SmartWeb remains a
vertical-agnostic no-code application builder.

The subsequent vertical-boundary release
`11a53138c458e3d93ac7eb69e713fc5f46025ee4` was deployed on 2026-10-18 from a
verified Git bundle to the clean `deploy-production` branch. It removes the
retired SmartCare runtime/API surface while preserving generic
`scheduling.appointments` and the already-applied phase-1 storage. The fresh
read-only preflight was `0|0|0|0|0|0`, so no production installation required
legacy-config remediation and no retained clinical/profile row was deleted or
rewritten.

The release backup is
`/home/azureuser/backups/smart-back-20261018T185558Z-1871e43-to-11a5313`.
Both the live preflight and final stopped-writer custom-format dumps are
`1,484,530` bytes. Their SHA-256 values are respectively
`768674621c40310292d9d75f46386f4909dcea7b4d8797e907a45cd02349fc98` and
`c565f0d960d0c3f4006b9eb0ab9d53717820c9365ffd4e0ba8aaa67304ca330f`;
both checksum files pass `sha256sum -c`. The backup directory is mode `700`
and every contained artifact is mode `600`. The rollback image is
`sha256:45e57f52a4e062ea33cb85baa9a3c0080338dc3374f190e5bb8fd4afe63d49b9`;
the deployed app image is
`sha256:4a4b05f6023aea0c8807fa5045e557a9014ba1d62c32f2925cbe28bbb24d953d`.

This release carries no new migration. Production remained at `63` finished,
`0` unresolved migrations plus one separate historical rolled-back row. App,
PostgreSQL and Redis were healthy with zero restart counts, and Nginx was
running. Origin and Netlify-edge ready/OpenAPI probes returned `200`; both live
OpenAPI documents contained `313` operations, `147` schemas, zero SmartCare
paths and the generic appointment-provider path. An unauthenticated request to
that generic path returned `401`; the retired SmartCare path returned `404` on
both surfaces. The initial ad-hoc post-deploy script probed the incorrect origin
path `/api/docs-json` and exited non-zero after the healthy rollout; the correct
origin endpoint `/docs-json` was immediately verified as `200`. No rollback or
additional migration was necessary.

GitHub Actions run `39156317669` failed at startup before any job ran because of
the account-level Actions billing lock, so it is not a green CI signal. The
release is supported instead by the recorded local full gate, verified bundle,
backup, exact-SHA runtime and live probes. SMTP/Resend operator activation and
standard origin port `443` TLS remain open deployment gates.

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

For a release containing the schema-change migration, also verify it from the
target database without printing record/default data:

```bash
docker compose -f docker-compose.prod.yml exec -T postgres \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -At' <<'SQL'
SELECT migration_name || ':' || (finished_at IS NOT NULL)
  FROM "_prisma_migrations"
 WHERE migration_name = '20261018230000_release_safe_schema_change_plans';
SELECT to_regclass('"SchemaChangePlan"'),
       to_regclass('"SchemaChangePlan_one_nonterminal_per_model"'),
       EXISTS (
         SELECT 1 FROM pg_trigger
          WHERE tgname = 'SchemaChangePlan_guard_update'
            AND NOT tgisinternal
       );
SQL
```

Only after these checks, an authenticated OWNER/ADMIN smoke test and a successful
READY-to-ACTIVE publish probe may the feature be recorded as deployed. Avoid
including plan backfill defaults, validation JSON or record data in deployment
logs and tickets.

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
