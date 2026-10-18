# Backend MVP audit kontraktı

Bu sənəd backend MVP-nin frontend inteqrasiyasına buraxılmadan əvvəl keçməli olduğu yekun sistem yoxlamasını təsvir edir. Audit yalnız lokal, ayrıca PostgreSQL database-lərində işlədilməlidir; development və production məlumatına qarşı işlədilməsi qadağandır.

## Buraxılış qapısı

Backend yalnız aşağıdakı şərtlərin hamısı ödənəndə frontend üçün hazır sayılır:

- 63 Prisma migration boş database-ə uğurla tətbiq olunur;
- catalog seed və ROOT bootstrap uğurla tamamlanır;
- PostgreSQL və Redis readiness yoxlamaları `up` qaytarır;
- `npm run audit:mvp` daxilindəki 27 suite ardıcıl keçir;
- unit test, ESLint, TypeScript build və Prisma schema drift yoxlamaları təmizdir.
- `npm run audit:openapi` auth metadata-sı daxil olmaqla frontend kontraktını təsdiqləyir.

## İzolyasiya qoruyucuları

`scripts/backend-mvp-audit.mjs` aşağıdakı şərtlər ödənməsə başlamır:

- `DATABASE_URL` database adında `mvp_audit` olmalıdır;
- `RETENTION_AUDIT_DATABASE_URL` fərqli database-ə yönəlməli və adında `audit` olmalıdır;
- `FILE_APPLICATION_QUOTA_BYTES=10485760` olmalıdır;
- `PLATFORM_BASE_DOMAIN=smartweb.test` olmalıdır.

Retention suite köhnə məlumatları həqiqətən sildiyi üçün ikinci database məcburidir.

## Əhatə

Audit aşağıdakı ardıcıllıqla işləyir:

1. Auth API — register, verification, login, refresh rotation/replay, session, QR login, 2FA, Google exchange, logout.
2. Platform IAM — users, modules, permissions, roles, ROOT invariant-ləri, authz cache və audit/outbox state-i.
3. Live gateway — unauthorized rejection, authenticated connection, outbox delivery və revoked-session disconnect.
4. Notifications — persistence, live delivery və read state.
5. Dashboard builder və component registry.
6. Page template və preview token lifecycle.
7. Application membership, invitation və application RBAC.
8. Dynamic record engine, relation və tenant isolation.
9. Published UI runtime və access mode-lar.
10. Public registration və system pages.
11. Theme/template catalog və schema deletion-impact qoruyucuları.
12. File upload, MIME/size/quota, signed URL, record reference və cross-application isolation.
13. Workspace membership, invitation və ownership transfer invariant-ləri.
14. Platform subdomain routing, public/private host runtime və host-header təhlükəsizliyi.
15. Health/readiness, durable outbox recovery/retry və data retention.
16. Application-native landing lifecycle və hosted runtime.
17. Capability kataloqu, planned-provider honesty, installation isolation və
    mənfi quraşdırma ssenariləri.
18. Landing template, single/multi-page, preview/publish, submission və analytics
    lifecycle-ı.
19. Generic appointment capability, panel/role sərhədi və paralel slot
    rezervasiyası.

Runner hazırda 27 icra mərhələsi saxlayır; yuxarıdakı siyahı əlaqəli mərhələləri
mövzu üzrə birləşdirir. Retired SmartCare prototipi üçün ayrıca runtime/API audit
mərhələsi yoxdur. Generic appointment auditi heç bir klinik profil, care-team və
ya `requireCareRelationship` config-inə bağlı deyil.

Mənfi status və DB/concurrency coverage-i hər suite-in öz contract-ına görə
dəyişir; hər statusun hər suite-də yoxlandığı iddia edilmir. Cari generic
appointment HTTP auditi unauthenticated `401`, rol üzrə `403`, publish-dən əvvəl
və suspend-dən sonra `404`, slot/cancellation/check-in/lifecycle `409` halları,
paralel rezervasiyanın tək qalibi, provider-change reschedule, stale version və
retired ID-lərin response-a çıxmamasını yoxlayır. Ayrıca cross-application
resource-ID cəhdi və explicit retired/uninstalled `410` ssenarisi həmin script-də
hələ yoxdur; lazım olan endpoint contract-ı üçün bunlar açıq coverage gate-i kimi
qalır. Unit testlər HTTP coverage-in əvəzi sayılmır.

## İcra

