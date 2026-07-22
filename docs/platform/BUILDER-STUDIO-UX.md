# Builder Studio və müstəqil runtime UX spesifikasiyası

## Məqsəd və status

Bu sənəd dashboard MVP üçün normativ məhsul, frontend və backend kontraktıdır. Məqsəd iki ayrı məhsul səthini
qarışdırmamaqdır:

1. **Builder Studio** — saytın strukturunu, dizaynını, schema-sını və səhifələrini quran idarəetmə mühiti;
2. **Application Runtime** — son istifadəçinin açdığı müstəqil sayt;
3. **Preview Runtime** — draft-ın canlı sayta bənzər, amma təhlükəsiz baxış rejimi.

Studio daxilində runtime istifadəçilərini və runtime məlumatlarını idarə edən səhifələr göstərilməməlidir. Runtime
isə platformanın Root/Admin/Studio sidebar və header komponentlərini daşımamalıdır.

### Hazırkı sistemin real vəziyyəti

Hazırda `Publish` backend-də immutable `PublishedVersion` yaradır və application-ı aktivləşdirir, amma frontend-də
müstəqil application runtime route/layout və primary domain-ə gedən `Saytı aç` axını tam qurulmayıb. Buna görə
publish-in uğurlu olması hələ istifadəçinin ayrıca sayt UI-si görə bilməsi demək deyil.

Backend-də permission-filtered published bootstrap/page endpoint-ləri və schema-only preview foundation mövcuddur.
Növbəti iş həmin contract-ların üzərində eyni renderer-dən istifadə edən Preview Runtime və Published Runtime
frontend-lərini qurmaq, sonra subdomain/domain resolution-u birləşdirməkdir.

## Əsas məhsul ayrılığı

| Səth | Kim istifadə edir | Mənbə | Görünüş |
|---|---|---|---|
| Builder Studio | workspace owner/admin/builder | mutable draft | SmartWeb Studio shell |
| Preview Runtime | builder | revision-bound draft snapshot | tətbiqin öz theme və navigation-u + preview banner |
| Published Runtime | application üzvü/end-user | immutable published version | tam müstəqil tətbiq shell-i |

```text
SmartWeb platforması
├── Root/Admin paneli
├── Owner Studio
│   └── Application Builder
└── Yaradılmış tətbiqlər
    ├── Preview Runtime
    └── Published Runtime
```

Bir səthin authorization-u digərinə avtomatik keçmir. Application end-user Studio-ya daxil olmur; workspace
builder membership isə application runtime membership-i əvəz etmir.

## Builder Studio informasiya arxitekturası

Studio application sidebar-ında yalnız quruculuq işləri qalır:

```text
İcmal
Dizayn
Məlumat modeli
Səhifələr
Fayllar / Asset-lər
Preview və yayımlama
Layihə tənzimləmələri
```

Studio application sidebar-ından çıxarılacaq bölmələr:

```text
Məlumatlar
İstifadəçilər
Rol və icazələr
Bildirişlər
Audit jurnalı
```

Bu bölmələr yaradılmış tətbiqin öz daxili system səhifələridir. “Məlumatlar” adlı universal Studio səhifəsi də
olmur; record-lar published tətbiqdə həmin modelə bağlı Table/Form/Detail səhifələrindən idarə edilir.

### Studio header

Application Studio header-i aşağıdakı ardıcıllığı saxlayır:

```text
[Application adı + draft revision]      [Preview] [Yayımla]
```

- `Preview` draft runtime-ı yeni tabda açır.
- `Yayımla` son draft revision-u yoxlayıb immutable version yaradır.
- Application artıq yayımlanıbsa `Saytı aç` secondary action-u da görünə bilər.
- Platform panel keçidi application Studio-nun daxili navigation elementi deyil; platform shell səviyyəsindədir.

## Dizayn bölməsi

Studio-da ayrıca `Dizayn` səhifəsi olur. Bu səhifə application runtime shell üçün template/theme seçir.

### MVP katalogu

İlk mərhələdə bir işlək dashboard dizaynı verilir:

```text
Smart Dashboard 01
- Sidebar layout
- Desktop/tablet/mobile navigation
- Header
- Table/Form/Detail görünüşü
- System page görünüşü
- Light theme token-ləri
```

UI bir template olsa belə katalog strukturu ilə qurulur; sonradan yeni dizayn əlavə etmək route və state
dəyişməsi tələb etmir. Hər template kartında preview şəkli, layout növü, versiya və `Tətbiq et` action-u olur.

