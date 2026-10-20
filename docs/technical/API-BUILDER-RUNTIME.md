# Builder, data və runtime API

## Data models

| Endpoint | Policy | Cədvəllər və transaction |
|---|---|---|
| `GET /applications/{id}/models` | Developer/Editor read | data_models + field/relation/record counts |
| `POST /applications/{id}/models` | Developer + model limit | model + system fields + default CRUD app permissions (RBAC) + audit/outbox; draft revision |
| `GET /applications/{id}/models/{mid}` | builder read | model + fields + relations + usage references |
| `PATCH /applications/{id}/models/{mid}` | Developer | key immutable after publish unless migration plan; versioned |
| `DELETE /applications/{id}/models/{mid}` | Developer + impact confirmation | page/relation/record impact; deprecate/soft delete; purge separate |
| `POST /applications/{id}/models/{mid}/activate` | Developer | status + draft revision |

### Model create nəticəsi

RBAC aktivdirsə bu permission-lar `application_permissions`-a idempotent əlavə edilir:

```text
{Model}.View/Create/Update/Delete/Export
```

Application Owner-a join yazılmır; virtual application `*` işləyir. SIMPLE mode-da permission rows optional deferred registry kimi yaradıla bilər, UI göstərmir.

## Fields

| Endpoint | Cədvəllər və davranış |
|---|---|
| `POST /models/{mid}/fields` | field metadata; key/type/validation; required existing records varsa default/backfill plan |
| `PATCH /models/{mid}/fields/{fid}` | versioned; label/presentation compatible; type/required/key breaking change plan |
| `DELETE /models/{mid}/fields/{fid}` | references + existing value impact; deprecate first; system field block |
| `POST /models/{mid}/fields/{fid}/index` | schema_change_plan + async index job; entitlement/size check |
| `POST /models/{mid}/fields/reorder` | full ordered IDs; same model validation; draft-only presentation revision |

Field mutation `data_fields`, `schema_change_plans`, `application_drafts`, audit/outbox yazır. Published runtime köhnə schema versiyası ilə migration tamamlanana qədər işləyir.

## Relations

| Endpoint | Cədvəllər və davranış |
|---|---|
| `GET /applications/{id}/relations` | data_relations + model/field labels |
| `POST /applications/{id}/relations` | same app models; cardinality; generated relation fields; schema plan/audit |
| `PATCH /applications/{id}/relations/{rid}` | onDelete/required/cardinality impact; breaking plan |
| `DELETE /applications/{id}/relations/{rid}` | record edge/page binding impact; deprecate/cleanup job |
| `GET /applications/{id}/relations/{rid}/impact` | counts edges/records/pages; read-only |
| `POST /applications/{id}/schema/sql-export` | Owner/Admin/Root; current draft metadata-dan tam sxem və ya tək relation üçün normalized PostgreSQL DDL + commentli JOIN nümunəsi; read-audit, draft/outbox mutation yoxdur |

Default `RESTRICT`. `CASCADE` explicit confirmation + impact token tələb edir; token current schema hash-a bağlıdır.

Eyni unordered model cütü üçün yalnız bir aktiv relation qəbul edilir; reverse direction ikinci relation sayılmır.
Bir model fərqli model cütlərinin hər birində iştirak edə bilər. Self-relation MVP-də rədd edilir.

Frontend relation creation-a cədvəl kartından başlayır. Context model payload-da source/parent kimi, istifadəçinin
seçdiyi digər model target/child kimi göndərilir; istifadəçiyə iki model select-i göstərilmir. ONE_TO_MANY üçün
response canonical presentation metadata verməlidir:

```text
parent PK: id
parent collection key: complexes
child virtual FK: mtk_id → parent.id
```

Virtual FK `application_records.data` daxilində sərbəst yazılan field deyil; `record_relations` edge-i ilə idarə
olunur və schema/diagram/form presentation üçün metadata kimi göstərilir.

### PostgreSQL SQL export

Request allow-list kontraktı:

```json
{
  "scope": "RELATION",
  "relationId": "uuid",
  "dialect": "POSTGRESQL",
  "includeIndexes": true
}
```

`scope` yalnız `FULL_SCHEMA | RELATION`, dialect isə yalnız `POSTGRESQL` ola bilər. `RELATION` üçün
`relationId` məcburidir. Response daxilində `data.artifact` bu sahələri daşıyır:

```text
representation = NORMALIZED_DDL
safeToExecuteAgainstSmartWebDatabase = false
filename, content, sql, checksum, sourceRevision
warnings, scope, prerequisites
```

