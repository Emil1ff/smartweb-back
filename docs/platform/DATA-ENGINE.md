# Dynamic data engine

## Əsas ayrılıq

```text
DataModel → məlumatın strukturu
Record    → həmin struktura uyğun məlumat
Page      → məlumatın təqdimatı
Component → table/form/chart kimi UI elementi
```

Bir model çox səhifədə istifadə oluna bilər. Səhifə silinəndə model və record-lar silinmir.

## Metadata modeli

```text
DataModel
├── id, applicationId
├── key, name, pluralName
├── status, version
├── ownershipMode
└── DataField[]

DataField
├── key, label, type
├── required, unique, defaultValue
├── validation
├── indexed, searchable, sortable
└── presentation metadata
```

Başlanğıc field type-ları:

```text
TEXT, LONG_TEXT, RICH_TEXT
INTEGER, DECIMAL, CURRENCY, PERCENT
BOOLEAN
DATE, DATETIME, TIME
EMAIL, PHONE, URL
SELECT, MULTI_SELECT
IMAGE, FILE, MULTIPLE_FILES
RELATION
```

System field-lər avtomatikdir:

```text
id, createdAt, updatedAt, deletedAt,
createdBy, updatedBy, ownerId, assignedTo, version
```

`id` hər model üçün platform-managed immutable UUID primary key-dir və istifadəçi tərəfindən dəyişdirilmir.
İstifadəçi field-i unique business identifier ola bilər, amma primary key olmur. Relation child/dependent tərəfdə
virtual `FK` field kimi göstərilir; record engine həmin dəyəri raw JSON field kimi deyil, `RecordRelation` edge-i
kimi idarə edir.

## Record storage

```text
ApplicationRecord
- id UUID
- applicationId UUID
- modelId UUID
- schemaVersion Int
- data JSONB
- ownerId/assignedTo
- createdBy/updatedBy
- createdAt/updatedAt/deletedAt
- version Int
```

Hər model üçün runtime Prisma model/migration yaradılmır. Validation metadata schema-dan compile edilərək write zamanı server-side tətbiq olunur.

## Query və indeks

- Hər query `applicationId + modelId` ilə scope olunur.
- Filter/sort yalnız modeldə icazəli field-lər üzrə qurulur.
- Client raw SQL/operator göndərə bilməz; typed filter AST istifadə olunur.
- Tez-tez query olunan field-lər üçün expression/generated index registry saxlanılır.
- Full-text search ayrıca PostgreSQL search vector və ya gələcək search adapter-i ilə edilir.
- Böyük record cədvəli application/model hash və ya zaman üzrə partition edilə bilər.

## Relation modeli

```text
DataRelation
- applicationId
- sourceModelId
- targetModelId
- type: ONE_TO_ONE | ONE_TO_MANY | MANY_TO_MANY
- sourceKey / targetKey
- onDelete: RESTRICT | SET_NULL | CASCADE
- required
```

Runtime edge:

```text
RecordRelation
- applicationId
- relationId
- sourceRecordId
- targetRecordId
- createdAt/createdBy
```

Relation yalnız eyni application daxilində qurulur. Cross-application relation ilkin versiyada qadağandır.
Eyni iki fərqli model arasında istiqamətdən asılı olmayaraq yalnız bir aktiv relation ola bilər. Bununla yanaşı,
bir model fərqli modellərin hər biri ilə ayrıca relation qura bilər. Self-relation MVP-də qadağandır.

## Relation UX

UI texniki foreign key əvəzinə cümlə göstərir:

```text
Bir Customer-in çoxlu Order-i ola bilər.
Hər Order bir Customer-ə aiddir.
```

Creation cədvəl kartından başladığı üçün context model source/parent kimi məlumdur; istifadəçi yalnız digər modeli
və cardinality-ni seçir. ONE_TO_MANY üçün parent collection key və child virtual FK avtomatik yaranır:

```text
Mtk.id          PK
Complex.mtk_id  FK → Mtk.id
Mtk.complexes   relation collection
```

Diagram xətti ümumi kart kənarına deyil, PK/FK field sətirlərinə bağlanır. Tam UX kontraktı
[BUILDER-STUDIO-UX.md](BUILDER-STUDIO-UX.md)-dədir.

Default delete behavior `RESTRICT`-dir. `CASCADE` impact count, güclü warning və publish validation tələb edir.

## PostgreSQL sxem və relation SQL artefaktı

