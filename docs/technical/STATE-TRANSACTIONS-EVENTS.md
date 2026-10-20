# State machine, transaction, event və cache

## State machine-lər

### User

```text
PENDING_EMAIL → ACTIVE ↔ LOCKED
ACTIVE/LOCKED → DISABLED → ACTIVE
any non-deleted → SOFT_DELETED → ACTIVE(restored)
```

Deleted/disabled login-refresh-authorization bloklanır. Lock expiry request zamanı effektiv hesablanır və cleanup statusu normallaşdıra bilər.

### Workspace/Application

```text
Workspace: ACTIVE ↔ SUSPENDED → SOFT_DELETED → PURGED

Application owner lifecycle:
  DRAFT_ONLY → ARCHIVED
  DRAFT_ONLY → ACTIVE                    (yalnız publish)
  ACTIVE → MAINTENANCE | ARCHIVED
  MAINTENANCE → ACTIVE | ARCHIVED
  ARCHIVED → ACTIVE                      (publishedVersion > 0)
  ARCHIVED → DRAFT_ONLY                  (publishedVersion = 0)

Platform enforcement:
  DRAFT_ONLY | ACTIVE | MAINTENANCE | ARCHIVED
    → SUSPENDED(platform, previous status saxlanılır)
    → exact previous status              (yalnız Root reactivation)

Soft delete overlay:
  DRAFT_ONLY | ACTIVE | MAINTENANCE | ARCHIVED
    → deletedAt/deletedBy + statusBeforeDeletion
  deleted → exact statusBeforeDeletion   (30 günlük grace daxilində restore)
  deleted → PURGE_SCHEDULED → PURGED
```

Owner yalnız yuxarıdakı explicit lifecycle edge-lərini icra edə bilər. Eyni
statusa keçid və cədvəldə olmayan hər edge `409`-dur; tenant request-i
`SUSPENDED` statusuna daxil ola və ya ondan çıxa bilməz. `ACTIVE` vəziyyətinə
ilk keçid `DRAFT_ONLY`-dan yalnız publish transaction-ı ilə mümkündür.

Root suspend cari statusu `statusBeforeSuspension`-da saxlayır və
`suspensionSource=PLATFORM_OPERATOR`, `suspensionReasonCode`, `suspendedAt` və
`suspendedBy` provenance-ni yazır. Reactivate heç vaxt təhlükəli default status
seçmir: yalnız həmin platform suspension səbəbini buraxaraq exact
`statusBeforeSuspension` vəziyyətini bərpa edir. `LEGACY_UNKNOWN` source-lu
suspension operator araşdırması/migration olmadan avtomatik açılmır.

Soft delete domain state mutation-u deyil. Delete application-da
`statusBeforeDeletion`, `deletedAt` və `deletedBy` saxlayır; bütün runtime
surface-ləri application authority fence-i ilə bağlanır, amma
`DomainMapping.status` dəyişdirilmir. Restore də domain-i aktivləşdirmir:
application exact `statusBeforeDeletion` vəziyyətinə qaytarılır. Active platform
hold olan `SUSPENDED` application delete edilmir; əvvəlcə source-aware Root
remediation/reactivation tələb olunur. Ayrıca DNS/Root səbəbi ilə suspend edilmiş
domain isə application delete/restore-dan asılı olmayaraq `SUSPENDED` qalır.

### Domain

```text
PENDING_VERIFICATION → VERIFIED → TLS_PROVISIONING → ACTIVE
PENDING → VERIFICATION_FAILED → PENDING
TLS_PROVISIONING → TLS_FAILED → TLS_PROVISIONING
ACTIVE → SUSPENDED → ACTIVE
any → REMOVED
```

### Session/token

```text
Session ACTIVE → REVOKED | EXPIRED
Refresh ACTIVE → USED(replaced) | REVOKED | EXPIRED
```

Used refresh reuse → family + session revoke + security event.

### Schema/publish

```text
Draft ACTIVE → VALIDATING → ACTIVE
PublishJob QUEUED → VALIDATING → MIGRATING → COMPILING
           → ACTIVATING → SUCCEEDED
           any stage → FAILED/CANCELLED
PublishedVersion ACTIVE → SUPERSEDED (immutable)

SchemaChangePlan PROPOSED → VALIDATED → BACKFILLING → READY → ACTIVE
                 PROPOSED|VALIDATED|BACKFILLING → FAILED
                 FAILED → PROPOSED|BACKFILLING (retry)
                 any non-ACTIVE → FAILED + rolledBackAt (rollback)
```