Artefakt SmartWeb-in ortaq `ApplicationRecord.data JSONB` və `RecordRelation` storage cədvəllərini ifşa etmir.
O, ayrıca PostgreSQL bazası üçün istifadəçinin model metadata-sının normalizə edilmiş təqdimatıdır. Tək relation
export-u 1:1/1:N üçün child virtual FK, N:N üçün junction table DDL-i və həmin əlaqəni oxuyan commentli
`SELECT ... JOIN` nümunəsi qaytarır. Tam sxem export-u bütün aktiv model/relation-ları və hər relation üçün eyni
JOIN nümunələrini bir artefaktda verir.

Identifier-lər həmişə quote edilir və PostgreSQL-in 63-byte limitinə deterministik hash suffix ilə endirilir.
Soft-delete/deprecated resurslar çıxarılmır. `required + SET_NULL` ziddiyyəti fail-closed bloklanır; N:N required
və delete semantikasının plain FK ilə tam ifadə edilə bilməyən hissələri warning olur. Export read-audit yazır,
amma SQL mətnini audit payload-a, log-a və outbox-a yazmır.

## Builder pages/components

| Endpoint | Policy | Cədvəllər və davranış |
|---|---|---|
| `GET /applications/{id}/draft` | builder read | draft revision/config summary |
| `GET /applications/{id}/pages` | builder read | draft pages by panel |
| `POST /applications/{id}/pages` | Editor | page + optional template components/navigation; slug/system key validation |
| `GET /applications/{id}/page-templates` | builder read | versioned blank/table/CRUD/analytics template registry |
| `POST /applications/{id}/pages/from-template` | Owner/Admin | page + typed components atomik materializasiya; model compatibility + draft lock |
| `GET /applications/{id}/pages/{pid}` | builder read | page + component tree + bindings |
| `PATCH /applications/{id}/pages/{pid}` | Editor | expected page/draft version; config schema validation |
| `DELETE /applications/{id}/pages/{pid}` | Editor | system/default/navigation/reference impact; soft delete |
| `POST /applications/{id}/pages/{pid}/duplicate` | Editor+idempotency | deep copy components, new IDs/key/slug |
| `GET /applications/{id}/component-registry` | builder read | implemented type/version/data-source/action/minimum-grid contract |
| `GET /applications/{id}/pages/{pid}/components` | builder read | active components ordered by page layout order |
| `POST /applications/{id}/pages/{pid}/components` | Owner/Admin | registry type/version/config + typed binding + responsive grid validation |
| `GET /applications/{id}/pages/{pid}/components/{cid}` | builder read | tenant/page-scoped component |
| `PATCH /applications/{id}/pages/{pid}/components/{cid}` | Owner/Admin | optimistic version; typed config/binding/access/grid validation |
| `DELETE /applications/{id}/pages/{pid}/components/{cid}?version={v}` | Owner/Admin | optimistic soft delete |
| `PUT /applications/{id}/pages/{pid}/components/layout` | Owner/Admin | full-set positions/versions; row lock; no duplicate/missing IDs; breakpoint collision validation |
| `POST /applications/{id}/draft/validate` | builder | compile validation only; results no mutation except cached validation |

Hər builder mutation `application_drafts.revision++`, aggregate version və audit yazır. Autosave command-ləri `clientMutationId` ilə idempotentdir. Conflict səssiz overwrite etmir.

## Preview/publish

| Endpoint | Cədvəllər və davranış |
|---|---|
| `GET /applications/{id}/preview-tokens` | Owner/Admin | token metadata/status; raw token və hash response-a çıxmır |
| `POST /applications/{id}/preview-tokens` | Owner/Admin | 256-bit raw capability bir dəfə qaytarılır; yalnız SHA-256 hash saxlanır; 60–900 saniyə, draft revision bound |
| `DELETE /applications/{id}/preview-tokens/{tid}` | Owner/Admin | active token revoke + audit/outbox |
| `GET /{lang}/preview/{token}/bootstrap` | public capability token | draft navigation/application manifest; no-store/noindex; revision/expiry/revoke enforcement |
| `GET /{lang}/preview/{token}/panels/{panelSlug}/pages/{pageSlug}` | public capability token | page component tree + lazım olan model schema; `SCHEMA_ONLY`, record data qaytarılmır |
| `POST /applications/{id}/publish/validate` | Developer | full compile/impact/entitlement result |
| `POST /applications/{id}/publish` | Developer + Idempotency-Key | publish_job create; lock; async/sync `202` |
| `GET /applications/{id}/publish-jobs/{jid}` | builder | stage/progress/errors |
| `GET /applications/{id}/versions` | builder | published_versions metadata |
| `GET /applications/{id}/versions/{vid}` | builder | manifest/diff-safe snapshot metadata |
| `POST /applications/{id}/versions/{vid}/rollback` | Developer + recent auth | compatibility validate; new version from old snapshot, never mutate old |