Studio istifadəçisi yaratdığı metadata sxemini və seçilmiş relation-u PostgreSQL kodu kimi çıxara bilər:

```http
POST /api/{lang}/applications/{applicationId}/schema/sql-export
```

Bu export platformanın daxili tenant cədvəllərinin dump-u deyil. SmartWeb runtime-da record-ları JSONB və edge
registry ilə idarə etməyə davam edir; artefakt isə xarici PostgreSQL bazası üçün `NORMALIZED_DDL`
təqdimatıdır və açıq şəkildə `safeToExecuteAgainstSmartWebDatabase: false` qaytarır.

Field mapping əsasları:

```text
TEXT/LONG_TEXT/RICH_TEXT/EMAIL/PHONE/URL/SELECT → TEXT
INTEGER                                          → BIGINT
DECIMAL/CURRENCY/PERCENT                         → NUMERIC(65,20)
BOOLEAN/DATE/DATETIME/TIME                       → uyğun PostgreSQL scalar
MULTI_SELECT                                     → TEXT[]
IMAGE/FILE                                       → UUID
MULTIPLE_FILES                                   → UUID[]
RELATION                                         → scalar field deyil
```

`required`, `unique`, typed default, numeric/length/options check-ləri və istəyə bağlı indekslər DDL-ə çevrilir.
JavaScript regex-i PostgreSQL regex-i kimi kor-koranə yazılmır; warning verilir.

Relation mapping:

- `ONE_TO_MANY`: target/child cədvəlində virtual FK → source/parent `id`;
- `ONE_TO_ONE`: eyni FK + `UNIQUE`;
- `MANY_TO_MANY`: iki FK və composite PK olan junction table;
- hər relation bölməsində istifadəçinin kopyalaya biləcəyi commentli `SELECT ... JOIN` nümunəsi.

Artefakt deterministikdir: eyni draft revision və options eyni content/checksum verir. Bütün identifier-lər quote
edilir, 63-byte limitinə collision-resistant hash ilə uyğunlaşdırılır, arbitrary SQL və identifier request-dən
qəbul edilmir. Yalnız workspace Owner/Admin və platform Root export edə bilər. Uğurlu əməliyyat SQL mətnini
saxlamadan audit olunur; draft revision və outbox dəyişmir.

## Schema dəyişiklikləri

Schema dəyişməsi iki kateqoriyadır:

- compatible: optional field əlavə etmək, label dəyişmək;
- breaking: required field, type dəyişmək, field/relation silmək.

Breaking change üçün:

1. impact analysis;
2. existing record validation;
3. default/backfill və ya migration rule;
4. preview;
5. publish zamanı background migration;
6. uğursuzluqda rollback.

Model, field və relation deletion üçün impact preview artıq runtime contract-dır. Preview ilə DELETE arasında
resource row-u lock olunur, optimistic version və dependency-lər yenidən hesablanır; köhnə impact token qəbul
edilmir. Draft reference-lər blocker, immutable published snapshot reference-ləri isə warning-dir. Relation
edge-lərinin silinməsi atomikdir; deprecated field-in record JSON dəyəri saxlanılır.

Field dərhal hard delete edilmir; əvvəl deprecated/hidden olur. Published version köhnə field identity-sini tələb etdikcə metadata qorunur.

## File storage

Faylın özü object storage-da, metadata DB-də saxlanılır. Signed URL, MIME/size validation, checksum, virus scan, tenant scope, quota və orphan cleanup məcburidir.

MVP implementasiyasında storage adapter local filesystem-dir və key yalnız server tərəfindən generasiya olunur.
Upload MIME allow-list, magic-byte, JSON/text integrity və EICAR marker yoxlamasından keçir; SHA-256 checksum
saxlanılır. Application quota-sı paralel upload-larda row lock ilə qorunur. Download application-bound HMAC token
ilə vaxt-limitlidir. Record reference registry asset-in istifadədəykən silinməsini bloklayır. S3-compatible adapter
production scale mərhələsində eyni service contract arxasında qoşulur.

## Data təhlükəsizliyi

- RLS və service scope cross-tenant sızmanı bloklayır.
- Field-level sensitive flag export/log/audit redaction-a təsir edir.
- Record policy backend query-yə əlavə olunur.
- Bulk mutation limitli, auditli və background job ola bilər.
- Soft delete default-dur; permanent delete ayrıca retention/purge axınıdır.
