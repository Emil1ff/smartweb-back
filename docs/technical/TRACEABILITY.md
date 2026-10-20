# Traceability və implementasiya qapıları

Bu xəritə yalnız current core runtime-ı göstərir. SmartWeb vertical-agnostic-dir;
core-un vertical package-dan asılılığı qadağandır. Bax:
[ADR-0001](../adr/0001-vertical-agnostic-core.md).

## Modul → əsas cədvəllər → API sənədi

| Modul | Əsas cədvəllər | Endpoint mənbəyi |
|---|---|---|
| Auth | users, sessions, refresh_tokens, challenges, OAuth, token tables | API-IAM |
| Permissions | iam_modules, permissions | API-IAM |
| Roles | roles, role_permissions, claims | API-IAM |
| Users | users aggregate, user_roles | API-IAM |
| Workspace | workspaces, memberships, invitations | API-PLATFORM |
| Application | applications, lifecycle provenance, settings, panels, memberships | API-PLATFORM + STATE-TRANSACTIONS-EVENTS |
| Domain | domain_mappings, causal suspension provenance, auth configs, app sessions | API-PLATFORM + DOMAINS-AUTH |
| Schema | data_models, fields, relations, change plans, index/unique projection | API-BUILDER-RUNTIME + SCHEMA-CHANGE-WORKFLOW |
| Records | records, relation edges, index values, files | API-BUILDER-RUNTIME |
| Builder | drafts, pages, components, navigation | API-BUILDER-RUNTIME |
| Publish | versions, jobs, preview tokens | API-BUILDER-RUNTIME |
| Generic appointments | capability appointment availability və reservations | APPLICATION-CAPABILITIES |
| Mail delivery | platform integrations, email deliveries/events | EMAIL-DELIVERY |
| System | notifications, audit, outbox | bütün API sənədləri |

## Hər endpoint üçün Definition of Ready

- [ ] route/method və public/auth scope bəllidir
- [ ] DTO normalization/validation bəllidir
- [ ] permission/ownership/record policy bəllidir
- [ ] read/write cədvəlləri bəllidir
- [ ] transaction/lock/idempotency qərarı bəllidir
- [ ] response mapper və status bəllidir
- [ ] stable error code-lar bəllidir
- [ ] audit/event/cache təsiri bəllidir
- [ ] rate limit/retention/security təsiri bəllidir

## Definition of Done

- [ ] migration və rollback/forward siyasəti
- [ ] repository scope testləri
- [ ] service invariant unit testləri
- [ ] real PostgreSQL integration/concurrency testləri
- [ ] bounded preview ilə dataset-wide authoritative backfill fərqi test olunur
- [ ] publish/model/application write fence və rollback data-retention assertion-u
- [ ] owner lifecycle/Root enforcement authority matrix, optimistic conflict və
      recent-auth assertion-u
- [ ] application delete/restore domain statusunu dəyişmədən exact prior statusu
      qaytarır; 30 günlük grace boundary test olunur
- [ ] suspend/delete publish, hosted+ID runtime və file signed-content fence-i;
      suspend ilə yarışan publish application statusunu overwrite etmir
- [ ] authorization/IDOR e2e
- [ ] AZ/EN/RU success/error e2e
- [ ] Swagger DTO/response/error nümunələri
- [ ] audit/outbox assertion
- [ ] log secret/PII redaction testi
- [ ] metric/health təsiri

## Məcburi cross-cutting e2e ssenariləri

1. Empty DB migrate+seed → Root login → Root `*`.
2. Permission→Role→User assignment → allow/deny; Root mutation block.
3. Register→verify→login→refresh rotation→selected/all logout.
4. Workspace create→invite→ownership transfer→last-owner protection.
5. Application bootstrap bütün system page/panel/subdomain aggregate-i ilə atomikdir.
6. Application A user/record/token/domain ilə Application B-yə keçə bilmir.
7. Model→fields→relation→records→Table/Form binding→publish→runtime CRUD.
8. Published/populated field strengthening direct PATCH ilə keçmir; planın
   bounded preflight, resumable backfill, write fence, READY→ACTIVE publish və
   FAILED retry/rollback yolları real PostgreSQL üzərində yoxlanır. Relation
   soft-delete retained edge-ləri yeni release policy-sindən çıxarır, record
   delete isə `{ expectedVersion }` olmadan keçmir.
9. Draft mutation canlı published version-u dəyişmir; rollback immutable yeni activation yaradır.
10. Custom domain verify→TLS→primary→branded login; Host poisoning/takeover bloklanır.
11. SIMPLE→RBAC migration ownership itirmir; RBAC permission/record scope işləyir.
12. Owner yalnız explicit application lifecycle matrix-i üzrə keçid edir;
    `SUSPENDED` tenant üçün mümkün deyil. Root suspend exact prior status və
    source/reason/actor/time provenance-ni saxlayır, tenant publish/update/domain
    mutation-u onu aça bilmir, Root reactivation exact statusu qaytarır.
