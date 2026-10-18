# Application Capabilities — Funksiya Mərkəzi

## 1. Məqsəd və sərhəd

Funksiya Mərkəzi SmartWeb-də yaradılmış tətbiqə əlavə imkanların qoşulması üçün application-native idarəetmə qatıdır. Video görüş, real vaxt söhbəti, randevu, ödəniş və xarici API kimi imkanlar ayrıca layihə və ya ayrıca `Application` deyil. Onlar mövcud canonical tətbiqin daxilində quraşdırılan capability installation-lardır.

SmartWeb vertical-agnostic-dir. Core generic capability-lər təqdim edir;
hospital, klinika və başqa sabit domain modeli capability core-a tikilə bilməz.
Gələcək vertical paket core-un sənədləşdirilmiş extension port-larından asılı ola
bilər, core isə vertical paketdən asılı ola bilməz. Bax:
[ADR-0001](../adr/0001-vertical-agnostic-core.md).

Əsas iyerarxiya dəyişmir:

```text
Workspace
└── Application
    ├── Dashboard panelləri
    ├── Landing səthi
    ├── Məlumat modeli və qeydlər
    ├── Rollar və icazələr
    ├── Capability installation-lar
    │   ├── Panel binding-ləri
    │   └── Rol/auditoriya binding-ləri
    └── Yayım versiyaları
```

Bu yanaşmanın nəticələri:

- Dashboard və landing eyni tətbiqin səthləridir.
- Capability eyni tətbiqin panel, rol və tenant sərhədlərindən istifadə edir.
- Capability üçün ayrıca workspace, application, auth və ya domen yaradılmır.
- Capability məlumatı başqa tətbiqin panelinə və ya roluna bağlana bilməz.
- `smart-back-landing-worktree` ayrıca backend layihəsi deyil və məhsul arxitekturasının hissəsi sayılmır. Landing mövcud `smart-back` daxilində application-native şəkildə işləyir.

## 2. Hazırkı vəziyyət

### 2.1. Hazırda işlək olan hissələr

Aşağıdakılar backend-də real işləyir və Swagger kontraktında mövcuddur:

- Dürüst capability kataloqu və filtrasiya;
- bir capability-nin kataloq detalı;
- application-scoped installation siyahısı və detalı;
- quraşdırmadan əvvəl eligibility yoxlaması;
- provider-backed capability üçün draft installation axını;
- draft və suspended installation konfiqurasiyasının yenilənməsi;
- panel və rol binding-lərinin atomik əvəzlənməsi;
- activation eligibility yoxlaması;
- aktivləşdirmə, dayandırma və uninstall state transition-ları;
- uninstall impact preview, impact token və açıq təsdiq;
- tenant izoliyasiyası;
- optimistik versiya nəzarəti və PostgreSQL row lock;
- audit log və transactional outbox event-ləri;
- runtime manifest və provider bootstrap kontraktı;
- yalnız aktiv capability-lərin təhlükəsiz publish snapshot proyeksiyası;
- runtime-da application membership, panel və rol filtrasiyası;
- raw secret, token və parolların capability config-ə yazılmasının bloklanması.

### 2.2. Hazırda işlək və planlaşdırılan provider-lər

Kataloqda üç real əlavə provider mövcuddur:

- `analytics.reports-export` `BETA`, `providerRegistered: true` və `installable: true` qaytarır;
- installation `DRAFT → ACTIVE → SUSPENDED → UNINSTALLED` lifecycle-ını keçir;
- publish olunmuş panel və rol binding-ləri hər runtime sorğusunda actor-a qarşı yenidən yoxlanır;
- record engine-in model, rol, ownership və record-scope qaydaları saxlanılaraq CSV/JSON ixrac edilir;
- ixrac limiti provider config-də `1–100` aralığında idarə olunur;
- runtime endpoint təhlükəsiz məzmun, MIME tipi, fayl adı və sətir sayını qaytarır.
- `search.application-search` `BETA`, `providerRegistered: true` və `installable: true` qaytarır;
- yalnız installation config-də icazə verilmiş və `searchable` sahəsi olan modellərdə axtarır;
- model `View`, ownership və record-scope qaydaları hər model üçün Record Engine tərəfindən yenidən tətbiq olunur;
- bir modelə giriş yoxdursa onun mövcudluğu və qeydləri runtime istifadəçisinə sızdırılmır.
- `scheduling.appointments` `BETA`, `providerRegistered: true` və `installable: true` qaytarır;
- provider və customer rolları ayrıdır, moderator scope-u istəyə bağlıdır;
- availability, generated slot, rezervasiya, təsdiq, vaxt dəyişmə, check-in, ləğv, tamamlanma və no-show lifecycle-ı işləkdir;
- provider və customer üçün PostgreSQL advisory transaction lock paralel rezervasiyada yalnız bir qalibi təmin edir;
- hər istifadəçi yalnız öz iştirak etdiyi randevuları, moderator və owner isə application üzrə bütün randevuları görür.

Məhdudiyyətlər:

- hazırkı 10 `CORE` maddə ayrıca quraşdırılmır, çünki onlar tətbiqin daxili nüvəsidir;
- qalan 9 `PLANNED` maddə görünür, amma real provider tamamlanana qədər quraşdırılmır;
- video görüş, chat, ödəniş və digər planlaşdırılmış funksiyaların biznes runtime-ı hələ mövcud deyil;
- managed credential vault/reference storage hələ qurulmayıb;
- arbitrary business-record relationship authorization hələ capability runtime-a
  generic extension kimi inteqrasiya edilməyib.

