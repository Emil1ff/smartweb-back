# SmartWeb — implementasiya-ready texniki spesifikasiya

Bu qovluq kod yazılmadan əvvəl sistemin icra kontraktıdır. Məhsul qərarları `docs/platform`, IAM qərarları `docs/AUTH-IAM.md`, bu sənədlər isə konkret database və API davranışının source of truth-udur.

SmartWeb vertical-agnostic multi-tenant application builder-dir. Core generic
primitive və capability-lər təqdim edir; sabit biznes sahəsi aktiv runtime və
dependency graph-ına daxil edilmir. Retired prototipdən qalan fiziki DB obyektləri
yalnız sənədləşdirilmiş phase-1 inert retention istisnasıdır. Normativ dependency
qərarı [ADR-0001](../adr/0001-vertical-agnostic-core.md)-dədir.

## Sənəd xəritəsi

| Sənəd                                                        | Əhatə                                                                           |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| [CONVENTIONS.md](CONVENTIONS.md)                             | API, ID, zaman, localization, pagination, transaction və response qaydaları     |
| [FOLDER-STRUCTURE.md](FOLDER-STRUCTURE.md)                   | real backend qovluqları, modul sərhədləri və dependency qaydaları               |
| [DATABASE.md](DATABASE.md)                                   | bütün cədvəllər, sütunlar, relation, unique/index və retention                  |
| [API-IAM.md](API-IAM.md)                                     | Auth, Users, Roles, Permissions endpoint → cədvəl → transaction axını           |
| [API-PLATFORM.md](API-PLATFORM.md)                           | Workspace, Application, Panel, Domain, membership və settings                   |
| [API-BUILDER-RUNTIME.md](API-BUILDER-RUNTIME.md)             | data schema, record, relation, page builder, publish və runtime API             |
| [SCHEMA-CHANGE-WORKFLOW.md](SCHEMA-CHANGE-WORKFLOW.md)       | release-safe field planı, bounded preflight, backfill, fence və rollback         |
| [STATE-TRANSACTIONS-EVENTS.md](STATE-TRANSACTIONS-EVENTS.md) | state machine, kritik transaction, lock, audit, outbox və cache invalidation    |
| [TRACEABILITY.md](TRACEABILITY.md)                           | endpoint/table/event/test coverage matrisi və implementasiya qapıları           |
| [PRODUCTION-FOUNDATION.md](PRODUCTION-FOUNDATION.md)         | health/readiness, durable outbox, retry/dead-letter və data retention kontraktı |
| [EMAIL-DELIVERY.md](EMAIL-DELIVERY.md)                       | Resend rollout-u, hash rotation, dispatch uncertainty və webhook lifecycle-i    |
| [AZURE-DEPLOYMENT.md](AZURE-DEPLOYMENT.md)                   | backup, no-old-binary migration, HTTPS və post-deploy production runbook-u      |
| [APPLICATION-CAPABILITIES.md](APPLICATION-CAPABILITIES.md)   | application-native funksiya kataloqu, provider lifecycle, binding və runtime    |
| [ADR-0001](../adr/0001-vertical-agnostic-core.md)             | vertical-agnostic core və birtərəfli domain-package dependency qərarı            |
| [Retired SmartCare archive](../archive/verticals/smartcare/SMARTCARE-IDENTITY.md) | current runtime olmayan tarixi prototip kontraktı                  |
| [BACKEND-MVP-AUDIT.md](BACKEND-MVP-AUDIT.md)                 | təmiz database üzərində yekun 27-suite backend buraxılış qapısı                 |
| [FRONTEND-HANDOFF.md](FRONTEND-HANDOFF.md)                   | OpenAPI, auth, tenant scope, live socket və frontend inteqrasiya qaydaları      |

Builder Studio və müstəqil application runtime məhsul/UX kontraktı texniki sənədlərlə birlikdə
[BUILDER-STUDIO-UX.md](../platform/BUILDER-STUDIO-UX.md)-dən oxunmalıdır.

## Oxuma ardıcıllığı

```text
CONVENTIONS
→ DATABASE
→ uyğun API sənədi
→ lazım olduqda SCHEMA-CHANGE-WORKFLOW
→ STATE/TRANSACTIONS/EVENTS
→ TRACEABILITY
```

## Repository CI xəritəsi

Backend [`Backend CI`](../../.github/workflows/ci.yml) workflow-u pull request
və `main`/`master` push-larında üç müstəqil job müəyyən edir:

- `quality`: locked install, Prisma generate/validate, dəyişmiş TypeScript
  faylları üçün Prettier check, non-mutating lint, production type-check, unit
  test, build, production dependency audit və Compose config validation;
- `database-contracts`: isolated PostgreSQL 16 + Redis 7 üzərində legacy
  migration upgrade, clean E2E database prepare, release-safe schema-plan DB
  guard auditi, API E2E və immutable release DB guard auditi;
- `release-audit`: iki isolated test database-i migrate/seed edir, compiled
  backend-i health gate ilə başladır, tam MVP HTTP matrisi və account-billing
  auditini işlədir. Schema-change API happy path-i MVP matrisinin record-engine
  fazasına daxildir; ayrıca API aliasını çağırmaq həmin tam auditi təkrarlayardı.

Frontend-in ayrıca repository-dəki [`Frontend CI`](https://github.com/Emil1ff/smartweb-front/blob/main/.github/workflows/ci.yml)
workflow-u locked install, lint, tam test suite, AZ/EN/RU JSON + leaf-key parity,
production build və production dependency auditini müəyyən edir.

Workflow faylının repository-də olması remote run-un uğurunu, branch
protection-da required status check-i və ya production deployment-i sübut etmir.
Bunlar GitHub run, repository settings, hosting provider statusu və live health
probe ilə ayrıca təsdiqlənməlidir.

## Normativ sözlər

- `MUST`: məcburidir, implementasiya fərqli davrana bilməz.
- `MUST NOT`: qadağandır.
- `SHOULD`: güclü tövsiyədir, fərq ADR tələb edir.
- `MAY`: opsionaldır.

## Scope qaydası

```text
Platform resource  → global/platform authorization
Workspace resource → workspaceId + WorkspaceMembership
Application resource → applicationId + workspace ownership/membership
Runtime record → applicationId + modelId + record policy
```

Heç bir tenant endpoint unscoped repository query işlətməməlidir. Request body-dəki `workspaceId/applicationId/userId` authorization sübutu deyil.