### Dizayn invariant-ləri

- Template application-a `templateKey + templateVersion` kimi bağlanır.
- Theme `themeKey + themeVersion + resolved token snapshot` kimi saxlanır.
- Dizayn dəyişmək model, record, page və permission identity-lərini dəyişmir.
- Tətbiq etməzdən əvvəl desktop/tablet/mobile preview göstərilir.
- Dəyişiklik draft revision yaradır və publish olunmadan live sayta keçmir.
- Gələcək template versiyası mövcud tətbiqi səssiz yeniləmir; upgrade ayrıca preview/confirmation tələb edir.

## Məlumat modeli UX-i

### Ümumi prinsip

Global `Sütun` və `Əlaqə` düymələri ləğv edilir. İstifadəçi əvvəl cədvəli seçməli deyil; bütün action-lar cədvəl
context-indən başlayır.

```text
Cədvəl kartı
├── Ad, key, status, ownership
├── System field-lər
├── İstifadəçi field-ləri
├── Relation göstəriciləri
└── Actions
    ├── + Sütun əlavə et
    ├── Əlaqələndir
    ├── Redaktə et
    └── Sil
```

`Sütun əlavə et` action-u açılan drawer/modal-a `modelId`-ni gizli context kimi ötürür. İstifadəçi modalda
yenidən cədvəl seçmir. Uğurlu creation-dan sonra field həmin kartda dərhal görünür və kartın field sayı yenilənir.

### Cədvəl yaratma axını

Minimum creation formu:

```text
Ad
Avtomatik key/slug
Çoxluq adı
Ownership: SHARED | OWNER | ASSIGNED
İkon (optional)
```

Cədvəl yarandıqdan sonra system field-lər backend tərəfindən atomik əlavə edilir. İstifadəçi system field-ləri
yaratmır və silmir.

### Primary key və system field qərarı

Hər DataModel-in primary key-i platforma tərəfindən idarə olunan immutable UUID `id`-dir:

```text
id          UUID      PK, immutable, system
created_at  DATETIME  system
updated_at  DATETIME  system
created_by  UUID      system
updated_by  UUID      system
owner_id    UUID      system/scope
assigned_to UUID      system/scope
version     INTEGER   optimistic concurrency
```

- İstifadəçi primary key seçmir; bu, səhv schema və relation riskini aradan qaldırır.
- İstifadəçi field-i `unique` və ya “business identifier” ola bilər, amma fiziki PK olmur.
- Diagramda `id` açıq `PK` badge-i ilə göstərilir.
- Relation-generated açar child/dependent tərəfdə `FK` badge-i ilə göstərilir.
- Record storage JSONB olsa da PK/FK təqdimatı virtual relation field kimi stabil metadata identity daşıyır;
  client həmin relation field-i raw JSON kimi yaza bilməz.

### Contextual relation yaratma

İstifadəçi məsələn `Mtk` kartındakı `Əlaqələndir` action-na basır. `Mtk` artıq context cədvəlidir; modalda iki
cədvəl select-i göstərilmir. İstifadəçi yalnız əlaqələndirəcəyi digər cədvəli seçir.

```text
Context: Mtk
Digər cədvəl: Complex
Əlaqə tipi: Bir-çox

Canlı cümlə:
“Bir Mtk-nın çoxlu Complex-i ola bilər; hər Complex bir Mtk-ya aiddir.”
```

Backend/frontend avtomatik yaradır:

```text
Mtk.id          PK
Complex.mtk_id  virtual FK → Mtk.id
Mtk.complexes   collection relation key
```

Əsas formda texniki `sourceModelId`, `targetModelId`, `sourceKey`, `targetKey` seçilmir. Frontend context və
relation tipindən düzgün payload qurur. Avtomatik açar yalnız `Advanced` hissəsində, collision yoxlaması ilə
dəyişdirilə bilər.

### Relation cardinality

- `ONE_TO_ONE`: context owner/parent, seçilən model dependent; dependent tərəfdə unique virtual FK.
- `ONE_TO_MANY`: context parent, seçilən model child; child tərəfdə normal virtual FK.
- `MANY_TO_MANY`: tərəflər simmetrik; backend daxili junction edge idarə edir, istifadəçi join table qurmur.

Direction texniki oxla yanaşı təbii cümlə ilə göstərilir. İstifadəçi source/target select etmir; əks istiqamət
istəyirsə relation creation-a parent olmaq istədiyi cədvəl kartından başlayır.