Bu məhdudiyyət qəsdən tətbiq olunub. Swagger-də endpoint-in görünməsi funksiyanın hazır olduğu mənasına gəlmir. Kataloq `availability`, `providerRegistered` və `installable` sahələri ilə həqiqi vəziyyəti açıq göstərir.

## 3. Dürüst kataloq modeli

Kataloq definition-ları server kodunda idarə olunur. İstifadəçi və application owner kataloq maddəsi yarada və ya onun statusunu dəyişə bilmir.

Mümkün availability dəyərləri:

| Status      | Mənası                                                       |                Quraşdırıla bilər |
| ----------- | ------------------------------------------------------------ | -------------------------------: |
| `CORE`      | Hər canonical tətbiqin daxilində artıq mövcud nüvə imkanıdır |                             Xeyr |
| `AVAILABLE` | Stabil provider üçün nəzərdə tutulmuş statusdur              | Yalnız provider qeydiyyatlıdırsa |
| `BETA`      | Məhdud və ya sınaq provider-i üçün nəzərdə tutulub           | Yalnız provider qeydiyyatlıdırsa |
| `PLANNED`   | Yol xəritəsindədir, real provider hələ yoxdur                |                             Xeyr |
| `RETIRED`   | Yeni installation üçün bağlanıb                              |                             Xeyr |

`installable` statik reklam bayrağı deyil. Server onu belə hesablayır:

```text
installable =
  provider qeydiyyatlıdır
  VƏ availability AVAILABLE və ya BETA-dır
```

`CORE`, `PLANNED` və `RETIRED` üçün provider installation qəsdən rədd edilir.

Kataloq kontraktının əlavə qaydaları:

- `coreFeaturesAreAlwaysEnabled = true`
- `plannedFeaturesAreNotInstallable = true`
- `providerRequiredForInstallation = true`
- `rawSecretsAcceptedInConfig = false`
- hazırkı catalog contract version `1`-dir.

## 4. Hazırkı 22 kataloq maddəsi

### 4.1. CORE — 10 nüvə imkanı

Bu maddələr hazırda real platform imkanlarıdır, amma installation kimi quraşdırılmır.

| Açar                      | Kateqoriya      | Status | Hazırkı vəziyyət                                                  |
| ------------------------- | --------------- | ------ | ----------------------------------------------------------------- |
| `core.identity`           | `IDENTITY`      | `CORE` | Qeydiyyat, giriş, sessiya, OAuth, 2FA və QR giriş nüvəsi işləkdir |
| `core.application-rbac`   | `SECURITY`      | `CORE` | Tətbiq rolları, icazələr və panel auditoriyaları işləkdir         |
| `core.data-model`         | `DATA`          | `CORE` | Model, field, relation, diaqram və PostgreSQL SQL export işləkdir |
| `core.records`            | `DATA`          | `CORE` | Dinamik record CRUD, ownership və relation axını işləkdir         |
| `core.dashboard-builder`  | `CONTENT`       | `CORE` | Panel, səhifə və komponent qurucusu işləkdir                      |
| `core.landing-builder`    | `CONTENT`       | `CORE` | Eyni application daxilində landing qurucusu və runtime işləkdir   |
| `core.notifications`      | `COMMUNICATION` | `CORE` | Application bildirişləri və live çatdırılma nüvəsi işləkdir       |
| `core.files`              | `DOCUMENTS`     | `CORE` | Application-scoped fayl və media axını işləkdir                   |
| `core.audit`              | `SECURITY`      | `CORE` | Audit jurnalı işləkdir                                            |
| `core.domains-publishing` | `CONTENT`       | `CORE` | Preview, versioned publish və domen infrastrukturu işləkdir       |

### 4.2. BETA — 3 işlək əlavə provider

| Açar                       | Kateqoriya  | Status | Hazırkı vəziyyət |
| -------------------------- | ----------- | ------ | --------------- |
| `analytics.reports-export` | `ANALYTICS` | `BETA` | Panel/rol və record icazələrini qoruyan real CSV/JSON ixrac provider-i işləkdir |
| `search.application-search` | `SEARCH` | `BETA` | Konfiqurasiya olunmuş modellərdə permission-aware real axtarış provider-i işləkdir |
| `scheduling.appointments` | `SCHEDULING` | `BETA` | Rol/panel sərhədli availability, rezervasiya və lifecycle provider-i işləkdir |

Runtime endpoint:

```http
POST /api/{lang}/applications/{applicationId}/runtime/capabilities/analytics.reports-export/export
POST /api/{lang}/applications/{applicationId}/runtime/capabilities/search.application-search/search
GET  /api/{lang}/applications/{applicationId}/runtime/capabilities/scheduling.appointments/providers
GET  /api/{lang}/applications/{applicationId}/runtime/capabilities/scheduling.appointments/slots
POST /api/{lang}/applications/{applicationId}/runtime/capabilities/scheduling.appointments/availability
POST /api/{lang}/applications/{applicationId}/runtime/capabilities/scheduling.appointments/appointments
GET  /api/{lang}/applications/{applicationId}/runtime/capabilities/scheduling.appointments/appointments
PATCH /api/{lang}/applications/{applicationId}/runtime/capabilities/scheduling.appointments/appointments/{appointmentId}/status
PATCH /api/{lang}/applications/{applicationId}/runtime/capabilities/scheduling.appointments/appointments/{appointmentId}/reschedule
```

#### Appointment command və rezervasiya semantikası

`GET .../slots` yalnız həmin anda mövcud olan server-generated slot-ların
advisory görünüşüdür; slot oxuma əməliyyatı ayrıca hold yaratmır. Client sərbəst
`datetime` göndərmir. `POST .../appointments` authoritative request command-dır:

1. Provider və customer application membership-ləri, provider rol binding-i və
   timezone/availability sərhədi transaction daxilində yenidən yoxlanıb lock edilir.
