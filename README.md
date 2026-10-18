# Smart Back

[Layihənin daimi iş jurnalı](docs/WORKLOG.md)

NestJS, Prisma, PostgreSQL və Redis üzərində qurulan SmartWeb no-code platform
backend-i. Repository auth/IAM, workspace və çoxpanelli tətbiq qurucusu,
məlumat modeli, record runtime, önizləmə/yayım, bildiriş və audit imkanlarını
vahid API daxilində saxlayır.

SmartWeb vertical-agnostic multi-tenant application builder-dir; hospital,
klinika və ya başqa sabit biznes sahəsi onun core məhsul kimliyi deyil. Core
generic primitive və capability-lər təqdim edir. Gələcək vertical paketlər
yalnız sənədləşdirilmiş extension contract-ları ilə core-dan asılı ola bilər;
core vertical paketdən asılı ola bilməz. Normativ qərar:
[ADR-0001](docs/adr/0001-vertical-agnostic-core.md).

## Sənədlər

- [Auth və IAM arxitekturası](docs/AUTH-IAM.md)
- [Modul üzrə iş bölgüsü](docs/modules/README.md)
- [Auth](docs/modules/AUTH.md) · [Users](docs/modules/USERS.md) · [Roles](docs/modules/ROLES.md) · [Permissions](docs/modules/PERMISSIONS.md)
- [No-code platform arxitekturası və sənəd xəritəsi](docs/platform/README.md)
- [Platform implementasiya roadmap-u](docs/platform/ROADMAP.md)
- [Custom domain və branded authentication](docs/platform/DOMAINS-AUTH.md)
- [Tam texniki spesifikasiya və endpoint/database xəritəsi](docs/technical/README.md)
- [Backend folder strukturu](docs/technical/FOLDER-STRUCTURE.md)
- [Production foundation](docs/technical/PRODUCTION-FOUNDATION.md)
- [Transactional e-poçt və Resend runbook-u](docs/technical/EMAIL-DELIVERY.md)
- [Azure backend deployment runbook-u](docs/technical/AZURE-DEPLOYMENT.md)
- [Lokal təqdimat ssenarisi](docs/technical/PRESENTATION-RUNBOOK.md)
- Swagger: tətbiq işləyərkən `/docs`

## Lokal işə salma

```bash
npm install
docker compose up -d postgres redis
npm run prisma:generate
npm run start:dev
```

Environment dəyişənləri üçün `.env.example` faylından istifadə edin.

## Workspace komanda authority-si

Workspace platformanın tenant və komanda sərhədidir; application runtime
membership-i ilə eyni anlayış deyil. Owner/Admin üzv və dəvət reyestrini idarə
edir, rol dəyişmə və removal membership `version` ilə qorunur, üzvün çıxarılması
onun descendant application access-lərini eyni transaction-da suspend edir.
`COMPANY` ownership transfer-i yalnız cari Owner və recent-auth sessiyası ilə
mümkündür; `PERSONAL` ownership dəyişməzdir.

Workspace xülasəsindəki effektiv `membershipRole` ilə yanaşı yalnız sorğunu edən
istifadəçinin `currentMembership` id/rol/version-u qaytarılır. Bu metadata MEMBER
self-leave və Root-un real Owner olduğu halı optimistic və fail-closed idarə edir.

Workspace invitation qəbul linki validated `APP_FRONTEND_URL` üzərində qurulur
və auth mail queue vasitəsilə göndərilir. Raw token database-də saxlanmır və
audit/outbox/log payload-larına daxil edilmir. Mail transport və production
provider qaydaları üçün [Transactional e-poçt və Resend runbook-u](docs/technical/EMAIL-DELIVERY.md)-na baxın.

## Yoxlamalar

```bash
npm run check
```

Bu komanda Prisma client generation və schema validation, dəyişiklik etməyən
lint, bütün unit testlər və production build-i ardıcıl işlədir. Ayrı yoxlamalar:

```bash
npm run build
npm test -- --runInBand
npm run lint:check
npm run audit:openapi
npm run check:presentation
```

Eyni əsas gate-lər pull request və `main`/`master` push-larında GitHub Actions
tərəfindən məcburi işlədilir.

### İzolyasiya olunmuş API test bazası

E2E testlər development bazasını istifadə etmir. Ayrı, müvəqqəti PostgreSQL və
Redis instansiyalarını başladın, migration/seed tətbiq edin və testləri işlədin:

```bash
npm run test:db:up
npm run test:db:upgrade
npm run test:db:prepare
npm run test:e2e
npm run test:db:down
```

Test üçün canonical dəyişən `TEST_DATABASE_URL`-dır. Lokal override lazım olduqda
`.env.test.example` faylını `.env.test` kimi kopyalamaq olar; shell/CI-də əvvəlcədən
verilmiş dəyişənlər bu fayl tərəfindən əvəz edilmir. Test runner və database
skriptləri database adının `_test` ilə bitməsini məcburi yoxlayır və əks halda
fail-closed dayanır.

`test:db:upgrade` ayrıca, təsadüfi adlı disposable `*_test` database yaradır:
schema-nı `20260808184500_platform_marketing_page` cutpoint-inə qədər qaldırır,
legacy billing/release fixture-ləri yazır, qalan migration-ları deploy edir və
billing-account backfill, release projection və immutable trigger invariantlarını
yoxladıqdan sonra həmin bazanı silir. Əsas E2E bazasını reset etmir.
`test/fixtures` daxilindəki deterministik fixture factory yaratdığı auth
aggregate-lərini suite sonunda təmizləyir. CI eyni upgrade, migration, seed və E2E
axınını disposable service container-lərdə işlədir.

`check:presentation` backend, PostgreSQL, Redis, Swagger/OpenAPI və frontend
sign-in səthinin lokal təqdimata hazır olduğunu read-only şəkildə yoxlayır.