Əvvəlcə yalnız audit üçün yaradılmış hər iki boş database migration edilir. Əsas
audit database-ində catalog seed və lokal ROOT bootstrap icra olunur:

```powershell
$mainDatabaseUrl = 'postgresql://postgres:1234@127.0.0.1:5433/smart_back_mvp_audit_run'
$retentionDatabaseUrl = 'postgresql://postgres:1234@127.0.0.1:5433/smart_back_retention_audit_run'
$env:DATABASE_URL = $mainDatabaseUrl
$env:RETENTION_AUDIT_DATABASE_URL = $retentionDatabaseUrl
$env:LOCAL_ROOT_EMAIL = 'root@smartweb.local'
$env:LOCAL_ROOT_PASSWORD = 'SmartWebRoot123!'
npx prisma migrate deploy
npm run prisma:seed
npm run dev:create-root

$env:DATABASE_URL = $retentionDatabaseUrl
npx prisma migrate deploy
npm run prisma:seed
$env:DATABASE_URL = $mainDatabaseUrl
```

Backend final build-i ayrıca terminalda eyni database/Redis environment-i,
`PORT=3327` və aşağıdakı məcburi test/mail qoruyucuları ilə başladılır. Bu
auditlər auth mail job-ları yaratdığı üçün server real SMTP konfiqurasiyasını
inherit etməməlidir:

```powershell
$env:NODE_ENV = 'test'
$env:PORT = '3327'
$env:DATABASE_URL = 'postgresql://postgres:1234@127.0.0.1:5433/smart_back_mvp_audit_run'
$env:REDIS_HOST = '127.0.0.1'
$env:REDIS_PORT = '6380'
$env:SMTP_ENABLED = 'false'
$env:SMTP_VERIFY_ON_START = 'false'
npm run start:prod
```

Sonra audit terminalında:

```powershell
$env:DATABASE_URL = 'postgresql://postgres:1234@127.0.0.1:5433/smart_back_mvp_audit_run'
$env:RETENTION_AUDIT_DATABASE_URL = 'postgresql://postgres:1234@127.0.0.1:5433/smart_back_retention_audit_run'
$env:MVP_AUDIT_BASE_URL = 'http://127.0.0.1:3327/api'
$env:FILE_STORAGE_ROOT = '.storage/mvp-audit-run'
$env:FILE_APPLICATION_QUOTA_BYTES = '10485760'
$env:PLATFORM_BASE_DOMAIN = 'smartweb.test'
$env:GOOGLE_OAUTH_ENABLED = 'false'
$env:PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED = 'true'
$env:SMTP_ENABLED = 'false'
$env:SMTP_VERIFY_ON_START = 'false'
$env:REDIS_HOST = '127.0.0.1'
$env:REDIS_PORT = '6380'
$env:LOCAL_ROOT_EMAIL = 'root@smartweb.local'
$env:LOCAL_ROOT_PASSWORD = 'SmartWebRoot123!'
npm run audit:mvp
```

`PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED=true` yalnız izolə olunmuş audit
prosesi üçündür; production environment-də bu flag `false` saxlanmalıdır.

Auditor ilk uğursuz suite-də dayanır və non-zero exit code qaytarır. Bütün
mərhələlər keçəndə `Backend MVP audit passed (27/27 suites)` nəticəsi buraxılış
sübutudur. Matris panel-auditoriya sərhədini və OpenAPI drift yoxlamasını da
öz daxilində icra edir.

## 2026-07-22 tarixi nəticəsi

Tamamilə yeni əsas və retention database-lərində:

- 25/25 migration tətbiq edildi;
- 19/19 sistem suite-i 67 saniyədə keçdi;
- Auth `28/28`, əsas platform API `105/105`, record engine `54/54` keçdi;
- file assets `32/32`, workspace lifecycle `30/30`, hosted runtime `23/23` keçdi;
- production foundation `36/36` keçdi.
- OpenAPI kontraktı `194 operation` və `91 schema` ilə keçdi.

## 2026-07-29 cari vəziyyət

- 32 migration lokal audit bazasında tətbiq olunub və schema aktualdır;
- tam Jest yoxlaması `21 suite / 61 test` nəticəsi ilə keçib;
- public registration auditi `21/21` ssenaridə keçib;
- OpenAPI kontraktı `212 operation / 100 schema` səviyyəsində dondurulub;
- `audit:mvp` matrisi `audit:panel-audience` və `audit:openapi` daxil olmaqla
  `22` mərhələyə genişləndirilib.