2. Provider və customer üçün deterministik PostgreSQL advisory transaction lock
   götürülür və overlap yenidən yoxlanır.
3. Uğurlu command `PENDING` appointment yaradır. Bu status tentative TTL hold
   deyil; cancel, reschedule və ya lifecycle tamamlanana qədər real rezervasiyadır.
4. `PENDING`, `CONFIRMED` və `CHECKED_IN` appointment-lər provider/customer üçün
   üst-üstə düşən başqa rezervasiyanı bloklayır.

Generic appointment provider-i heç bir vertical profil və ya domain-specific
relationship tələb etmir. Authority application membership-i, panel/rol
binding-i, availability, provider/customer overlap lock-u və lifecycle policy-si
ilə müəyyən edilir. Domain-specific əlavə qayda yalnız gələcək ayrıca package və
generic extension contract-ı vasitəsilə qoşula bilər; appointment core həmin
package-ı import etmir.

#### Retired config və legacy-link keçid qoruyucuları

`requireCareRelationship` artıq public catalog-un `configKeys` siyahısında,
quraşdırma UI-sində və yeni update input contract-ında yoxdur. Registry yeni və
replacement config-də bu açarı `CAPABILITY_CONFIG_KEY_UNSUPPORTED` ilə rədd edir.
Əvvəldən saxlanmış current/published config isə audit və təhlükəsiz replacement
üçün oxuna bilir; bu, aktiv SmartCare funksiyası demək deyil.

Appointment runtime pinned published manifest-dəki config-i hər request-də
fail-closed yoxlayır:

- açar yoxdursa və ya exact boolean `false`-dursa generic scheduling davam edir;
- legacy `false` işlək compatibility halıdır, amma növbəti config dəyişikliyində
  açar replacement payload-dan çıxarılmalıdır;
- exact boolean `true` və ya başqa/malformed dəyər olduqda bütün appointment
  runtime yolu `409 APPOINTMENT_LEGACY_CONFIG_MIGRATION_REQUIRED` qaytarır;
- sistem həmin halda səssizcə role-only qaydaya keçmir, çünki bu əvvəlki
  authorization sərhədini genişləndirə bilər.

Aktiv installation üçün canonical remediation ardıcıllığı budur:

1. current installation və current published release-də legacy açarı read-only
   audit et;
2. versioned capability API ilə installation-u `SUSPENDED` et;
3. son server `version`-u ilə `PATCH .../capabilities/{capabilityId}` çağırıb tam
   safe config-i legacy açar olmadan əvəz et;
4. eligibility-ni yenidən hesabla və installation-u `ACTIVE` et;
5. yeni immutable application release-i publish et və current release manifest-
   ində açarın olmadığını təsdiqlə;
6. generic appointment smoke testini yenidən işlə.

`DRAFT` və artıq `SUSPENDED` installation birinci mutation addımını keçmir. Bu
keçid üçün frontend UI yoxdur; operator/Owner normal versioned API-dən istifadə
etməlidir. Direct SQL update audit, optimistic version və draft/publish
invariant-lərini pozduğu üçün qəbul edilmir.

Tarixi appointment-də `patientProfileId` və ya `practitionerProfileId` qalıbsa
bu ID-lər response-a çıxmır və yeni command onları biznes authority-si kimi
istifadə etmir. Lakin reschedule həmin sətirdə səssizcə linkləri atmaq əvəzinə
`409 APPOINTMENT_LEGACY_LINK_MIGRATION_REQUIRED` qaytarır. Belə sətir yalnız
tenant-scoped export/impact review və ayrıca təsdiqlənmiş migration-dan sonra
generic formaya keçirilə bilər. Yeni booking bu retired reference-ləri yazmır.

Slot-un local başlanğıcı və sonu capability timezone-da tam
`slotMinutes` sərhədinə uyğun olmalıdır. DST gap/fold-dan keçən, real müddəti doğru
olsa belə generated local slot-a uyğun gəlməyən ISO instant qəbul edilmir.

Lifecycle state machine:

```text
PENDING ── confirm ──▶ CONFIRMED ── check-in ──▶ CHECKED_IN ── complete ──▶ COMPLETED
   │                       │
   └──── cancel ─────────▶ CANCELLED
                           ├── cancel ─────────▶ CANCELLED
                           └── no-show ────────▶ NO_SHOW
```

- `CONFIRM`, `CHECK_IN`, `COMPLETE` və `NO_SHOW` provider/moderator command-ləridir.
- `CHECK_IN` default olaraq başlanğıcdan 30 dəqiqə əvvəl və bitişdən 30 dəqiqə
  sonraya qədər icazəlidir; `checkInEarlyMinutes` və `checkInLateMinutes` config-i
  ilə dəyişdirilə bilər.
- `COMPLETE` yalnız `CHECKED_IN` vəziyyətindən və başlanğıcdan sonra mümkündür.
- `NO_SHOW` yalnız `CONFIRMED` vəziyyətindən və başlanğıcdan sonra mümkündür.
- `CANCELLED`, `COMPLETED` və `NO_SHOW` terminaldır və dəyişdirilə bilməz.
- Reschedule yalnız `PENDING`/`CONFIRMED` üçün, appointment participant-ı və ya
  moderator tərəfindən, `expected version` (`version`) və server-valid gələcək
  slot ilə mümkündür. Uğurlu reschedule statusu `PENDING`-ə qaytarır və yenidən
  provider təsdiqi tələb edir.
- Request, reschedule və transition mutation-u, old/new audit snapshot-u və
  outbox event-i eyni database transaction-da commit olunur. Reschedule event-i
  köhnə/yeni provider, vaxt və statusu daşıyır.

