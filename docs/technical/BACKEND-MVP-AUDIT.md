# Backend MVP audit kontraktı

Bu sənəd backend MVP-nin frontend inteqrasiyasına buraxılmadan əvvəl keçməli olduğu yekun sistem yoxlamasını təsvir edir. Audit yalnız lokal, ayrıca PostgreSQL database-lərində işlədilməlidir; development və production məlumatına qarşı işlədilməsi qadağandır.

## Buraxılış qapısı

Backend yalnız aşağıdakı şərtlərin hamısı ödənəndə frontend üçün hazır sayılır:

- 34 Prisma migration boş database-ə uğurla tətbiq olunur;
- catalog seed və ROOT bootstrap uğurla tamamlanır;
- PostgreSQL və Redis readiness yoxlamaları `up` qaytarır;
- `npm run audit:mvp` daxilindəki 23 suite ardıcıl keçir;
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

Hər suite gözlənən uğurlu cavablarla yanaşı `400`, `401`, `403`, `404`, `409` və `410` mənfi ssenarilərini, DB state dəyişikliklərini və uyğun concurrency invariant-lərini də yoxlayır.

## İcra

Backend final build-i ayrıca terminalda audit environment-i ilə başladılır. Sonra:

```powershell
$env:DATABASE_URL = 'postgresql://postgres:1234@127.0.0.1:5433/smart_back_mvp_audit_run'
$env:RETENTION_AUDIT_DATABASE_URL = 'postgresql://postgres:1234@127.0.0.1:5433/smart_back_retention_audit_run'
$env:MVP_AUDIT_BASE_URL = 'http://127.0.0.1:3327/api'
$env:FILE_STORAGE_ROOT = '.storage/mvp-audit-run'
$env:FILE_APPLICATION_QUOTA_BYTES = '10485760'
$env:PLATFORM_BASE_DOMAIN = 'smartweb.test'
$env:GOOGLE_OAUTH_ENABLED = 'false'
npm run audit:mvp
```

Auditor ilk uğursuz suite-də dayanır və non-zero exit code qaytarır. Bütün
mərhələlər keçəndə `Backend MVP audit passed (23/23 suites)` nəticəsi buraxılış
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