13. Application soft delete optimistic version + recent auth tələb edir,
    domain statusunu dəyişmədən runtime/session/preview/file access-i bağlayır;
    30 günlük grace daxilində restore exact prior statusu qaytarır. Əvvəldən
    suspend edilmiş application/domain restore-dan sonra da suspend qalır.
14. Eyni mail job-un paralel/retry dispatch-i bir provider send-i yaradır;
    ambiguous SMTP nəticəsi auto-resend edilmir, Resend webhook signature/replay,
    erkən event reconciliation və terminal event ordering fail-closed yoxlanır.
15. Generic appointment provider/customer membership-i, panel/rol scope-u,
    availability, overlap lock-u və optimistic version booking, reschedule və
    lifecycle transition-larında yenidən yoxlayır; vertical profil tələb etmir.
16. Core vertical package olmadan build/boot etməli və generic appointment
    suite-i keçməlidir. Cari `generic-platform-boundary.spec.ts` retired SmartCare
    module/import/route marker-lərinin runtime source-a qayıtmasını static scan ilə
    bloklayır. Gələcək bütün package namespace-lərini generic qayda ilə tanıyan
    package-agnostic dependency linter isə Plugin SDK ilə birlikdə açıq gate-dir.

## Application/domain lifecycle migration gate

Lifecycle provenance migration-u forward-only və data-preserving-dir. Deploydan
əvvəl ən azı application status/deleted status və domain type/status üzrə count
götürülür; backfill-dən sonra eyni aggregate count-lar, unknown-source count-u və
referential invariant-lər ayrıca yoxlanır.

Deterministik backfill qaydası:

- mövcud `Application.status=SUSPENDED` sətrləri
  `suspensionSource=LEGACY_UNKNOWN`,
  `suspensionReasonCode=LEGACY_SUSPENSION`,
  `statusBeforeSuspension=DRAFT_ONLY`, `suspendedAt=updatedAt` və
  `suspendedBy=NULL` alır; tenant və platform reactivation endpoint-i bu unknown
  səbəbi avtomatik açmır;
- mövcud soft-deleted application üçün `deletedBy` ən yeni
  `APPLICATION_DELETED` audit actor-undan, tapılmırsa `createdBy`-dan doldurulur;
  real əvvəlki status sübut edilə bilmədiyi üçün `statusBeforeDeletion=ARCHIVED`
  fail-closed seçilir;
- soft-deleted application-a aid `PLATFORM + SUSPENDED` mapping-lər legacy
  delete code-path-i ilə causal olaraq sübut olunur: intrinsic status `ACTIVE`
  olur, `suspendedAt` və suspension provenance təmizlənir; application özü
  deleted qaldığı üçün route yenə bağlıdır;
- digər mövcud `SUSPENDED` domain-lər `LEGACY_UNKNOWN` qalır, reason mövcud
  `failureReasonCode` və ya `LEGACY_SUSPENSION` olur, prior status `verifiedAt`
  varsa `ACTIVE`, yoxdursa `PENDING_VERIFICATION` seçilir və operator
  reconciliation olmadan açılmır.

Migration rollback-u provenance-ni uydurmur və lifecycle field-lərini kor-koranə
silmir. Production rollback DB backup/restore və exact image/SHA runbook-u ilə
aparılır; app rollback-dan əvvəl yeni field-ləri oxumayan binary compatibility-si
ayrıca təsdiqlənir.

## CI və release sübutu

Backend CI-də `quality`, `database-contracts` və `release-audit` job-ları
repository contract-ıdır. `release-audit` daxilindəki MVP record-engine fazası
schema-plan API happy path-ini də icra edir; schema-plan DB trigger/partial-index
focused auditi isə `database-contracts` job-unda E2E database prepare-dan sonra
`npm run audit:schema-change-plans` ilə ayrıca işləyir. Frontend CI lint, tam test,
AZ/EN/RU locale parity, build və production dependency auditini müəyyən edir.

Checklist-in və workflow YAML-ın mövcudluğu remote job-un keçdiyini sübut etmir.
Release evidence ən azı exact commit SHA, GitHub run nəticəsi, migration statusu,
hosting provider nəticəsi və live health/contract probe-u ayırd etməlidir. Yeni
schema migration-u üçün production count/hash faktiki deploydan əvvəl ayrıca
ölçülüb Worklog-a yazılmalıdır; əvvəlcədən təxmin edilməməlidir.

## Açıq implementasiya ADR-ləri

Bu spesifikasiya davranışı bağlayır; aşağıdakı vendor/texnologiya seçimi implementasiyadan əvvəl qısa ADR tələb edir:

- UUIDv7 library və PostgreSQL generation yeri;
- JWT RS256/ES256 key provider;
- DNS/TLS edge provider;
- S3 və virus scan provider;
- JSONB indexed-field fiziki strategiyası;
- RLS session variable/context mexanizmi;
- registrar/payment provider;
- component config JSON Schema library.

ADR davranış invariant-lərini dəyişə bilməz; dəyişərsə əsas sənədlər də versionlanır.