### 4.3. PLANNED — 9 gələcək provider

Bu maddələr kataloqda dürüst şəkildə görünür, lakin hamısı `installable: false` və `providerRegistered: false` qaytarır.

| Açar                          | Kateqoriya      | Status    | Hazırkı vəziyyət                                          |
| ----------------------------- | --------------- | --------- | --------------------------------------------------------- |
| `communication.video-calls`   | `COMMUNICATION` | `PLANNED` | WebRTC, signaling və STUN/TURN provider yoxdur            |
| `communication.realtime-chat` | `COMMUNICATION` | `PLANNED` | Mesaj və real vaxt provider-i yoxdur                      |
| `communication.reminders`     | `COMMUNICATION` | `PLANNED` | E-poçt, SMS və push delivery provider-i yoxdur            |
| `automation.webhooks`         | `AUTOMATION`    | `PLANNED` | İmzalı webhook çatdırılma worker-i yoxdur                 |
| `automation.forms-approvals`  | `AUTOMATION`    | `PLANNED` | Workflow və approval mühərriki yoxdur                     |
| `commerce.payments-billing`   | `COMMERCE`      | `PLANNED` | Ödəniş və faktura provider-i yoxdur                       |
| `location.maps`               | `LOCATION`      | `PLANNED` | Xəritə/geokod provider-i yoxdur                           |
| `documents.pdf-esign`         | `DOCUMENTS`     | `PLANNED` | PDF və elektron imza provider-i yoxdur                    |
| `integration.external-api`    | `INTEGRATION`   | `PLANNED` | Təhlükəsiz xarici API icraçısı və credential vault yoxdur |

## 5. Installation state machine

Database status-ları:

```text
DRAFT
ACTIVE
SUSPENDED
UNINSTALLED
```

İcazəli keçidlər:

```text
install
  │
  ▼
DRAFT ─────── activate ──────▶ ACTIVE
  │                              │
  │                              │ suspend
  │                              ▼
  │                           SUSPENDED
  │                              │
  └──────── uninstall ◀──────────┤
                                 │ activate
                                 └──────────▶ ACTIVE

DRAFT / ACTIVE / SUSPENDED ── uninstall ──▶ UNINSTALLED
UNINSTALLED ── reinstall ──▶ DRAFT
```

Qaydalar:

- `POST /capabilities` həmişə `DRAFT` yaradır; gizli və avtomatik activation yoxdur.
- Installation yalnız provider-backed `AVAILABLE` və ya `BETA` definition üçün yaradıla bilər.
- Metadata və config yalnız `DRAFT` və ya `SUSPENDED` vəziyyətində dəyişə bilər.
- Binding-lər yalnız `DRAFT` və ya `SUSPENDED` vəziyyətində dəyişə bilər.
- `DRAFT` və `SUSPENDED` eligibility uğurlu olduqda `ACTIVE` ola bilər.
- Yalnız `ACTIVE` installation `SUSPENDED` edilə bilər.
- Suspend config və binding-ləri saxlayır, live runtime identity/status revocation sərhədi ilə çıxışı dərhal dayandırır; config və binding dəyişiklikləri yalnız növbəti publish-də runtime-a keçir.
- Uninstall binding-ləri silir, config-i purge edir və statusu `UNINSTALLED` edir.
- Eyni application daxilində eyni `capabilityKey` üçün yalnız bir database sətri ola bilər.
- Sonradan reinstall ediləndə həmin uninstalled sətir təhlükəsiz şəkildə yenidən `DRAFT` kimi istifadə olunur və version artırılır.

## 6. Panel və rol binding-ləri

### 6.1. Panel binding

`ApplicationCapabilityPanel` capability-ni bir və ya bir neçə dashboard panelinə bağlayır.

Eligibility qaydaları:

- panel eyni application-a məxsus olmalıdır;
- panel `ApplicationPanelSurfaceType.DASHBOARD` olmalıdır;
- panel aktiv olmalıdır;
- eyni panel ID-si request-də təkrarlana bilməz;
- definition `panelBinding: REQUIRED` deyirsə ən az bir panel tələb olunur;
- definition `panelBinding: NONE` deyirsə panel binding göndərilə bilməz;
- `OPTIONAL` olduqda sıfır və ya bir neçə panel mümkündür.

Panel və rol binding-ləri ayrı-ayrı, yarımçıq request-lərlə dəyişdirilmir. `PUT /bindings` mövcud iki binding dəstini bir transaction daxilində tam əvəz edir.

### 6.2. Rol və auditoriya binding

`ApplicationCapabilityRole` capability-ni application role-larına və onların capability daxilindəki funksiyasına bağlayır.

Mövcud scope-lar:

| Scope         | Məna                                                           |
| ------------- | -------------------------------------------------------------- |
| `ACCESS`      | Capability-ni runtime-da görə və istifadə edə bilən auditoriya |
| `INITIATOR`   | Proses və ya əlaqəni başladan rol                              |
| `PARTICIPANT` | Prosesdə iştirak edən qarşı tərəf                              |
| `MODERATOR`   | Nəzarət və idarəetmə səlahiyyəti olan rol                      |

Eligibility qaydaları:

- rol eyni application-a məxsus olmalıdır;
- rol aktiv olmalıdır;
- rol soft-delete edilməmiş olmalıdır;
- application owner sistem rolu audience binding kimi istifadə edilmir;
- eyni `roleId + scope` cütü təkrarlana bilməz;
- role binding yalnız application `RBAC` rejimində olduqda mümkündür;
- definition `requiresRbac: true` deyirsə application mütləq `RBAC` olmalıdır;
- definition `roleBinding: REQUIRED` deyirsə ən az bir `ACCESS` binding tələb olunur;
- definition `roleBinding: NONE` deyirsə rol binding göndərilə bilməz.

