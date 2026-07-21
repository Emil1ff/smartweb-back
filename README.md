# Smart Back

[Layihənin daimi iş jurnalı](docs/WORKLOG.md)

NestJS, Prisma və PostgreSQL üzərində qurulan Identity and Access Management servisi.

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
- Swagger: tətbiq işləyərkən `/docs`

## Lokal işə salma

```bash
npm install
docker compose up -d postgres
npm run prisma:generate
npm run start:dev
```

Environment dəyişənləri üçün `.env.example` faylından istifadə edin.

## Yoxlamalar

```bash
npm run build
npm test -- --runInBand
npx eslint "{src,test}/**/*.ts"
```

Auth/IAM funksiyaları mərhələli hazırlanır. Hansı hissələrin hazır və hansı hissələrin plan olduğunu [Auth və IAM sənədində](docs/AUTH-IAM.md) göstərilən qəbul şərtləri müəyyən edir.