`VALIDATED` bounded preflight nəticəsidir, dataset-wide guarantee deyil;
`validationComplete` və scanned/total impact-ı bunu göstərir. `READY` publish-
able state-dir və publish transaction-ı onu `ACTIVE` edir. `ACTIVE` və rolled-
back plan DB trigger-i ilə immutable-dır. Tam state/action contract-ı
[SCHEMA-CHANGE-WORKFLOW.md](SCHEMA-CHANGE-WORKFLOW.md)-dədir.

### Transactional e-poçt delivery

```text
PENDING → DISPATCHING → ACCEPTED → SENT | DELAYED | DELIVERED
    │          │             └────→ BOUNCED | COMPLAINED | SUPPRESSED | FAILED
    │          └──── ambiguous provider result → retry window | UNCERTAIN
    └──── material configuration rejection → BLOCKED
```

Provider-independent semantic preflight logical delivery-ni cari provider
konfiqurasiyası resolve edilməzdən əvvəl deduplicate edir. DB-time lease və CAS
olmadan provider çağırışı edilmir; ilk attempt provider və material
configuration version-u pin edir. SMTP ambiguous dispatch avtomatik resend
edilmir. Resend yalnız eyni provider idempotency key-i ilə konservativ pəncərədə
retry olunur. Signed webhook lifecycle-i event-time guard ilə statusu geriyə
çevirə bilməz. Tam kontrakt [EMAIL-DELIVERY.md](EMAIL-DELIVERY.md)-dədir.

## Kritik transaction-lar

### Last Platform Root

Target user/role assignment və Root assignment count eyni transaction/lock altında yoxlanılır. Count `>1` olmadan deactivate/delete/unassign commit etmir.

### Last Workspace/Application Owner

Workspace/application row lock + active owner membership count. Ownership transfer old/new membership update və audit/outbox eyni commit-dədir.

### Application lifecycle authority

Owner lifecycle, soft delete/restore və Root suspend/reactivate application
row lock altında cari `version` və provenance field-lərini yenidən oxuyur.
Hər command request-də `version` tələb edir; stale version
`APPLICATION_VERSION_CONFLICT`, eyni və ya qanunsuz edge isə ayrıca stable
lifecycle conflict qaytarır. Delete/restore və Root suspend/reactivate recent
authentication tələb edir; restore yalnız `deletedAt + 30 gün` grace daxilində
mümkündür.

Hər uğurlu transition status/version/provenance dəyişikliklərini audit və outbox
event-i ilə eyni transaction-da commit edir. Delete active preview tokenləri
revoke edir, lakin domain mapping statusunu dəyişmir. Saxlanmış identity session-
u canlı application fence-ni bypass etmir; reactivate və restore revoke edilmiş
preview tokeni geri qaytarmır.

### Application availability fence

Publish lock alındıqdan sonra və final activation-dan dərhal əvvəl application
yenidən oxunur. `deletedAt != null` və ya `status=SUSPENDED` olduqda publish və
rollback activation fail-closed dayanır; paralel Root suspension uğurlu publish
ilə `ACTIVE` statusuna overwrite edilə bilməz. Hosted və ID-li runtime,
registration/auth bootstrap, capability runtime və public discovery hər request-
də canlı application authority-ni yoxlayır.

File metadata, upload, access-URL minting və bearer content stream də eyni fence-i
keçir. Əvvəldən yaradılmış və müddəti bitməmiş signed URL application sonradan
suspend/delete ediləndə content vermir. `MAINTENANCE`/`ARCHIVED` üçün hər surface
öz dokumentləşdirilmiş read/write siyasətini tətbiq edir; `SUSPENDED` və deleted
heç vaxt cache və ya immutable release vasitəsilə bypass edilmir.

### Refresh rotation

Token hash lookup sonra token row `FOR UPDATE`; active/expiry/session/user yoxlanır; old `usedAt/replacedBy`, new token və session activity atomikdir. Artıq used token reuse incident transaction-ı bütün family-ni revoke edir.

### Role/permission set replacement

Role/user/member aggregate lock; target IDs eyni scope və active; operator hierarchy; join diff; aggregate version; audit/outbox. Cache commit-dən sonra event ilə invalidasiya edilir.

### Primary domain switch

Application + current/new mapping lock; new ACTIVE; old false/new true bir transaction; partial unique constraint son müdafiədir.

### Publish

Application advisory lock yalnız bir publish buraxır. Uzun data migration tək DB transaction-da saxlanmır; resumable stage/job istifadə edir. Final activation qısa transaction-dır:

```text
insert immutable published_version
update application.published_version_id
mark publish_job SUCCEEDED
audit + outbox
```