## 7. Database modeli və tenant təhlükəsizliyi

### 7.1. `ApplicationCapability`

Əsas installation sətridir.

Vacib sahələr:

- `applicationId`
- `capabilityKey`
- `manifestVersion`
- `displayName`
- `status`
- `config`
- `version`
- `installedBy`, `updatedBy`
- activation, suspension və uninstall tarixləri
- `statusReason`
- son eligibility nəticəsi və vaxtı.

Constraint-lər:

```text
UNIQUE(applicationId, capabilityKey)
UNIQUE(applicationId, id)
INDEX(applicationId, status)
INDEX(capabilityKey, status)
```

### 7.2. `ApplicationCapabilityPanel`

Panel binding cədvəlidir.

Tenant-safe foreign key-lər:

```text
(applicationId, capabilityId)
  → ApplicationCapability(applicationId, id)

(applicationId, panelId)
  → ApplicationPanel(applicationId, id)
```

Primary key:

```text
(capabilityId, panelId)
```

Bu composite foreign key-lər başqa application-dan panel ID-si bağlamağı database səviyyəsində də bloklayır.

### 7.3. `ApplicationCapabilityRole`

Rol/auditoriya binding cədvəlidir.

Tenant-safe foreign key-lər:

```text
(applicationId, capabilityId)
  → ApplicationCapability(applicationId, id)

(applicationId, roleId)
  → ApplicationRole(applicationId, id)
```

Primary key:

```text
(capabilityId, roleId, scope)
```

Beləliklə eyni capability və rol üçün müxtəlif scope-lar mümkündür, amma eyni scope təkrarlana bilməz.

### 7.4. Müdafiə qatları

Tenant sərhədi yalnız foreign key-ə etibar etmir:

1. Controller path-i `applicationId` tələb edir.
2. Policy actor-un application workspace-ə girişini yoxlayır.
3. Service sorğuları həm `id`, həm `applicationId` ilə məhdudlaşdırır.
4. Eligibility panel və role-ları eyni `applicationId` ilə sayır.
5. Composite foreign key cross-tenant write-ı database-də bloklayır.
6. Publish compiler binding-lərin eyni application-a məxsusluğunu yenidən yoxlayır.
7. Runtime manifest yalnız cari application daxilində query edir.

## 8. HTTP və Swagger kontraktı

Bütün endpoint-lər `Bearer` autentifikasiya tələb edir və `{lang}` üçün `az`, `en`, `ru` qəbul edir.

### 8.1. Kataloq

| Metod | Endpoint                                 | Funksiya                    |
| ----- | ---------------------------------------- | --------------------------- |
| `GET` | `/api/{lang}/capabilities/catalog`       | Dürüst kataloqu siyahılayır |
| `GET` | `/api/{lang}/capabilities/catalog/{key}` | Bir definition qaytarır     |

Siyahı filter-ləri:

- `category`
- `availability`
- `installable`
- `search`

### 8.2. Application installation idarəetməsi

| Metod    | Endpoint                                                                                 | Funksiya                                               |
| -------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `GET`    | `/api/{lang}/applications/{applicationId}/capabilities`                                  | Installation-ları siyahılayır                          |
| `POST`   | `/api/{lang}/applications/{applicationId}/capabilities/eligibility`                      | Quraşdırmadan əvvəl dry-run eligibility edir           |
| `POST`   | `/api/{lang}/applications/{applicationId}/capabilities`                                  | Provider-backed capability-ni `DRAFT` kimi quraşdırır  |
| `GET`    | `/api/{lang}/applications/{applicationId}/capabilities/{capabilityId}`                   | Installation detalını qaytarır                         |
| `PATCH`  | `/api/{lang}/applications/{applicationId}/capabilities/{capabilityId}`                   | Draft/suspended metadata və config-i əvəz edir         |
| `PUT`    | `/api/{lang}/applications/{applicationId}/capabilities/{capabilityId}/bindings`          | Panel və role binding-lərini atomik əvəz edir          |
| `GET`    | `/api/{lang}/applications/{applicationId}/capabilities/{capabilityId}/eligibility`       | Cari installation eligibility-sini yenidən hesablayır  |
| `POST`   | `/api/{lang}/applications/{applicationId}/capabilities/{capabilityId}/activate`          | Eligible installation-u aktivləşdirir                  |
| `POST`   | `/api/{lang}/applications/{applicationId}/capabilities/{capabilityId}/suspend`           | Aktiv installation-u dayandırır                        |
| `POST`   | `/api/{lang}/applications/{applicationId}/capabilities/{capabilityId}/uninstall-preview` | Uninstall təsirini və impact token-i qaytarır          |
| `DELETE` | `/api/{lang}/applications/{applicationId}/capabilities/{capabilityId}`                   | Impact token və `UNINSTALL` təsdiqi ilə uninstall edir |

List query-ləri:

- `status`
- `includeUninstalled`

Write icazəsi workspace `OWNER` və `ADMIN` üçündür. Read əməliyyatları application-a çıxışı olan aktiv workspace member üçün açıqdır. Root actor tenant policy-dən idarə olunan qaydada keçə bilir.

### 8.3. Runtime

| Metod | Endpoint                                                                                  | Funksiya                                                  |
| ----- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `GET` | `/api/{lang}/applications/{applicationId}/runtime/capabilities/manifest`                  | Cari istifadəçi və panel üçün aktiv capability manifest-i |
| `GET` | `/api/{lang}/applications/{applicationId}/runtime/capabilities/{capabilityKey}/bootstrap` | Provider-in qısaömürlü, user-scoped bootstrap datası      |