## 2026-07-30 cari vəziyyət

- 34 migration lokal bazaya tətbiq olunub və Prisma schema aktualdır;
- application-native landing ayrıca layihə deyil, eyni application daxilində
  draft, preview, publish və hosted runtime lifecycle-ı ilə işləyir;
- capability-center matrisi `audit:mvp`-yə 23-cü mərhələ kimi əlavə olunub;
- capability API auditi `11/11` HTTP yoxlamasında 10 `CORE` və 12 `PLANNED`
  kataloq maddəsini, auth sərhədini və planned installation rejection-u
  təsdiqləyib;
- OpenAPI kontraktı `227 operation / 108 schema` səviyyəsinə genişlənib.

## 2026-08-02 təqdimat hazırlığı

- İlk real əlavə provider — `analytics.reports-export` — `BETA` statusunda aktiv edildi;
- capability auditi provider-in kataloq, eligibility, atomik installation və activation axınını `14/14` HTTP yoxlaması ilə təsdiqləyir;
- CSV/JSON ixracı runtime capability binding-lərini və record-engine icazələrini birlikdə tətbiq edir;
- platform root dashboard-u real istifadəçi, workspace, application, session, record, database və outbox göstəricilərini qaytarır;
- root dashboard canlı audit ssenarisi `3/3` keçib;
- tam Jest nəticəsi yeni provider testlərindən əvvəl `43 suite / 152 test`, provider fokuslu əlavə nəticə `2 suite / 3 test`-dir;
- OpenAPI kontraktı `229 operation / 109 schema` səviyyəsində keçib.

## 2026-08-05 yekun buraxılış yoxlaması

- 38/38 migration izolə olunmuş PostgreSQL bazasına tətbiq edildi və Prisma
  schema drift yoxlaması bazanı aktual təsdiqlədi;
- catalog seed və lokal ROOT bootstrap-dan sonra yekun `audit:mvp` matrisi yeni
  build üzərində `26/26` suite nəticəsi ilə 91 saniyədə keçdi;
- auth `28/28`, platform IAM və sistem API `105/105`, builder `53/53`, component
  registry `40/40`, landing lifecycle `93/93` və appointment capability `28`
  HTTP yoxlaması ilə keçdi;
- appointment auditində eyni slot üçün paralel rezervasiya serializasiya olundu,
  production foundation `36/36` yoxlama ilə readiness, outbox recovery və
  retention invariant-lərini təsdiqlədi;
- OpenAPI kontraktı `264 operation / 129 schema` olaraq donduruldu;
- Jest `49/49 suite` və `173/173 test`, ESLint, TypeScript no-emit və production
  build yoxlamaları uğurlu oldu;
- Prisma CLI, client və PostgreSQL adapter versiyaları `7.9.1` səviyyəsində
  eyniləşdirildi; backend dependency auditində `0` zəiflik qaldı.

## 2026-10-18 Resend buraxılış nəticəsi

- tamamilə yeni əsas və retention audit bazalarının hər birinə `60/60`
  migration tətbiq edildi, hər iki bazada catalog seed tamamlandı və əsas bazada
  lokal ROOT bootstrap edildi;
- production build üzərində dependency yeniləməsindən sonrakı yekun `audit:mvp`
  matrisi `27/27` suite nəticəsi ilə `167` saniyədə keçdi;
- auth `28/28`, platform IAM və sistem API `105/105`, builder `53/53`, component
  registry `40/40`, landing lifecycle `93/93`, appointment capability `28` və
  production foundation `36/36` yoxlama ilə keçdi;
- capability kataloqu `22` maddə (`10 CORE`, `8 PLANNED`, `4 BETA`) və filter
  kontraktı ilə yoxlanıldı;
- OpenAPI kontraktı `306 operation / 143 schema` olaraq donduruldu;
- ayrıca account-billing auditi FREE auto-assignment, `402` plan sərhədi və
  simulyasiya edilmiş PRO checkout axınını; immutable-release DB auditi isə
  published slug resolution, draft gizliliyi və release tarixçəsinin silinmə
  qorumasını təsdiqlədi.
- Prisma CLI/client/PostgreSQL adapteri `7.10.1` səviyyəsində eyniləşdirildi;
  Nest Express adapteri, Multer və Nodemailer təhlükəsiz versiyalara qaldırıldı.
  Production-only dependency auditi `381` dependency üzrə `0` zəifliklə keçdi.
  Runtime container yalnız production dependency-lərini və compiled Prisma
  seed-i saxlayır; Jest, ESLint, Nest CLI və `ts-node` final image-ə daxil edilmir.
  TypeScript yalnız Prisma CLI/client dependency-si kimi qalır.