### Relation invariant-i

Eyni iki fərqli cədvəl arasında yalnız bir aktiv relation ola bilər; istiqaməti çevirmək bu qaydanı keçmir:

```text
Mtk ↔ Complex  = maksimum 1 aktiv relation
Mtk ↔ Bina     = ayrıca 1 aktiv relation
Mtk ↔ Sakin    = ayrıca 1 aktiv relation
```

Bir cədvəlin əlaqə dərəcəsinə ümumi limit yoxdur. Yəni `Mtk` istənilən qədər **fərqli** cədvəllə əlaqələnə bilər.
Self-relation MVP-də qadağandır. Silinmiş relation-dan sonra həmin cüt üçün yeni relation yaradıla bilər.

### Diagram davranışı

- Xətt cədvəl kartının ümumi kənarına deyil, `PK` və virtual `FK` field sətirlərinə bağlanır.
- Ox relation istiqamətini göstərir.
- Xətt etiketi `Complex.mtk_id → Mtk.id` kimi real açarı göstərir.
- `1`, `N` cardinality xəttin uclarında görünür.
- Relation seçiləndə hər iki cədvəl və bağlı field-lər highlight olunur.
- Relation detail-də tip, required və `onDelete` görünür.
- Relation seçimi daxilində `Əlaqəni sil` action-u olur.
- Böyük schema üçün pan/zoom, `Cədvələ fokuslan` və xətt overlap routing sonrakı vizual iterasiyada əlavə edilir.

### Silmə UX-i

#### Relation silmək

Relation detail və cədvəl kartındakı relation siyahısından silinə bilər. Silməzdən əvvəl backend impact preview:

```text
record edge sayı
istifadə edən draft səhifə/component sayı
published snapshot warning-ləri
required/onDelete nəticəsi
```

Preview token + current version ilə explicit confirmation göndərilir. Silmə relation-u və runtime edge-ləri
contract-a uyğun təmizləyir; dəyişiklik publish olunana qədər live navigation/config əvvəlki snapshot-la işləyir.

#### Cədvəl silmək

Kartın overflow menyusunda `Cədvəli sil` action-u olur. Record, field, relation, component binding və published
reference təsiri göstərilmədən silmə göndərilmir. Blocker varsa istifadəçiyə hansı səhifə/relation-u əvvəl
təmizləməli olduğu clickable dependency kimi göstərilir. Default soft delete-dir.

## Səhifələr və runtime navigation

### Page creation

İstifadəçi əvvəl paneli açır və həmin panel daxilində `Səhifə əlavə et` action-na basır. Panel context payload-a
avtomatik yazılır; modalda paneli yenidən seçmək tələb olunmur.

Page creation minimum addımları:

```text
1. Səhifə adı və avtomatik slug
2. Page template: Blank | Dashboard | Data Table | Form | Detail
3. Data source (template tələb edirsə)
4. Navigation icon və görünmə qaydası
5. RBAC aktivdirsə access policy
```

### Navigation materialization

- Aktiv page panel navigation order-ına avtomatik daxil olur.
- Studio page siyahısındakı drag/drop sırası preview və növbəti publish runtime sidebar sırasıdır.
- Page `HIDDEN` olarsa route qalır, sidebar link-i göstərilmir.
- Default/home page panel açıldıqda resolve olunan ilk route-dur.
- Page silinməsi model/record-u silmir.
- Eyni DataModel müxtəlif səhifələrdə Table, Form, Detail və Dashboard komponentləri ilə istifadə edilə bilər.

### RBAC davranışı

SIMPLE mode-da aktiv application member page-in əlavə policy-si yoxdursa onu görür. RBAC mode-da runtime
bootstrap yalnız istifadəçinin panel/page policy-sinə uyğun navigation link-lərini qaytarır. Frontend gizlətmə
təhlükəsizlik qərarı deyil; page endpoint icazəsiz request-ə resource mövcudluğunu sızdırmayan `404` qaytarır.

### Record idarəsi

Universal Studio `Məlumatlar` səhifəsi ləğv edilir. Record CRUD aşağıdakı runtime səhifələrində baş verir:

```text
Data Table page → list/filter/search/row actions
Form page       → create/update
Detail page     → record və related records
Dashboard page  → aggregate/stat/chart
```

Schema qurmaq Studio işidir; real business data ilə işləmək yaradılmış saytın işidir.

## Müstəqil application runtime

Published sayta keçəndə SmartWeb Owner Studio sidebar/header-i render olunmur. Runtime öz template-i ilə ayrıca
route tree və layout istifadə edir:

```text
Application Runtime Shell
├── App logo/name
├── Panel navigation
│   ├── İstifadəçinin yaradılmış səhifələri
│   └── İcazəli system səhifələri
├── Runtime header
└── Active page
```

MVP live ünvanı `{applicationSlug}.smartweb.app`, lokal development-də isə host resolver-i əvəz edən ayrıca
runtime route ola bilər. Custom domain sonrakı mərhələdə eyni runtime shell-ə resolve olunur.

Preview və Published Runtime eyni renderer/component registry istifadə etməlidir. Ayrı preview maketi qurmaq
qadağandır; əks halda preview ilə live görünüş fərqlənər.

## Application auth və Site Root

### Identity

Application öz branded login/register/forgot-password görünüşünə malik ola bilər, amma credential və session
mərkəzi IAM service tərəfindən idarə edilir. Membership və authorization application scope-dadır.

### Site Root qərarı

Application yaradan istifadəçi atomik olaraq ilk `Application Owner` olur. Runtime UI-də bu status **Site Root**
kimi göstərilir:

```text
Site Root = ApplicationMembership.role OWNER
          + immutable owner application role
          + virtual application:*
```

- Site Root platform Root deyil və başqa application-a səlahiyyət daşımır.
- Son aktiv Site Root silinə, suspend edilə və aşağı rola endirilə bilməz.
- Owner transfer/co-owner əməliyyatı ayrıca təhlükəsiz flow tələb edir.
- Custom role Site Root adını, `isOwner` statusunu və `application:*` səlahiyyətini təqlid edə bilməz.

### Runtime system səhifələri

```text
Profil
Bildirişlər
İstifadəçilər
Rol və icazələr (yalnız RBAC)
Audit jurnalı
Tənzimləmələr
```

Görünmə matrisi:

| Səhifə | Adi member | RBAC səlahiyyətli rol | Site Root |
|---|---:|---:|---:|
| Profil | öz profili | öz profili | öz profili |
| Bildirişlər | öz bildirişləri | öz bildirişləri | öz bildirişləri + idarəetmə |
| İstifadəçilər | yox | uyğun permission ilə | bəli |
| Rol və icazələr | yox | uyğun permission ilə, owner roluna toxunmadan | bəli |
| Audit | yalnız öz security hadisəsi | `Audit.View/ViewOwn` | tam application audit |
| Tənzimləmələr | yox | yox | bəli |

İstifadəçinin xüsusi tələbinə əsasən application-level `Tənzimləmələr` navigation link-i yalnız Site Root üçün
görünür və backend də yalnız owner membership qəbul edir. Platform Root support access istifadə edirsə ayrıca
aydın “support mode” audit-i olmalıdır; adi Site Root kimi səssiz görünməməlidir.

## Preview və publish UX-i

### Preview açmaq

1. Builder `Preview` düyməsinə basır.
2. Frontend son draft revision üçün qısaömürlü preview token yaradır.
3. Preview yeni tabda, Studio chrome olmadan açılır.
4. Runtime draft navigation, theme, page və component snapshot-ını render edir.
5. Preview response `no-store` və `noindex` olur.

MVP preview `SCHEMA_ONLY` rejimindədir: layout, table sütunları, form və relation UI görünür, amma production
record mutation disabled olur. Sample/sandbox data ayrıca mərhələdə əlavə edilə bilər.

### Fixed preview banner

Preview runtime üstündə sabit, yığcam banner olur:

```text
[Draft preview · Revision 42] [Studio-ya qayıt] [Yayımla]
```

Banner application theme-inin bir hissəsi deyil və published runtime-da heç vaxt görünmür.

### Preview daxilindən publish

- `Yayımla` action-u preview token-in application/revision context-i ilə publish validation başladır.
- Publish uğurlu olduqda application publish event-i WebSocket vasitəsilə həmin tab-a çatır.
- Runtime eyni tab və eyni page route-da published bootstrap-a keçir.
- Fixed preview banner smooth şəkildə itir; istifadəçi Studio-ya və ya başqa səhifəyə atılmır.
- URL mümkün olduqda `history.replaceState` ilə canonical live URL-ə çevrilir.
- Publish uğursuz olarsa banner qalır, validation/conflict səbəbi göstərilir və live mode-a keçilmir.

Preview token draft revision-a bağlıdır. Draft dəyişibsə köhnə preview avtomatik publish edilmir; istifadəçiyə
`Preview köhnəlib` göstərilir və yeni token/revision tələb olunur.

