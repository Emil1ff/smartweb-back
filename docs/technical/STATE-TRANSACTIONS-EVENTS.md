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
Application: PROVISIONING → DRAFT_ONLY → ACTIVE ↔ MAINTENANCE
             ACTIVE → ARCHIVED → ACTIVE
             any → SUSPENDED(platform) → previous allowed state
             → SOFT_DELETED → RESTORED | PURGE_SCHEDULED → PURGED
```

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
```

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
- `application.domain.*`.
- `application.schema.model/field/relation_changed`.
- `application.record.created/updated/deleted`.
- `application.notification.requested`.
- `billing.entitlement_changed/usage_threshold_reached`.

## Cache invalidation

| Dəyişiklik | Invalidation |
|---|---|
| platform UserRole/RolePermission/status | `iam:authz:user:*` affected users |
| app member role/permission/policy | `app:authz:{app}:{user/*}` |
| published activation | domain/app runtime manifest/page/schema keys |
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