Optional runtime query:

```text
panelId=<dashboard-panel-uuid>
```

Runtime üçün application:

- `ACTIVE` olmalıdır;
- ən az bir publish versiyası olmalıdır;
- private application üçün actor aktiv application membership-ə malik olmalıdır; root istisnadır;
- public application-da autentifikasiya olunmuş, membership-i olmayan actor mövcud runtime policy-yə əsasən daxil ola bilər;
- capability active release manifest-də olmalıdır;
- eyni `applicationId + installationId + capabilityKey` identity-si database-də hazırda `ACTIVE` qalmalıdır;
- capability actor-un release-də publish olunmuş panel və rol binding-lərinə uyğun olmalıdır;
- platform capability policy-si request vaxtında `DISABLED` olmamalıdır.

## 9. Eligibility nəticəsi

Eligibility install etmir və state dəyişmir. Nəticə aşağıdakı beş bölməni ayrı qiymətləndirir:

```json
{
  "eligible": false,
  "capabilityKey": "communication.video-calls",
  "manifestVersion": 1,
  "checks": [
    {
      "code": "CAPABILITY_PROVIDER_UNAVAILABLE",
      "severity": "ERROR",
      "path": "capabilityKey",
      "message": "..."
    }
  ],
  "requirements": {
    "provider": false,
    "configuration": true,
    "panels": true,
    "roles": true,
    "dependencies": true
  }
}
```

Yoxlanılan sahələr:

- definition və provider mövcudluğu;
- manifest version uyğunluğu;
- config JSON qaydaları;
- gələcək dependency capability-ləri;
- panel binding-ləri;
- RBAC və role binding-ləri;
- tenant sərhədləri.

Activation eligibility-ni transaction və row lock daxilində yenidən hesablayır. Əvvəlki dry-run nəticəsinə kor-koranə etibar edilmir.

## 10. Publish və runtime davranışı

### 10.1. Publish snapshot

Publishing compiler yalnız database-də `ACTIVE` olan installation-ları oxuyur. `DRAFT`, `SUSPENDED` və `UNINSTALLED` snapshot-a daxil edilmir.

Publish zamanı capability üçün yalnız aşağıdakı təhlükəsiz descriptor saxlanılır:

```json
{
  "id": "installation-uuid",
  "key": "communication.video-calls",
  "version": 1,
  "displayName": "Onlayn konsultasiya",
  "config": {
    "slotMinutes": 30
  },
  "panelIds": ["provider-panel-uuid", "customer-panel-uuid"],
  "roleBindings": [
    {
      "roleId": "provider-role-uuid",
      "scope": "INITIATOR"
    }
  ]
}
```

Release manifest-ə yalnız registry validator-dan keçmiş, raw secret qəbul etməyən provider config-i daxil edilir. Bu config provider-ə server daxilində verilir, runtime response-a birbaşa əlavə edilmir. Legacy `requireCareRelationship` açarı canonical yeni config-in hissəsi deyil. Tarixi published release-də exact `false` kimi qalıbsa compatibility rejimində işləyə bilər və növbəti replacement/publish-də çıxarılmalıdır; `true` və malformed dəyər yuxarıdakı migration guard ilə runtime-ı bloklayır.

Snapshot-a daxil edilmir:

- raw və ya managed credential məzmunu;
- installer və updater ID-ləri;
- status reason;
- eligibility daxili nəticələri;
- audit metadata;
- panel binding config-i;
- role və panel daxili obyektləri.

Publish compiler əlavə olaraq hər capability binding-i üçün bunları bloklayır:

- foreign-application panel;
- inactive panel;
- landing panel;
- foreign-application role;
- inactive və ya deleted role;
- owner role binding.

### 10.2. Immutable runtime və dərhal revocation

Runtime capability config, panel ID-ləri və rol binding-lərini yalnız application-ın active `PublishedVersion.capabilityManifest` proyeksiyasından oxuyur. Installation cədvəli runtime konfiqurasiyasının mənbəyi deyil; oradan yalnız eyni application/key/id identity-sinin hələ `ACTIVE` qalması fail-closed revocation sərhədi kimi yoxlanılır. Platform capability policy-si də hər request-də authoritative database kill-switch kimi ayrıca oxunur.

Bu hibrid qayda vacibdir:

- draft config/binding/install dəyişiklikləri növbəti publish-ə qədər runtime-a sızmır;
- application bootstrap başladıqda seçilmiş release version-u UI və capability manifest üçün request boyunca pinlənir; paralel publish iki version-u qarışdırmır;
- capability publish edildikdən sonra suspend və ya uninstall olunarsa release descriptor-u dəyişməz qalır, amma cari identity `ACTIVE` olmadığı üçün manifest/bootstrap/provider əməliyyatı dərhal bloklanır;
- Root platform policy-ni `DISABLED` etdikdə bütün application-lar dərhal bloklanır;
- release, installation status və ya platform policy query-si uğursuz olarsa provider çağırılmır.

Runtime panel filtrasiyası:

- capability release manifest-də ən az bir uyğun publish olunmuş dashboard panelinə bağlı olmalıdır;
- `panelId` verilibsə məhz həmin published binding uyğun gəlməlidir;
- multi-panel RBAC tətbiqində qeyri-owner actor published panel audience role-larından birinə sahib olmalıdır.

Runtime rol filtrasiyası:

- application owner capability binding-ləri daxilində bütün audience scope-larına buraxılır;
- `SIMPLE` application-da ayrıca role binding yoxlaması tətbiq edilmir;
- `RBAC` application-da actor capability role binding-lərindən ən az birinə sahib olmalıdır.

