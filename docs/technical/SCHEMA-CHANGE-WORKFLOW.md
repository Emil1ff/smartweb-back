# Release-safe schema change workflow

Bu sənəd SmartWeb-in generic, multi-tenant application builder-ində mövcud
record-ları olan field üçün release-safe constraint/index dəyişikliklərinin
authoritative backend kontraktıdır. Axın `DataModel`, `DataField`,
`ApplicationRecord` və immutable application release-lərinə aiddir.

SmartWeb vertical-agnostic platformadır. Retired SmartCare prototipi current
runtime deyil və onun inert saxlanılan tarixi cədvəlləri bu generic field
migration axınının hissəsi deyil. Gələcək domain package öz migration lifecycle
contract-ını daşımalı və core-un schema operatorundan birtərəfli asılı olmalıdır;
core vertical package-dan asılı ola bilməz.

> Cari status: backend release
> `889df070feb789fc8b104805c78071f7da399329` və
> `20261018230000_release_safe_schema_change_plans` migration-u 2026-10-18-də
> demo production VM-ə birlikdə deploy olunub; production `63/63` migration-dadır.
> Uyğun frontend workflow-u feature commit-i
> `0e269da3c97846aa138b8ead6eeee106bd85c59b` ilə Netlify-da canlıdır. Backup
> yolları/hash-ləri, database invariant və live probe nəticələri
> [Worklog-da](../WORKLOG.md#2026-10-18--generic-release-safe-schema-change-workflow-u)
> qeyd edilib. Origin TLS və authenticated operator lifecycle smoke-u ayrıca
> açıq release-readiness yoxlamalarıdır; bu status onları tamamlanmış saymır.

## Məqsəd və invariantlər

Birbaşa field `PATCH` yalnız təhlükəsiz dəyişikliklər üçündür. Affected model
cari active published schema-da varsa və ya modeldə aktiv record varsa,
constraint/index dəyişikliyi `SCHEMA_CHANGE_PLAN_REQUIRED` ilə plan axınına
yönəlir. Application-un əvvəlki release-i olsa belə, active release-də heç vaxt
yer almamış və record-u olmayan yeni draft-only model birbaşa konfiqurasiya edilə
bilər. Plan endpoint-inə birbaşa müraciət də bu sərhədi keçmir: model active
release snapshot-da yoxdursa və aktiv record daşımırsa proposal
`SCHEMA_CHANGE_PLAN_NOT_REQUIRED` ilə rədd edilir; operator adi field `PATCH`
axınından istifadə etməlidir.

Axının əsas invariantləri:

- bir modeldə eyni vaxtda yalnız bir unresolved plan ola bilər;
- plan application, model və field scope-una composite foreign key-lərlə bağlıdır;
- source identity, version snapshot-ları, constraint snapshot-ları və backfill
  seçimi plan yarandıqdan sonra dəyişməzdir;
- hər command planın cari `version` dəyərini tələb edir;
- `ACTIVE` və `rolledBackAt != null` plan DB trigger-i ilə immutable-dır;
- active runtime həmişə immutable published release schema-sını oxuyur;
- `READY` yalnız publish-ə hazır deməkdir, active runtime-a tətbiq olunmuş demək
  deyil;
- audit/outbox metadata-sı default, validation payload-u və record data-sını
  daşımır.

## V1 sərhədi: yalnız monoton gücləndirmə

V1 aşağıdakı additive dəyişiklikləri dəstəkləyir:

- `required: false -> true`;
- `unique: false -> true` (`indexed` avtomatik `true` olur);
- `indexed`, `searchable`, `sortable`: `false -> true`;
- mövcud `validation` boş olduqda validation qaydasının əlavə olunması.

Constraint zəiflətmək, mövcud validation qaydasını dəyişmək/silmək, field type
dəyişmək və bir plan daxilində label/presentation dəyişikliyi etmək bu axının
xaricindədir. Belə request `SCHEMA_CHANGE_KIND_UNSUPPORTED` ilə rədd olunur.
Gələcəkdə bunlar dual-schema və forward/reverse adapter-li ayrıca migration
workflow-u tələb edir.

V1 planı yalnız adi, non-system scalar field-lər üçündür. Aşağıdakı sərhədlər
fail-closed-dur:

- system field: `SCHEMA_CHANGE_SYSTEM_FIELD_UNSUPPORTED`;
- `RELATION`: `SCHEMA_CHANGE_RELATION_FIELD_UNSUPPORTED`;
- asset-backed `FILE`, `IMAGE`, `MULTIPLE_FILES`:
  `SCHEMA_CHANGE_ASSET_FIELD_UNSUPPORTED`.

Asset-backed field-lər `FileAssetReference` doğrulama/sinxronlaşdırmasını və
tenant ownership invariantlərini qoruyan ayrıca asset-aware migration planı
tələb edir; generic JSON backfill bu işi əvəz etmir.

Published və ya populated relation üçün `required`/`onDelete` dəyişməsi də field
planına daxil deyil və hazırda `SCHEMA_CHANGE_KIND_UNSUPPORTED` qaytarır. Relation
silinməsi ayrıca impact-token + soft-deprecation axınıdır.

### Validation config kontraktı

Validation config record sayından və dəyərindən əvvəl, proposal sərhədində
fail-closed yoxlanır; buna görə boş modeldə invalid pattern `VALIDATED` ola
bilməz. Eyni yoxlama field create/update, nested model create və validate/
backfill preflight-da da təkrarlanır.

- `TEXT`, `LONG_TEXT`, `RICH_TEXT`, `PHONE`, `EMAIL`, `URL`:
  `minLength`, `maxLength`, `pattern`;
- `INTEGER`, `DECIMAL`, `CURRENCY`, `PERCENT`: `min`, `max`;
- `SELECT`, `MULTI_SELECT`: unikal string-lərdən ibarət `options`;
- başqa plan-supported tiplər: yalnız boş validation object-i.

Unknown key, yanlış value shape və `min > max`/`minLength > maxLength` rədd
olunur. Length-lər non-negative integer olmalıdır. Pattern maksimum 256 simvol
və RE2 dialektindədir; server onu linear-time `re2js` ilə compile və icra edir.
Backreference, lookaround və RE2-nin dəstəkləmədiyi syntax qəbul edilmir. Tenant
pattern-i native JavaScript `RegExp` ilə record data-sı üzərində işlədilmir.

`backfillDefault` yalnız bu plan zamanı çatışmayan dəyərləri doldurur; field-in
davamlı `defaultValue` qaydasına çevrilmir. Üç seçim fərqlidir:

```text
backfillDefaultProvided=false              -> default göndərilməyib
backfillDefaultProvided=true + concrete    -> typed default
backfillDefaultProvided=true + null        -> explicit JSON null
```

`required` hədəfində explicit `null` rədd olunur. Default-un ümumiyyətlə
göndərilməməsi isə qanunidir: bütün record-lar artıq doludursa validation keçə
bilər; missing dəyər varsa plan `FAILED` olur.

## State machine

```text
PROPOSED --validate--> VALIDATED --backfill--> BACKFILLING
    |                       |                      |
    +-------- failure ------+----------------------+--> FAILED
                                                   |
BACKFILLING --final successful batch--> READY --publish--> ACTIVE
       ^                                  |
       |                                  +--rollback--> FAILED + rolledBackAt
FAILED --retry before backfill--> PROPOSED
FAILED --retry after backfill started--> BACKFILLING

any non-ACTIVE unresolved state --rollback--> FAILED + rolledBackAt
```

`rolled back` ayrıca enum status deyil; `status=FAILED` və non-null
`rolledBackAt/rolledBackBy` ilə terminal history kimi təmsil olunur.

Serverin qaytardığı `allowedActions` UI üçün authority-dir:

| State | `allowedActions` | Qeyd |
| --- | --- | --- |
| `PROPOSED` | `VALIDATE`, `ROLLBACK` | source snapshot hələ dəyişməyib |
| `VALIDATED` | `BACKFILL`, `ROLLBACK` | bounded preflight keçib |
| `BACKFILLING` | `BACKFILL`, `ROLLBACK` | növbəti batch explicit command tələb edir |
| `READY` | `ROLLBACK` | publish planı atomik `ACTIVE` edir |
| unresolved `FAILED` | `RETRY`, `ROLLBACK` | model slot-u tutulur |
| `ACTIVE` və ya rolled-back | boş | terminal/immutable |

Frontend statusdan action uydurmamalı, `allowedActions` olduqda onu istifadə
etməlidir. `progress` proyeksiyası `{ processed, total, complete }` qaytarır.

## Permission və tenant sərhədi

Bütün plan list/get və mutation endpoint-ləri `SchemaSupportService.write`
istifadə edir:

- workspace `OWNER` və `ADMIN` icazəlidir;
- platform Root policy səviyyəsində explicit bypass-a malikdir;
- digər workspace/application member-ləri planı oxuya və dəyişə bilməz;
- ayrıca yeni permission code yaradılmayıb;
- publish də workspace `OWNER`/`ADMIN` və ya Root tələb edir;
- runtime record access ayrıca application membership, permission və record
  scope policy-si ilə idarə olunur.

URL-dəki `applicationId`, `modelId`, `fieldId` scope authority-dir. Body-dəki ID
authorization sübutu deyil. Plan cədvəlindəki composite foreign key-lər modelin
başqa application-dan, field-in başqa modeldən və activation release-inin başqa
application-dan seçilməsini DB səviyyəsində bloklayır.

## API contract

Base path:

```text
/api/{lang}/applications/{applicationId}
```

| Method və path | Body/query | Məna |
| --- | --- | --- |
| `GET /schema-change-plans?modelId={uuid}` | optional model filter | unresolved planlar + maksimum 100 terminal history sətri |
| `GET /schema-change-plans/{planId}` | — | tenant-scoped cari snapshot |
| `POST /models/{modelId}/fields/{fieldId}/change-plans` | propose body | immutable source/target snapshot ilə plan yarat |
| `POST /schema-change-plans/{planId}/validate` | `{ expectedVersion }` | source check + bounded preflight |
| `POST /schema-change-plans/{planId}/backfill` | `{ expectedVersion, batchSize? }` | 1–500 record; default `100` |
| `POST /schema-change-plans/{planId}/retry` | `{ expectedVersion }` | FAILED planı uyğun mərhələdən davam etdir |
| `POST /schema-change-plans/{planId}/rollback` | `{ expectedVersion }` | planı non-destructive terminal history-yə keçir |

Propose body flat-dır; nested `target` və `backfillValue` köhnə/yanlış contract
sayılır:

```json
{
  "expectedPublishedVersion": 3,
  "expectedDraftRevision": 17,
  "expectedModelVersion": 8,
  "expectedFieldVersion": 4,
  "required": true,
  "unique": true,
  "indexed": true,
  "searchable": true,
  "sortable": true,
  "validation": { "minLength": 2 },
  "backfillDefaultProvided": true,
  "backfillDefault": "unknown"
}
```

Target flag-lardan ən az biri və ya `validation` göndərilməlidir. Bütün target
sahələr optionaldır; göndərilməyən sahə source dəyərini saxlayır. Propose zamanı
application published version, draft revision, model version və field version
request snapshot-ı cari state-lə exact yoxlanır. Plan yarandıqdan sonra
`sourceDraftRevision` minimum provenance kimi işləyir: validate/backfill zamanı
cari draft ondan geri qala bilməz, amma unrelated page/theme dəyişikliyinin
revision artırması planı stale etmir. Active published version və affected
model/field version + constraint snapshot-ları isə exact qalır.

Success envelope-un `data.plan` hissəsi persisted plan sahələrinə əlavə olaraq
`allowedActions` və `progress` qaytarır. List/get cavabları model və field-in
minimum identity/version proyeksiyasını da əlavə edir. List response
`history: { limit: 100, truncated }` qaytarır.

### Record optimistic delete contract-ı

Schema migration zamanı stale runtime silmələrinin data itirməməsi üçün record
DELETE body-si məcburidir:

```http
DELETE /api/{lang}/applications/{applicationId}/data/{modelKey}/{recordId}
Content-Type: application/json

{"expectedVersion": 7}
```

Stale və ya artıq silinmiş record `409 RECORD_VERSION_CONFLICT` qaytarır. Mövcud
PATCH compatibility contract-ı fərqlidir və `{ "version": 7, ... }` saxlayır;
client DELETE üçün `version` göndərməməlidir.

## Bounded preflight və authoritative backfill

`validate` bütün dataset üçün zəmanət deyil. Server ID sırası ilə 500-lük
page-lərdə maksimum `5,000` aktiv record yoxlayır və impact-da bunları qaytarır:

- `totalRecords`;
- `missingRequired`, `unsupportedValues`, `duplicateValues`;
- bounded sample record ID-ləri;
- `validationScannedRecords`;
- `validationComplete`;
- `validationLimit`.

`VALIDATED` yalnız version/config check-in və bu bounded preflight-ın keçdiyini
bildirir. `validationComplete=false` olduqda scan olunmayan record-lar barədə
heç bir yekun uniqueness/type/required zəmanəti verilmir. Operator və UI
`validationScannedRecords / totalRecords` göstəricisini açıq göstərməlidir.

`BACKFILLING`-ə keçməzdən əvvəl server eyni yoxlamanı model lock-u altında yenidən
edir. Son authority resumable backfill-dir:

1. Hər batch record-u runtime ilə eyni `RecordValueService` codec-i ilə
   normalize edir.
2. Missing required dəyər varsa explicit default tətbiq edir; default yoxdursa
   əməliyyat fail olur.
3. Field üzrə index və unique registry sətrlərini yenidən qurur.
4. DB unique constraint dataset üzrə collision-u dəqiq bloklayır.
5. Son batch bitəndə field/model version-ları target-a keçir, draft revision
   toxunur və plan `READY` olur.

Hər backfill çağırışı ayrıca qısa transaction-da maksimum 500 record işləyir.
Client sonsuz polling və avtomatik batch loop qurmamalıdır; növbəti batch operator
əməli, kontrollu job və ya explicit orchestration ilə başlamalıdır.

## Lock və write fence-lər

Schema planı və publish aşağıdakı PostgreSQL transaction advisory lock-larını
exclusive alır; runtime mutation eyni lock-ları shared alır:

```text
{applicationId}:publish-schema
{applicationId}:data-migration
{applicationId}:schema-change:{modelId}
```

Davranış:

- bütün unresolved statuslar (`PROPOSED`, `VALIDATED`, `BACKFILLING`, `READY`,
  `FAILED`) affected model üçün field/model/relation builder schema mutation-
  larını `MODEL_SCHEMA_CHANGE_IN_PROGRESS` ilə bloklayır; relation iki endpoint-
  in hər ikisini yoxlayır, unrelated model və Studio səthləri açıq qalır;
- `PROPOSED` və `VALIDATED` zamanı runtime write açıq qalır; backfill başlananda
  preflight lock altında təkrar olunur;
- `BACKFILLING`, `READY` və unresolved `FAILED` affected model üçün create,
  update və delete-i `SCHEMA_CHANGE_WRITE_FROZEN` ilə bloklayır;
- record cascade delete başqa modellərə toxuna bildiyi üçün application-wide
  unresolved plan yoxlaması aparır;
- runtime mutation başlamazdan əvvəl active release version-u yenidən yoxlanır;
  dəyişibsə `RUNTIME_RELEASE_VERSION_CONFLICT` qaytarılır;
- read/query-lər köhnə active immutable release schema-sı ilə davam edir;
- `READY` publish olunana və ya rollback edilənə qədər write fence saxlayır.

## Publish semantikası

Publish aşağıdakı unresolved statuslarda fail-closed bloklanır:

```text
PROPOSED, VALIDATED, BACKFILLING, FAILED (rolledBackAt=null)
```

`READY` blocker deyil. Publish transaction-ı planın source published version-unu,
target model/field version-larını və target constraint snapshot-ını cari state-lə
exact yoxlayır. `targetDraftRevision` isə minimum provenance-dir: publish-in
`expectedRevision` dəyəri ondan böyük və ya bərabər olmalıdır. Beləliklə başqa
page/theme kimi unrelated builder dəyişikliyi READY planı brick etmir, affected
model schema-sının dəyişməsi isə yenə stale sayılır. Sonra immutable release
yaradılır, READY plan(lar) həmin `PublishedVersion` ID-si ilə `ACTIVE` edilir və
application active version pointer-i eyni transaction-da dəyişir. Bu addımlardan
biri fail olsa əvvəlki release active qalır.

Frontend plan siyahısını yeniləyə bilmədikdə “plan yoxdur” fərz etməməli və
publish-i fail-closed saxlamalıdır.

## Rollback və relation-edge retention

Plan rollback-u record preimage restore-u deyil. O:

- `READY` plan üçün field constraint-lərini source snapshot-a qaytarır və
  model/field version-larını artırır;
- source-da olmayan additive unique/index projection sətrlərini silir;
- release activation-u dayandırır;
- planı `FAILED + rolledBackAt` terminal history-sinə keçirir.

Backfill zamanı yazılmış default dəyərlər və canonicalized mövcud dəyərlər
qorunur. Buna email lowercase, URL və datetime normalization, numeric conversion,
`MULTI_SELECT` array dedupe və digər dəstəklənən runtime-codec çevirmələri
daxildir. Asset-backed `MULTIPLE_FILES` planı V1-də qəbul edilmir. Rollback bu
dəyərlərin əvvəlki JSON preimage-ını saxlamır və bərpa etmir; onlar source schema
altında etibarlı optional record data-sı kimi qalır.

Relation soft-delete də fiziki edge cleanup demək deyil. Draft relation
deprecate ediləndə `RecordRelation` edge-ləri saxlanılır ki, köhnə immutable
release identity-si və data tarixçəsi itirilməsin. Relation yeni active release-də
yoxdursa həmin retained edge `RESTRICT/CASCADE` qərarına daxil edilmir. Record
özünün real soft-delete əməliyyatında ona bağlı aktiv və retained edge-lər fiziki
silinir. Publish zamanı ayrıca relation-edge cleanup hazırda yoxdur.

`ACTIVE` schema plan rollback edilmir. Köhnə application release-inin yenidən
aktivləşdirilməsi ayrıca publish compatibility/release rollback problemidir.

## Failure və recovery

Əsas stabil error code-lar:

| Code | Operator reaksiyası |
| --- | --- |
| `SCHEMA_CHANGE_PLAN_REQUIRED` | direct field save əvəzinə plan yarat |
| `SCHEMA_CHANGE_SYSTEM_FIELD_UNSUPPORTED` | system field-i plan UI/API ilə dəyişmə |
| `SCHEMA_CHANGE_RELATION_FIELD_UNSUPPORTED` | dedicated relation migration workflow-u gözlə |
| `SCHEMA_CHANGE_ASSET_FIELD_UNSUPPORTED` | FILE/IMAGE/MULTIPLE_FILES üçün asset-aware migration workflow-u gözlə |
| `MODEL_SCHEMA_CHANGE_IN_PROGRESS` | mövcud unresolved planı bitir və ya rollback et |
| `SCHEMA_CHANGE_SOURCE_VERSION_CONFLICT` | application/draft/model/field snapshot-ını yenilə |
| `SCHEMA_CHANGE_PLAN_VERSION_CONFLICT` | planı GET ilə yenilə; köhnə command-i kor-koranə təkrarlama |
| `SCHEMA_CHANGE_PLAN_STATE_CONFLICT` | server `status/allowedActions`-ı yenidən oxu |
| `SCHEMA_CHANGE_PLAN_STALE` | source və ya READY target artıq uyğun deyil; adətən rollback tələb olunur |
| `SCHEMA_CHANGE_VALIDATION_FAILED` | impact/blocker-ləri yoxla; source data düzəlişi üçün əvvəl rollback lazım ola bilər |
| `SCHEMA_CHANGE_BACKFILL_FAILED` | response-dakı FAILED planı saxla; transient səbəbdə retry, əks halda rollback |
| `SCHEMA_CHANGE_ROLLBACK_STALE` | target metadata dəyişib; manual operator araşdırması tələb olunur |
| `SCHEMA_CHANGE_PLAN_BLOCKS_PUBLISH` | unresolved blocker planları həll et |
| `SCHEMA_CHANGE_WRITE_FROZEN` | migration-u davam etdir, retry et və ya rollback et; bypass etmə |
| `RECORD_VERSION_CONFLICT` | record-u yenidən oxu və istifadəçidən qərar al |

FAILED plan bir-model slot-unu saxlayır; onun üstünə yeni plan yaratmaq olmaz.
Transient batch/unique registry problemi həll olunubsa `retry` cursor-dan davam
edir. Source data-nı normal runtime API ilə dəyişmək lazımdırsa əvvəl rollback
etmək, write fence açıldıqdan sonra data-nı düzəltmək və yeni plan təklif etmək
lazımdır.

## Audit, live event və observability

Hər lifecycle addımı audit və outbox event-i ilə eyni business transaction-a
bağlanır:

```text
builder.schema_change_plan.proposed.v1
builder.schema_change_plan.validated.v1
builder.schema_change_plan.backfilling.v1
builder.schema_change_plan.ready.v1
builder.schema_change_plan.failed.v1
builder.schema_change_plan.retried.v1
builder.schema_change_plan.rolled_back.v1
builder.schema_change_plan.active.v1
```

Event payload-u application/workspace/actor/plan/model/field/status identity-si
ilə məhduddur. UI live event aldıqda planı GET ilə yeniləyir; event payload-u
source of truth deyil və at-least-once çatdırılma üçün event ID ilə dedupe olunur.

## Operator checklist

Plan başlamazdan əvvəl:

- [ ] application/model/field və draft version-larının son snapshot-ını al;
- [ ] dəyişikliyin yalnız monoton v1 strengthening olduğuna əmin ol;
- [ ] modeldə unresolved plan olmadığını yoxla;
- [ ] default-un “missing”, typed value və explicit `null` fərqini təsdiqlə;
- [ ] böyük dataset üçün bounded preflight-ın yalnız ilkin siqnal olduğunu qəbul et.

Validation və backfill zamanı:

- [ ] `validationComplete`, scanned/total, blocker sample-ları və plan version-u yoxla;
- [ ] batch-i 1–500 aralığında explicit davam etdir;
- [ ] FAILED olduqda error code, request ID və plan snapshot-ını saxla;
- [ ] write fence-i direct DB yazısı ilə bypass etmə;
- [ ] retry və rollback arasında data/preimage trade-off-unu operatora göstər.

Publish və deploy zamanı:

- [ ] yalnız `READY` planın publish-ə keçməsinə icazə ver;
- [ ] publish-dən əvvəl plan list refresh uğursuzdursa fail-closed qal;
- [ ] migration-un target DB-də tətbiqini, DB trigger/partial index-i və release
      SHA-sını faktiki mühitdə yoxla;
- [ ] publish-dən sonra planın `ACTIVE`, active release-in yeni version və model
      write-larının yenidən açıq olduğunu yoxla;
- [ ] rollback testində canonicalized/default-filled record data-sının qalmasını
      gözlənilən davranış kimi təsdiqlə.

## Test və CI sərhədi

Repository-də unit testlər və `_test` suffix guard-lı focused DB/API audit
script-ləri mövcuddur. Cari backend CI workflow-u quality, legacy migration,
isolated E2E, immutable-release və release-audit job-larını müəyyən edir.
Schema-change API happy path-i `audit:mvp` daxilindəki record-engine fazası ilə
dolayı wire olunub; convenience API aliasını ayrıca çağırmaq eyni auditi
təkrarlayar. DB trigger/partial-index focused auditi `database-contracts` job-
unda isolated database hazırlandıqdan sonra `npm run audit:schema-change-plans`
ilə ayrıca wire olunub. Script-in mövcudluğu və ya lokal run remote GitHub job-
un uğuru demək deyil.

CI workflow-ları, branch protection və production deployment üç ayrı sübutdur.
`main` push-u yalnız workflow/deploy trigger-i ola bilər; GitHub run statusu,
hosting provider statusu və live health/contract probe olmadan “production-da
aktivdir” yazılmamalıdır.

Kod authority-si:

- [`SchemaChangePlansService`](../../src/modules/data-schema/services/schema-change-plans.service.ts)
- [`DataSchemaController`](../../src/modules/data-schema/controllers/data-schema.controller.ts)
- [`RecordSchemaService`](../../src/modules/records/services/record-schema.service.ts)
- [`PublishingService`](../../src/modules/publishing/services/publishing.service.ts)
- [`SchemaChangePlan` migration-u](../../prisma/migrations/20261018230000_release_safe_schema_change_plans/migration.sql)
