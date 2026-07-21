# Ümumi texniki konvensiyalar

## API

- Base path: `/api/{lang}`; `{lang}` yalnız `az|en|ru`.
- JSON `camelCase`, DB column `snake_case`, Prisma field `camelCase`.
- UUIDv7 üstün, UUIDv4 qəbul ediləndir; ID client tərəfindən yaradılmır (offline builder command istisna).
- Zaman UTC `timestamptz`, response ISO-8601; UI user timezone-a çevirir.
- Pul minor unit + ISO currency ilə saxlanılır; binary float istifadə edilmir.
- Unknown DTO field `400 VALIDATION_FAILED`.

## Response

```json
{
  "success": true,
  "message": "Əməliyyat tamamlandı.",
  "data": {},
  "meta": null,
  "requestId": "01..."
}
```

```json
{
  "success": false,
  "statusCode": 409,
  "code": "RESOURCE_VERSION_CONFLICT",
  "message": "Məlumat başqa istifadəçi tərəfindən dəyişdirilib.",
  "errors": [{ "field": "version", "code": "STALE" }],
  "path": "/api/az/...",
  "requestId": "01...",
  "timestamp": "2026-07-15T00:00:00.000Z"
}
```

Production yalnız seçilmiş dildə `message` qaytarır; frontend branching sabit `code` ilə işləyir.

## HTTP və idempotency

- POST create `201`; async queue `202`; read/update `200`; body-siz delete/revoke `204`.
- Retry oluna bilən create/publish/bulk endpoint `Idempotency-Key` qəbul edir.
- Idempotency scope: actor + route + key; request hash fərqlidirsə `409`.
- PUT full-set replacement, PATCH partial mutation-dır.
- Delete default soft-delete/deactivate; permanent purge yalnız background lifecycle-dır.

## Pagination və query

Cursor pagination default `20`, max `100`:

```json
{"data":[],"meta":{"nextCursor":null,"hasNextPage":false,"limit":20}}
```

Cursor opaque və signed/encoded sort key daşıyır. Filter/sort allow-list; raw SQL/JSON path qəbul edilmir. Runtime data query typed filter AST istifadə edir.

## Concurrency

Mutable aggregate `version Int` daşıyır. Update request gözlənilən `version` göndərir; SQL `WHERE id=? AND version=?`, uğursuzsa `409 RESOURCE_VERSION_CONFLICT`. Set replacement və kritik invariant transaction-dadır. Son Owner/Root, refresh rotation, publish və primary-domain keçidi row/advisory lock istifadə edir.

## Soft delete

`deletedAt/deletedBy` olan record normal query-də görünmür. Unique identity reuse default qadağandır. Restore conflict yoxlayır. Audit/outbox cascade delete edilmir.

## Localization

Dil prioriteti: URL → user setting → Accept-Language → `az`. Dəstəklənməyən URL dili `404/400 LANGUAGE_NOT_SUPPORTED`; silent fallback yoxdur. Display metadata `translationKey` və ya `{locale:value}` map istifadə edir; identity code lokallaşdırılmır.

## Security context

```text
requestId, actorUserId, platformSessionId,
workspaceId?, applicationId?, applicationSessionId?,
domainId?, ip, userAgent, locale
```

Context gateway/guard tərəfindən trusted resolution ilə yaradılır. Service raw Request obyektindən asılı olmur.

## Audit və event

Kritik mutation eyni DB transaction-da domain change + `audit_logs` + `outbox_events` yazır. Brokerə transaction daxilində birbaşa publish edilmir. Secret/raw token/password/file content audit və log-a yazılmır.

## Database naming

- PK `id uuid`.
- FK `{entity}_id`.
- tarixlər `created_at`, `updated_at`, `deleted_at`.
- actor `created_by`, `updated_by`, `deleted_by`.
- unique constraint-lər explicit adlanır.
- tenant indeksində scope ilk sütundur: `(application_id, ...)`.

## Environment

Production startup zəif/default secret ilə fail-fast edir. Migration `prisma migrate deploy`; `db push` yalnız disposable local prototyping üçün və production container-də qadağandır.