Provider manifest və bootstrap yalnız server daxilində installation config-i alır. Config birbaşa runtime cavabına əlavə edilmir.

## 11. Config, secret və provider kontraktı

### 11.1. Config qaydaları

Capability config:

- plain JSON object olmalıdır;
- serializable olmalıdır;
- maksimum 32 KiB ola bilər;
- yalnız definition-da göstərilən `configKeys` qəbul edilir;
- provider varsa onun əlavə validator-u da işləyir.

Raw secret aşkarlanan açarlar bloklanır. Məsələn:

- `password`
- `secret`
- `token`
- `privateKey`
- `apiKey`
- `credential`

`...Reference` və `...ReferenceId` sonluqları yalnız idarə olunan secret-ə istinad kimi qəbul edilə bilər. Bu, həmin vault-un artıq mövcud olduğu demək deyil. Hazırda managed credential vault ayrıca tamamlanmalıdır.

### 11.2. Provider interface

Real capability provider aşağıdakı kontraktı yerinə yetirir:

```ts
interface CapabilityProvider {
  readonly key: string;
  readonly version: number;

  validateConfig?(config: Record<string, unknown>): CapabilityValidationIssue[];

  manifest?(
    context: CapabilityProviderContext,
  ): Record<string, unknown> | Promise<Record<string, unknown>>;

  bootstrap?(
    context: CapabilityProviderContext,
  ): Record<string, unknown> | Promise<Record<string, unknown>>;
}
```

Provider context server daxilində bunları alır:

- `applicationId`
- `installationId`
- `actorId`
- optional `panelId`
- installation config.

Provider `manifest` və `bootstrap` cavabında secret, uzunömürlü provider credential və tenant xarici data qaytarmamalıdır. Bootstrap yalnız qısaömürlü və actor-scoped məlumat verməlidir.

## 12. Audit, outbox və concurrency

### 12.1. Audit

State dəyişən əməliyyatlar eyni transaction daxilində `AuditLog` yaradır:

- `APPLICATION_CAPABILITY_INSTALLED`
- `APPLICATION_CAPABILITY_CONFIGURED`
- `APPLICATION_CAPABILITY_BINDINGS_UPDATED`
- `APPLICATION_CAPABILITY_ACTIVATED`
- `APPLICATION_CAPABILITY_SUSPENDED`
- `APPLICATION_CAPABILITY_UNINSTALLED`

Read, eligibility preview və uninstall preview state dəyişmədiyi üçün mutation audit yaratmır.

### 12.2. Transactional outbox

Eyni mutation transaction-da outbox event də yazılır:

```text
application.capability.installed.v1
application.capability.configured.v1
application.capability.bindings.updated.v1
application.capability.activated.v1
application.capability.suspended.v1
application.capability.uninstalled.v1
```

Beləliklə database mutation commit olub event itməz və ya event çıxıb mutation rollback olmaz.

### 12.3. Optimistik və pessimist qoruma

- Update, binding, activate, suspend və uninstall request-ləri `version` tələb edir.
- Uyğun version tapılmasa `CAPABILITY_VERSION_CONFLICT` qaytarılır.
- Installation yaradılarkən application sətri `FOR UPDATE` ilə lock edilir.
- Mövcud capability dəyişdirilərkən capability sətri `FOR UPDATE` ilə lock edilir.
- Version uğurlu mutation-da artırılır.
- Eyni vaxtda iki activation, binding və ya uninstall request-i bir-birini səssizcə əzməz.

### 12.4. Uninstall müdafiəsi

Uninstall iki addımlıdır:

1. `uninstall-preview` cari status, version, silinəcək binding sayı və config purge təsirindən SHA-256 impact token yaradır.
2. `DELETE` request-i eyni version, həmin token və literal `UNINSTALL` confirmation göndərir.

Impact dəyişibsə köhnə token qəbul edilmir və yeni preview tələb olunur.

## 13. Vertical/Plugin SDK sərhədi

### 13.1. Core-un verdiyi generic quruluş

Hazırkı core imkanları ilə müxtəlif biznes application-ları eyni primitive-lərlə
qurula bilər:

- istənilən adlı dashboard panel və application role-ları;
- panel audience və capability role binding-ləri;
- domain-neutral data model və relation-lar;
- owner/assigned/team record scope-ları;
- form, table, detail və statistic səhifələri;
- auth, bildiriş, fayl, audit və immutable publish/runtime axını;
- provider/customer/moderator modeli ilə generic appointments.

Bu çeviklik konkret domain-i core-a çevirmir. Builder-də yaradılan model və rol
adı platform dependency-si deyil.

### 13.2. Gələcək package contract-ı

Vertical package yalnız aşağıdakı contract-la qoşula bilər:

```text
Domain package
  -> versioned package manifest
  -> declared generic capability dependencies
  -> namespaced permissions/routes/events
  -> registered extension ports
  -> guarded install/upgrade/export/retire lifecycle
```

Core package kodunu birbaşa import etmir. Extension port yoxdursa vertical qayda
generic provider-ə əlavə edilmir. Package söndürüldükdə və ya mövcud olmadıqda
core-un build, boot, migration və runtime-ı dəyişmədən işləyir.

### 13.3. Relationship authorization

Panel və rol binding actor-un uyğun application auditoriyasında olduğunu sübut
edir, iki biznes record-u arasındakı əlaqəni yox. Belə qayda lazım olan package:

1. actor və bütün resource-ları eyni application scope-da yenidən yoxlamalı;
2. principal-to-record mapping-i explicit saxlamalı;
3. relationship-i hər command zamanı authoritative source-dan oxumalı;
4. optimistic concurrency, audit və outbox contract-larını tətbiq etməli;
5. core-a domain modeli və ya terminologiyası sızdırmamalıdır.