Migration/compile uğursuzsa activation yoxdur.

Release-safe schema backfill publish-dən əvvəl resumable batch-lərlə tamamlanır.
Final publish transaction unresolved blocker planları rədd edir, hər READY
planın active release və affected model/field/constraint binding-lərini exact,
target draft revision-u isə minimum provenance kimi yoxlayır və immutable
release insert-i ilə schema plan activation-unu eyni commit-ə daxil edir.

### Release-safe schema planı

Plan command-ləri bu advisory transaction lock sırasını exclusive alır:

```text
application publish-schema
→ application data-migration
→ model schema-change
```

Runtime record mutation eyni lock-ları shared alır və active release version-u
yenidən yoxlayır. Builder schema mutation-ları affected model üçün bütün
unresolved statuslarda bloklanır; unrelated model dəyişiklikləri açıq qalır.
Runtime record write-ları isə ayrıca `BACKFILLING`, `READY` və unresolved
`FAILED` statuslarında dondurulur; cascade delete application-wide plan fence-i
yoxlayır. `PROPOSED` və `VALIDATED` runtime write-a icazə verir, buna görə
BACKFILLING transition-u bounded preflight-ı lock altında təkrar edir.

Hər backfill batch-i maksimum 500 record üçün ayrıca transaction-dır: record
normalization/default, field index/unique projection və plan cursor/version
birlikdə commit edir. Son batch field/model target version-larını, draft revision-
ı və READY state-ni birlikdə yazır. Batch fail olduqda qismən cari transaction
rollback olur, plan isə ayrıca transaction-da FAILED recovery state-nə keçirilir.

Rollback record preimage restore etmir. Schema/projection/activation intent-i
geri çevrilir; default-filled və canonicalized JSON dəyərləri qalır.

### Record mutation

Record optimistic version + relation target check + record/edge/index value + audit/outbox atomik. Cross-record cascade bounded deyilsə background job və mutation freeze/status istifadə edir.

## Event envelope

```json
{
  "eventId":"uuid",
  "eventType":"application.record.created.v1",
  "occurredAt":"ISO",
  "producer":"smart-back",
  "correlationId":"requestId",
  "scope":{"workspaceId":"uuid","applicationId":"uuid"},
  "aggregate":{"type":"ApplicationRecord","id":"uuid","version":3},
  "data":{}
}
```

Consumer eventId ilə idempotentdir. PII minimumdur; event schema versiyalı və backward-compatible-dır.

## Məcburi event qrupları

- `iam.user.*`, `iam.session.*`, `iam.role.permissions_changed.v1`.
- `workspace.created/member_changed/ownership_transferred`.
- `application.created/status_changed/access_mode_changed/published`.
- `builder.application.lifecycle_changed/deleted/restored.v1` və
  `platform.application.suspended/reactivated.v1`.
- `application.domain.*`.
- `application.schema.model/field/relation_changed`.
- `builder.schema_change_plan.{proposed|validated|backfilling|ready|failed|retried|rolled_back|active}.v1`.
- `application.record.created/updated/deleted`.
- `application.notification.requested`.
- `billing.entitlement_changed/usage_threshold_reached`.

## Cache invalidation

| Dəyişiklik | Invalidation |
|---|---|
| platform UserRole/RolePermission/status | `iam:authz:user:*` affected users |
| app member role/permission/policy | `app:authz:{app}:{user/*}` |
| published activation | domain/app runtime manifest/page/schema keys |
| application lifecycle/suspension/delete/restore | hosted+ID runtime, registration, capability və file-access authorization keys |
| primary/domain status | hostname resolution + link-base + OAuth origin |
| translations/theme/settings | app versioned presentation keys |
| record mutation | model query/detail keys və related aggregate |
| entitlement | workspace/application feature cache |

Cache failure allow yaratmır; source-of-truth DB fallback. Cache key həmişə scope və schema/version daşıyır.

## Background retry

Outbox/mail/DNS/TLS/publish/file scan/purge job exponential backoff, max attempt,
dead-letter/manual retry və stable error code saxlayır. Side effect yalnız həmin
provider real idempotency zəmanəti verdikdə provider idempotency key ilə retry
olunur. SMTP kimi remote idempotency verməyən mail provider-də dispatch nəticəsi
məlum deyilsə delivery `UNCERTAIN` olur və avtomatik resend edilmir.

## Audit atomicity

Business mutation audit yazılmadan commit etməməlidir. Read audit yalnız sensitive export/support kimi seçilmiş əməliyyatlarda yazılır. Audit snapshot field classification ilə redacted olunur.

