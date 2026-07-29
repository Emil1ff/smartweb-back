# Smart Back

[Layihənin daimi iş jurnalı](docs/WORKLOG.md)

NestJS, Prisma, PostgreSQL və Redis üzərində qurulan SmartWeb no-code platform
backend-i. Repository auth/IAM, workspace və çoxpanelli tətbiq qurucusu,
məlumat modeli, record runtime, önizləmə/yayım, bildiriş və audit imkanlarını
vahid API daxilində saxlayır.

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

## Yoxlamalar

```bash
npm run build
npm test -- --runInBand
npx eslint "{src,test}/**/*.ts"
npm run audit:openapi
npm run check:presentation
```

`check:presentation` backend, PostgreSQL, Redis, Swagger/OpenAPI və frontend
sign-in səthinin lokal təqdimata hazır olduğunu read-only şəkildə yoxlayır.