Generic relationship extension port-u, package loader və isolation testləri hazır
olmadan heç bir vertical runtime capability-si `BETA` və ya `AVAILABLE` edilmir.

## 14. Provider graduation gate-ləri

Bir kataloq maddəsi `PLANNED`-dən real provider-ə yalnız aşağıdakı şərtlər tamamlandıqdan sonra keçir:

1. **Domain modeli:** provider-in session/job/message/payment kimi persistent modelləri və migration-ları hazırdır.
2. **Tenant izoliyası:** bütün foreign key, query və runtime token-lar application-scoped-dur.
3. **Authorization:** panel, role, permission və lazım olduqda record relationship qaydası hər runtime əməliyyatında yoxlanır.
4. **Provider implementation:** registry-yə veriləcək real `CapabilityProvider` mövcuddur.
5. **Version uyğunluğu:** provider version kataloq `currentVersion`-dan geri deyil.
6. **Config validator:** yalnız dəstəklənən config açarları və dəyərləri qəbul edilir.
7. **Secret idarəetməsi:** raw secret yoxdur; credential reference real encrypted vault-a bağlıdır.
8. **Runtime təhlükəsizliyi:** manifest/bootstrap secret qaytarmır və qısaömürlü actor-scoped nəticə verir.
9. **Concurrency:** session və state transition-lar idempotent və race-safe-dir.
10. **Audit/outbox:** əhəmiyyətli mutation-lar audit və outbox yaradır.
11. **Lifecycle cleanup:** per-application suspend/uninstall identity/status revocation sərhədi ilə, platform disable isə global kill-switch ilə live girişi dərhal kəsir; provider resursları təhlükəsiz bağlanır.
12. **Testlər:** unit, integration, tenant isolation, authorization, concurrency və real API audit keçir.
13. **Swagger və sənədləşmə:** request/response və real məhdudiyyətlər kontraktda görünür.
14. **Observability:** error, delivery/session state və provider failure-ları izlənir.

Yalnız bu gate-lər keçdikdən sonra:

- definition `AVAILABLE` və ya `BETA` edilir;
- provider module registry-yə qeydiyyatdan keçirilir;
- `providerRegistered: true` olur;
- `installable: true` hesablanır.

## 15. Tövsiyə olunan implementasiya sırası

### Mərhələ 0 — tamamlanıb

- Capability kataloq və installation foundation;
- database installation və binding modelləri;
- eligibility, lifecycle, uninstall preview;
- audit, outbox və concurrency;
- publish safe descriptor;
- runtime manifest/bootstrap provider kontraktı.

### Mərhələ 1 — ortaq provider infrastrukturu

- Encrypted credential reference vault;
- provider health və availability;
- idempotency açarları;
- provider job/retry/dead-letter infrastrukturu;
- usage və quota ölçümü;
- provider observability.

### Mərhələ 2 — relationship authorization

- Application member ↔ business record principal mapping;
- `DataRelation` əsaslı relationship policy parser;
- reusable relationship eligibility resolver;
- owner/assigned/relation scope testləri;
- cross-tenant və stale-relation testləri.

Bu mərhələ video, chat və randevu üçün ortaq prerequisite-dir.

### Mərhələ 3 — video və audio görüşlər

- WebRTC signaling;
- Socket.IO call event-ləri;
- STUN/TURN credential axını;
- call session və participant modelləri;
- qısaömürlü room token;
- initiator–participant relationship authorization;
- reconnect, timeout, reject, end və audit axını;
- concurrency/security E2E testləri.

Yalnız bundan sonra `communication.video-calls` `BETA` edilə bilər.

### Mərhələ 4 — real vaxt chat

- direct/group channel;
- relationship-scoped membership;
- message persistence;
- read state, attachment və retention;
- live delivery və moderation.

### Mərhələ 5 — randevu və xatırlatma

- [x] availability və server-generated bookable slot modeli;
- [x] booking/reschedule/cancel;
- [x] timezone və provider/customer overlap qoruması;
- video call ilə appointment əlaqəsi;
- e-poçt/SMS/push reminder provider-ləri.

### Mərhələ 6 — avtomatlaşdırma

- signed webhook delivery;
- retry və dead-letter;
- event filters;
- form, task, approval və escalation workflow-u.

### Mərhələ 7 — commerce və sənədlər

- payment intent, invoice, refund;
- provider webhook verification;
- PDF template və e-signature audit.

### Mərhələ 8 — məlumat kəşfi və xarici inteqrasiya

- hesabat və export job-ları;
- application search index;
- xəritə və geokod;
- allow-listed external API connector.

Hər mərhələdə bir provider tam graduation gate-lərindən keçirilmədən növbəti capability “işlək” kimi təqdim edilməməlidir.

## 16. Əsas qərarlar

- Capability ayrıca application deyil.
- Landing ayrıca layihə deyil.
- Kataloqda görünmək işlək olmaq demək deyil.
- `CORE` quraşdırılmır; o, tətbiqin nüvəsidir.
- `PLANNED` quraşdırılmır; provider tamamlanana qədər dürüst qalır.
- Installation avtomatik aktivləşmir.
- Panel və rol binding-ləri atomikdir.
- Role binding record-level biznes əlaqəsini əvəz etmir.
- Raw secret capability config-də saxlanmır.
- Publish release yalnız allow-listed config-li safe capability manifest saxlayır.
- Live database yalnız installation identity/status revocation sərhədidir; config və binding mənbəyi deyil.
- Per-application suspend/uninstall və platform policy disable dərhal revocation verir.
- Hər provider ayrıca domain, security, concurrency və lifecycle testlərindən keçməlidir.