Publish pipeline `STATE-TRANSACTIONS-EVENTS.md`-də normativdir.

Publish və rollback activation final transaction-da application row-u yenidən
oxuyur. Soft-deleted və ya platform-suspended application üçün activation
bloklanır; paralel Root suspension-u `ACTIVE` statusu ilə overwrite edilmir.

Hazırkı sync publish boundary-si `PublishedVersion` sətrində eyni release formatı ilə
`uiSnapshot`, `schemaSnapshot` və `capabilityManifest` proyeksiyalarını, həmçinin geriyə
uyğun tam `snapshot` envelope-unu bir transaction-da yaradır. `expectedRevision` draft
lock-u və application `publishedVersion` compare-and-swap paralel publish-i qoruyur.
Release sətri DB trigger-i ilə append-only-dir: mövcud release update edilmir, yeni
version yaradılır. Parent application mövcud olduğu müddətdə direct release delete də
bloklanır; application purge zamanı FK cascade release tarixçəsini lifecycle ilə birlikdə
təmizləyə bilir. Migration əvvəlki version-ları eyni formatda backfill edir.

Preview frontend-i Studio shell-i olmadan həmin runtime renderer-i açır və fixed preview banner göstərir. Banner
daxilində publish action-u yalnız valid builder authentication ilə işləyir; raw preview capability təkbaşına
publish səlahiyyəti vermir. Publish uğurlu olduqda domain event eyni tabda published bootstrap-a keçidi başladır,
banner itir və cari panel/page saxlanılır. Bu transition contract hazır endpoint-lərin üzərində tamamlanacaq işdir,
mövcud `SCHEMA_ONLY` preview-in artıq işlək hissəsi kimi qəbul edilmir.

## Runtime schema/read

Runtime base same-origin:

```text
GET /api/runtime/bootstrap
GET /api/runtime/panels/{panelSlug}/pages/{pageSlug}
GET /api/runtime/models/{modelKey}/schema
```

Bootstrap domain/application/publishedVersion resolve edir, user membership/access, theme, locales, allowed panels, navigation, system-page routes və CSRF/session metadata qaytarır. UI runtime yalnız release-in `uiSnapshot` proyeksiyasını, record/file/relation schema resolver-ləri yalnız həmin active version-un `schemaSnapshot` proyeksiyasını oxuyur. Hosted context, public site discovery və public-registration brand metadata-sı (`name`, `slug`, `defaultLanguage`, `theme`) də həmin `uiSnapshot`-dan gəlir; `/sites/{slug}` lookup-u live Application slug-u deyil, current release UI slug-ını seçir. Beləliklə draft slug publish-dən əvvəl route yaratmır və əvvəlki published URL işləyir. `visibility`, access və registration mode kimi təhlükəsizlik state-ləri isə request vaxtında canlı application authority-sindən yoxlanılır. Capability runtime config və binding-lər üçün eyni pinned release-in `capabilityManifest`-ini istifadə edir; bootstrap başlayan anda seçilmiş version request boyunca dəyişmir və paralel publish UI `N` ilə capability `N+1` qarışığı yarada bilmir. Hər request-də cari installation identity/status-un hələ `ACTIVE` olmasını per-application revocation sərhədi, platform disable policy-sini isə authoritative global kill-switch kimi ayrıca yoxlayır. Builder draft məlumatı növbəti publish-ə qədər runtime-a sızmır; malformed release proyeksiyası fail-closed cavablanır.

Canlı application authority hər hosted və ID-li runtime request-də də yoxlanılır:
`deletedAt != null` və `status=SUSPENDED` release/cache mövcud olsa belə access-i
fail-closed bağlayır. Tenant domain və ya builder əməliyyatı bu platform fence-i
aça bilməz.

## Runtime records

Hazırkı backend route-ları `/{lang}/applications/{applicationId}/data` tenant sərhədindədir.
Application-scoped user/RBAC P6 mərhələsində qoşulana qədər permission scope-u workspace
OWNER/ADMIN və member ownership qaydaları ilə təmin edilir.