### Published saytı açmaq

Publish-dən sonra Studio header-də `Saytı aç` action-u application-ın primary active domain mapping-inə gedir.
Runtime bootstrap yalnız active application və immutable published version resolve edir. Draft dəyişiklikləri
növbəti publish-ə qədər live sayta sızmır.

## Frontend arxitektura qərarı

Frontend üç ayrı route/layout ağacı saxlayır:

```text
/admin/*   → Platform AdminLayout
/studio/*  → Owner StudioLayout
runtime host/path → ApplicationRuntimeLayout
```

`ApplicationRuntimeLayout` Admin/Studio layout-u import etmir. Preview banner runtime layout-un optional
wrapper-idir. Preview və live aşağıdakı reusable qatları paylaşır:

```text
runtime bootstrap client
theme resolver
navigation resolver
page renderer
component registry
system page registry
application access guard
```

Redux/state də ayrılır:

```text
builder state → draft editing, catalog, schema, page canvas, publish
runtime state → manifest, current panel/page, membership, permissions, records
preview state → token, revision, mode, publish status
```

Runtime heç vaxt builder Redux state-dən page render etmir.

## Backend kontrakt qərarları

### Hazır olan foundation

- DataModel/DataField və system field bootstrap;
- eyni cədvəl cütü üçün bir aktiv relation invariant-i;
- model/field/relation deletion impact endpoint-ləri;
- application template/theme catalog;
- panel/page/component metadata və publish snapshot;
- revision-bound preview token və schema-only preview runtime;
- immutable publish version;
- application membership, SIMPLE/RBAC və multi-role assignment;
- permission-filtered published runtime bootstrap/page;
- application profile, notification, audit və settings endpoint-ləri;
- creator üçün atomik OWNER membership və last-owner invariant-i.

### Dəqiqləşdiriləcək və tamamlanacaq kontraktlar

1. Relation response PK/FK presentation üçün canonical computed metadata qaytarmalıdır:

```json
{
  "parent": { "modelId": "...", "primaryKey": "id", "collectionKey": "complexes" },
  "child": { "modelId": "...", "foreignKey": "mtk_id" },
  "cardinality": "ONE_TO_MANY"
}
```

2. Relation creation backend source/target qəbul etməyə davam edir, amma frontend contextual table-dan source-u
   avtomatik doldurur. Backend client inference-ına güvənmədən cardinality və key collision-u yoxlayır.
3. Template seçimini draft mutation kimi versiyalayan apply/preview contract yekunlaşdırılmalıdır.
4. Preview runtime Studio-dan açılan canonical full application shell-i qaytarmalıdır; schema-only mutation
   məhdudiyyəti manifestdə açıq göstərilməlidir.
5. Preview-dən publish üçün token/application/revision binding və live WebSocket transition contract-ı əlavə
   edilməlidir.
6. SmartWeb subdomain və same-origin runtime gateway tamamlanmalıdır.
7. Runtime system-page navigation bootstrap-da membership/permission-a görə server tərəfindən filtr edilməlidir.
8. Published runtime record page-ləri üçün component action-ları mövcud record authorization endpoint-lərinə
   bağlanmalıdır.

## Xəta və təhlükəsizlik davranışı

| Hal | Gözlənilən davranış |
|---|---|
| Eyni cədvəl cütü yenidən əlaqələndirilir | `409 RELATION_PAIR_TAKEN` |
| Cədvəl özü ilə əlaqələndirilir | `400 RELATION_SELF_REFERENCE_NOT_ALLOWED` |
| Relation/model impact köhnəlib | `409`, yeni impact preview tələb olunur |
| Draft preview token köhnəlib | `409 PREVIEW_REVISION_CONFLICT` |
| Publish zamanı draft dəyişib | `409 DRAFT_REVISION_CONFLICT`, latest revision reload |
| Runtime page permission yoxdur | existence sızdırmayan `404` |
| Site Root olmayan settings açır | `403/404`, navigation-da link yoxdur |
| Published application/domain yoxdur | təhlükəsiz `404`, başqa tenant-a fallback yoxdur |

## İcra mərhələləri

### UX0 — Sənəd və contract freeze

- [x] Studio və Runtime sərhədini müəyyən etmək
- [x] contextual model/field/relation UX-ni müəyyən etmək
- [x] PK/FK və relation invariant-lərini müəyyən etmək
- [x] Preview → publish → live keçidini müəyyən etmək
- [x] Site Root və runtime system page görünməsini müəyyən etmək
- [ ] endpoint/response gap-ləri API sənədlərinə çevirmək
- [ ] acceptance test fixture-lərini dondurmaq

