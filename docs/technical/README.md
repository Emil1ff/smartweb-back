# SmartWeb — implementasiya-ready texniki spesifikasiya

Bu qovluq kod yazılmadan əvvəl sistemin icra kontraktıdır. Məhsul qərarları `docs/platform`, IAM qərarları `docs/AUTH-IAM.md`, bu sənədlər isə konkret database və API davranışının source of truth-udur.

## Sənəd xəritəsi

| Sənəd                                                        | Əhatə                                                                           |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| [CONVENTIONS.md](CONVENTIONS.md)                             | API, ID, zaman, localization, pagination, transaction və response qaydaları     |
| [FOLDER-STRUCTURE.md](FOLDER-STRUCTURE.md)                   | real backend qovluqları, modul sərhədləri və dependency qaydaları               |
| [DATABASE.md](DATABASE.md)                                   | bütün cədvəllər, sütunlar, relation, unique/index və retention                  |
| [API-IAM.md](API-IAM.md)                                     | Auth, Users, Roles, Permissions endpoint → cədvəl → transaction axını           |
| [API-PLATFORM.md](API-PLATFORM.md)                           | Workspace, Application, Panel, Domain, membership və settings                   |
| [API-BUILDER-RUNTIME.md](API-BUILDER-RUNTIME.md)             | data schema, record, relation, page builder, publish və runtime API             |
| [STATE-TRANSACTIONS-EVENTS.md](STATE-TRANSACTIONS-EVENTS.md) | state machine, kritik transaction, lock, audit, outbox və cache invalidation    |
| [TRACEABILITY.md](TRACEABILITY.md)                           | endpoint/table/event/test coverage matrisi və implementasiya qapıları           |
| [PRODUCTION-FOUNDATION.md](PRODUCTION-FOUNDATION.md)         | health/readiness, durable outbox, retry/dead-letter və data retention kontraktı |
| [EMAIL-DELIVERY.md](EMAIL-DELIVERY.md)                       | Resend rollout-u, hash rotation, dispatch uncertainty və webhook lifecycle-i    |
| [AZURE-DEPLOYMENT.md](AZURE-DEPLOYMENT.md)                   | backup, no-old-binary migration, HTTPS və post-deploy production runbook-u      |
| [APPLICATION-CAPABILITIES.md](APPLICATION-CAPABILITIES.md)   | application-native funksiya kataloqu, provider lifecycle, binding və runtime    |
| [SMARTCARE-IDENTITY.md](SMARTCARE-IDENTITY.md)               | patient/practitioner mapping, care-team authority və strict appointment policy  |
| [BACKEND-MVP-AUDIT.md](BACKEND-MVP-AUDIT.md)                 | təmiz database üzərində yekun 28-suite backend buraxılış qapısı                 |
| [FRONTEND-HANDOFF.md](FRONTEND-HANDOFF.md)                   | OpenAPI, auth, tenant scope, live socket və frontend inteqrasiya qaydaları      |

Builder Studio və müstəqil application runtime məhsul/UX kontraktı texniki sənədlərlə birlikdə
[BUILDER-STUDIO-UX.md](../platform/BUILDER-STUDIO-UX.md)-dən oxunmalıdır.

## Oxuma ardıcıllığı

```text
CONVENTIONS
→ DATABASE
→ uyğun API sənədi
→ STATE/TRANSACTIONS/EVENTS
→ TRACEABILITY
```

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