| Endpoint | Permission/scope | Cədvəllər və davranış |
|---|---|---|
| `GET /{lang}/applications/{applicationId}/data/{modelKey}` | workspace + model ownership scope | scoped records; default pagination |
| `POST /{lang}/applications/{applicationId}/data/{modelKey}/query` | workspace + model ownership scope | typed AND filters, search, sort, page/limit |
| `POST /{lang}/applications/{applicationId}/data/{modelKey}/aggregate` | workspace + model ownership scope | COUNT və indexed numeric SUM/AVG/MIN/MAX; typed filters |
| `POST /{lang}/applications/{applicationId}/data/{modelKey}` | workspace member | validate schema/relations; record + index/unique + audit/outbox atomik |
| `GET /{lang}/applications/{applicationId}/data/{modelKey}/{recordId}` | workspace + model ownership scope | scoped record; unauthorized `404` |
| `PATCH /{lang}/applications/{applicationId}/data/{modelKey}/{recordId}` | workspace + model ownership scope | expected version; validate field/relation diff; audit/outbox |
| `DELETE /{lang}/applications/{applicationId}/data/{modelKey}/{recordId}` | workspace + model ownership scope | relation onDelete enforcement; soft delete/bounded cascade; audit/outbox |
| `GET /{lang}/applications/{applicationId}/data/{modelKey}/{recordId}/relations/{key}` | source və target ownership scope | relation edges + related scoped records |

Bulk və export endpoint-ləri növbəti mərhələdir; hazırkı API-də mövcud kimi göstərilmir.

### Record create transaction

```text
resolve active published model/schema
→ authorize Create + application membership
→ normalize/validate fields
→ check unique values scoped application/model
→ validate relation target ownership/scope
→ BEGIN
  application_records
  record_relations
  record_index_values
  record_unique_values
  audit_logs
  outbox_events(record.created)
→ COMMIT
```

JSONB unique field yalnız application/model scope-da DB-backed unique registry/index ilə qorunur; service-only precheck kifayət deyil.

### Delete relation semantics

- `RESTRICT`: active edge varsa `409 RECORD_RELATION_RESTRICTED`.
- `SET_NULL`: edge-lər transaction-da silinir, target record qalır.
- `CASCADE`: bounded kiçik graph transaction; böyük graph impact job + status, cycle detection məcburi.

## File API

| Endpoint | Davranış |
|---|---|
| `POST /api/{lang}/applications/{id}/assets` | multipart upload; model/field context, MIME/magic-byte/malware marker, size/quota və tenant yoxlaması |
| `GET /api/{lang}/applications/{id}/assets` | Owner bütün asset-ləri; member yalnız öz PRIVATE və application-public asset-ləri görür |
| `GET /api/{lang}/applications/{id}/assets/{assetId}` | eyni visibility policy ilə təhlükəsiz metadata |
| `POST /api/{lang}/applications/{id}/assets/{assetId}/access-url` | HMAC-li, application-bound, 30–3600 saniyəlik content URL |
| `GET /api/{lang}/applications/{id}/assets/content?token=...` | public bearer-link content stream; token, expiry, live application authority və READY status yoxlanır |
| `DELETE /api/{lang}/applications/{id}/assets/{assetId}` | uploader/Owner + optimistic version; active record reference varsa bloklanır |

Binary local object-storage adapter-də, metadata PostgreSQL-də saxlanılır. Storage key client-dən qəbul edilmir.
Application row lock altında quota atomik hesablanır. `IMAGE`, `FILE`, `MULTIPLE_FILES` record field-ləri yalnız
həmin application-a məxsus `READY` asset UUID-lərini qəbul edir; reference registry record transaction-ı ilə
birlikdə yenilənir. Production-da local adapter S3-compatible adapter ilə əvəz edilə bilər, API contract dəyişmir.

Metadata/list/upload/access-url/delete və content stream soft-deleted və ya
platform-suspended application üçün bloklanır. Signed content URL yalnız token
verilən anda yox, stream zamanı da live application authority-ni yoxlayır; buna
görə suspension/delete əvvəl verilmiş linki dərhal yararsız edir.

## Notifications/system runtime

```text
GET    /api/notifications
PATCH  /api/notifications/{id}/read
POST   /api/notifications/read-all
GET    /api/profile
PATCH  /api/profile
GET    /api/settings/personal
PATCH  /api/settings/personal
GET    /api/audit
```

Hamısı resolved application membership scope-da işləyir. Audit SIMPLE owner/all, user/own; RBAC `Audit.View/ViewOwn/Export` qaydasını tətbiq edir.