## 2026-10-18 tarixi SmartCare prototip buraxılış qapısı

> Bu bölmə həmin tarixdəki release evidence-dir, current runtime contract deyil.
> SmartCare route/service/config səthləri sonradan core-dan çıxarılıb, ayrıca
> `audit:smartcare` mərhələsi retired edilib və tarixi DB obyektləri phase 1-də
> yalnız non-destructive, inert storage kimi saxlanılır. Cari qərar üçün
> [ADR-0001](../adr/0001-vertical-agnostic-core.md)-ə baxın.

- Tamamilə yeni əsas və retention audit database-lərinə `62/62` migration
  tətbiq edildi; catalog seed, lokal ROOT bootstrap və schema status keçdi.
- Production build üzərində yekun `audit:mvp` matrisi `28/28` suite nəticəsi ilə
  `124` saniyədə keçdi. SmartCare auditi owner authorization, tenant isolation,
  optimistic version, care-team identity, concurrency və strict relationship
  axınları üzrə `66/66` HTTP yoxlamasını tamamladı.
- OpenAPI kontraktı `312 operation / 147 schema` səviyyəsinə genişləndi; bütün
  altı SmartCare endpoint-i, appointment slot və reschedule kontraktları ayrıca
  yoxlanıldı.
- Tam Jest matrisi `91/91 suite / 567/567 test`, ESLint, Prisma
  validate/generate və production build uğurla keçdi. Production dependency
  auditi `0` zəiflik qaytardı.
- Legacy upgrade gate-i `50` köhnə migration üzərinə `12` yeni migration-u
  uğurla tətbiq etdi; yekun `62/62` statusundan sonra Prisma diff nəticəsi
  `-- This is an empty migration.` oldu.
- Account-billing auditi FREE auto-assignment, `402` entitlement sərhədi və
  simulyasiya edilmiş PRO checkout-u; immutable-release auditi published slug,
  draft gizliliyi, birbaşa silinmə qadağası və parent cascade davranışını ayrıca
  təsdiqlədi.

## 2026-10-18 generic Workspace invitation buraxılış qapısı

- SmartWeb generic multi-tenant application builder olaraq qalır; bu qapı
  Workspace/team authority qatına aiddir. Həmin release zamanı SmartCare ayrıca
  optional capability kimi təqdim edilmişdi; cari source-da prototip retired
  edilib və runtime deyil.
- `npm run check` Prisma generate/validate, ESLint, `95` suite daxilində
  `620/620` unit test və production build-i uğurla tamamladı. Auth-mail və
  workspace invitation üçün `4` fokuslu suite-də `50/50` test ayrıca keçdi.
- Legacy upgrade gate-i `50` köhnə + `13` yeni migration zəncirini izolə
  edilmiş database-də tətbiq etdi. Buraxılış yeni migration daşımır;
  production-da `63` finished, `0` unresolved və ayrıca `1` tarixi
  rolled-back migration row-u təsdiqləndi.
- Production dependency audit-i `0` vulnerability qaytardı; AZ/EN/RU backend
  locale pariteti hər dildə `336` açar, `git diff --check` isə təmiz oldu.
- Azure rollout-u exact
  `1871e434eec647b1be39fc9eb42ca729f3ce8118` code SHA-sı, sağlam app/
  PostgreSQL/Redis, işlək Nginx, sıfır restart count və origin/edge
  live-ready-OpenAPI `200` probe-ları ilə təsdiqləndi. Token-siz invitation
  accept sorğusu `401` ilə fail-closed oldu.
- Production metadata auditində SMTP/RESEND integration row-u,
  `MAIL_DELIVERY` active slot-u və delivery ledger qeydi yoxdur;
  `SMTP_ENABLED=false`, host/user/password da konfiqurasiya edilməyib. Buna görə
  real mailbox delivery hazırda mümkün deyil və ayrıca provider activation,
  explicit operator recipient-i, signed webhook lifecycle və inbox yoxlaması
  tələb olunur.
- GitHub Actions account billing lock səbəbilə release commit-ində startup-dan
  əvvəl dayandı; remote CI green sayılmır. Origin `443` TLS və ya ekvivalent
  qorunan yol da açıq production hardening gate-i olaraq qalır.