### UX1 — Studio informasiya arxitekturası və Dizayn

- [ ] Studio sidebar-dan runtime bölmələrini çıxarmaq
- [ ] `Dizayn` route və template catalog UI yaratmaq
- [ ] `Smart Dashboard 01` template-ni tam responsive runtime shell kimi hazırlamaq
- [ ] Studio header-ə `Preview`, `Yayımla`, published olduqda `Saytı aç` action-ları əlavə etmək
- [ ] Builder və runtime route/layout import sərhədini testlə qorumaq

### UX2 — Contextual Data Model Designer

- [ ] Cədvəl kartı action-ları: field, relation, edit, delete
- [ ] Global field/relation action-larını ləğv etmək
- [ ] Context-bound field drawer və optimistic refresh
- [ ] PK/FK/system badge-ləri və virtual relation field-ləri
- [ ] Context-bound relation wizard, natural-language summary və advanced options
- [ ] Relation/model deletion impact modal-ları
- [ ] Diagram field-anchor, cardinality, selection və relation delete UX-i

### UX3 — Page və navigation builder

- [ ] Panel-context page creation
- [ ] Page template + optional model binding wizard
- [ ] Navigation drag/drop order və default route
- [ ] RBAC policy editor yalnız RBAC mode-da
- [ ] Table/Form/Detail komponentlərinin tam runtime binding-i
- [ ] Universal Studio `Məlumatlar` route-unun çıxarılması

### UX4 — Independent Preview Runtime

- [ ] Preview token create/open flow
- [ ] Studio chrome-dan müstəqil runtime layout
- [ ] Fixed preview banner
- [ ] Draft navigation/theme/page renderer
- [ ] Schema-only record action blocking və aydın preview state
- [ ] Stale token/revision recovery

### UX5 — Published Runtime və system pages

- [ ] Published bootstrap/page route tree
- [ ] Authenticated application shell və branded auth entry
- [ ] Runtime record CRUD səhifələri
- [ ] Profile/Notifications/Users/Roles/Audit/Settings system navigation
- [ ] SIMPLE/RBAC server-filtered navigation
- [ ] Site Root-only application Settings
- [ ] creator/last-owner security testləri

### UX6 — Preview içindən publish və live keçid

- [ ] Preview banner publish validation/action
- [ ] WebSocket publish progress/result event-i
- [ ] Eyni tabda preview manifestdən published manifestə keçid
- [ ] Banner-in uğurlu publish-dən sonra itməsi
- [ ] Canonical live URL `replaceState`
- [ ] publish conflict/validation recovery

### UX7 — Domain və production hardening

- [ ] wildcard SmartWeb subdomain DNS/TLS
- [ ] same-origin runtime gateway
- [ ] primary domain və `Saytı aç` resolution
- [ ] preview noindex/no-store/CSP
- [ ] tenant isolation, RBAC, relation, delete-impact və publish concurrency E2E
- [ ] desktop/tablet/mobile UX acceptance

## MVP qəbul meyarları

Mərhələ aşağıdakılar birlikdə işləmədən tamamlanmış sayılmır:

1. İstifadəçi cədvəl kartından birbaşa field əlavə edir və cədvəli təkrar seçmir.
2. İstifadəçi cədvəl kartından yalnız digər cədvəli seçərək relation yaradır.
3. Bir cədvəl fərqli cədvəllərin hər biri ilə relation qura bilir, eyni cütlükdə ikinci relation bloklanır.
4. Diagram `PK`, `FK`, cardinality və doğru istiqaməti göstərir.
5. Model və relation impact preview ilə silinə bilir.
6. Panelə əlavə olunan page preview/live runtime sidebar-da doğru sıra ilə görünür.
7. RBAC istifadəçisi yalnız icazəli page və action-ları alır.
8. Studio-da Data/Users/Roles/Notifications/Audit runtime səhifələri görünmür.
9. Preview ayrıca runtime kimi açılır və Studio shell-i göstərmir.
10. Preview banner-dən publish uğurlu olduqda eyni tab live mode-a keçir və banner itir.
11. Published sayt SmartWeb Studio/Admin shell-indən tam müstəqildir.
12. Application creator Site Root olur; Settings yalnız Site Root-a görünür və backend tərəfindən qorunur.
