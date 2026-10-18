# Backend folder strukturu

Bu struktur modular monolith üçündür. Modullar öz database cədvəlinə sahiblik edir, başqa modulun repository-sini birbaşa istifadə etmir; public service contract və event vasitəsilə əlaqə qurur. Real scaling ehtiyacı yarananda bounded context ayrıca servisə çıxarıla bilər.

## Root

```text
smart-back/
├── docs/                    # məhsul, platform və texniki source of truth
├── prisma/
│   ├── migrations/          # immutable Prisma migration-lar
│   ├── seed/                # idempotent registry/bootstrap seed-ləri
│   ├── sql/                 # RLS, partial index, trigger kimi raw SQL
│   └── schema.prisma
├── src/
├── test/
│   ├── unit/
│   ├── integration/
│   ├── e2e/
│   ├── fixtures/
│   └── helpers/
└── package.json
```

## `src`

```text
src/
├── bootstrap/               # app factory, Swagger, global pipes/filters/guards
├── common/                  # framework-agnostic/shared primitives
│   ├── constants/
│   ├── decorators/
│   ├── enums/
│   ├── exceptions/
│   ├── filters/
│   ├── guards/
│   ├── interceptors/
│   ├── interfaces/
│   ├── middlewares/
│   ├── pipes/
│   ├── types/
│   ├── utils/
│   └── validators/
├── config/
│   └── validation/          # environment schema və fail-fast
├── database/
│   ├── repositories/        # yalnız cross-cutting DB primitives
│   ├── transactions/        # transaction/context helpers
│   └── types/
├── infrastructure/          # xarici texnologiya adapter-ləri
│   ├── cache/
│   ├── dns/
│   ├── events/
│   ├── mail/
│   ├── observability/
│   ├── payments/
│   ├── queue/
│   └── storage/
├── locales/{az,en,ru}/
├── modules/
├── app.module.ts
└── main.ts
```

`common` biznes qaydası saxlamır. `infrastructure` domen qərarı vermir. `database` konkret Users/Orders repository-si üçün dump qovluğu deyil; modul repository-si öz modulunda qalır.

## Modullar

```text
modules/
├── auth/                    # credential, token, OAuth, verification, 2FA
├── users/                   # identity/profile/settings və user lifecycle
├── roles/                   # platform roles və Root invariant-ləri
├── permissions/             # platform module/permission kataloqu
├── sessions/                # platform session read/revoke
├── audit/                   # append-only audit query/writer
├── workspaces/              # workspace və builder membership
├── applications/            # application lifecycle/settings/bootstrap
├── panels/                  # panel və navigation
├── application-access/      # SIMPLE/RBAC, app membership və record policy
├── domains/                 # subdomain/custom domain/DNS/TLS lifecycle
├── data-schema/             # dynamic models, fields və relations
├── records/                 # JSONB record runtime/query/relation engine
├── builder/                 # pages, components, grid və draft editing
├── publishing/              # validation/compiler/version/preview/rollback
├── notifications/           # notification inbox və channel orchestration
├── files/                   # upload intent, object metadata və scanning
├── billing/                 # subscription/entitlement/usage/provider
├── localization/            # application locales və translations
└── health/                  # liveness/readiness indicators
```

## Modul daxili standart

Hər modul ehtiyacına uyğun bu qovluqlardan istifadə edir; boş formal qat yaratmaq məcburi deyil:

```text
feature/
├── controllers/             # HTTP transport; biznes məntiqi yoxdur
├── services/                # use-case və transaction orchestration
├── repositories/            # yalnız bu modulun persistence query-ləri
├── dto/                     # request/query DTO; response model deyil
├── mappers/                 # DB/domain → safe response view
├── policies/                # ownership/priority/scope qərarları
├── validators/              # domain/schema validation
├── interfaces/              # modulun public contract-ları
├── events/                  # event schema/factory
├── listeners/               # event consumer-lər
├── jobs/                    # async processor-lər
├── providers/               # modul-spesifik external port adapter-i
└── feature.module.ts
```

## Auth xüsusi strukturu

```text
auth/
├── controllers/
├── services/
├── repositories/
├── dto/
│   ├── credentials/
│   ├── password/
│   ├── tokens/
│   ├── two-factor/
│   └── verification/
├── strategies/
├── interfaces/
├── mappers/
├── events/
├── listeners/
└── auth.module.ts
```

## Data və builder xüsusi strukturu

```text
records/
├── query/                   # typed filter AST compiler
├── policies/                # ALL/OWN/ASSIGNED scope
├── validators/              # published schema üzrə runtime validation
└── jobs/                    # bulk/export/cascade

builder/
├── components/              # component registry/version/config schema
├── layout/                  # responsive grid validation
└── validators/              # binding/publish-preflight validation

publishing/
├── compiler/                # draft → immutable runtime snapshot
├── validators/
└── jobs/                    # resumable publish/migration/rollback
```

## Asılılıq qaydası

```text
Controller → Service → Repository → Prisma
                 ↓
             Policy/Mapper/Event

Module A → Module B public service/port
Module A ✕ Module B private repository
```

- Circular module import qadağandır; port/event və ya orchestration service ilə həll edilir.
- Prisma type controller response kimi birbaşa qaytarılmır.
- Controller transaction açmır.
- Repository authorization qərarı vermir, amma tenant scope parametrini məcburi tələb edir.
- Service `process.env` oxumur; typed config inject olunur.
- Provider SDK domen service-ə sızmır; adapter interface arxasında qalır.

## Test yerləşməsi

- Modulun kiçik unit test-i source faylın yanında `*.spec.ts` ola bilər.
- Real PostgreSQL/Redis/provider contract testləri `test/integration`.
- Tam HTTP flow `test/e2e`.
- Reusable factory/seed `test/fixtures`, app/testcontainer helper `test/helpers`.
- E2E yalnız canonical `TEST_DATABASE_URL` ilə başlayır və `_test` suffix guard-ı səbəbilə dev/prod DB-ni qəbul etmir.

## Keçid qaydası

Hazırkı işləyən flat fayllar (`auth.service.ts`, `auth.controller.ts`) build-i qorumaq üçün dərhal mexaniki daşınmır. Hər modul implementasiya ediləndə bir transaction kimi yeni yerə köçürülür, import-lar yenilənir və test keçdikdən sonra köhnə fayl silinir. Paralel duplicate business implementation saxlanılmır.

