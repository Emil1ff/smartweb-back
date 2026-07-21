# Smart IAM — modul üzrə iş bölgüsü

Bu qovluq böyük IAM işini müstəqil, ölçülə bilən hissələrə bölür. Ümumi invariant və security qərarlarının mənbəyi [AUTH-IAM.md](../AUTH-IAM.md)-dir; modul sənədləri isə implementasiya backlog-u və qəbul checklist-idir.

## Modullar

| Modul | Məsuliyyət | Sənəd |
|---|---|---|
| Auth | credential, token, OAuth, verification, password recovery, 2FA | [AUTH.md](AUTH.md) |
| Users | identity/profile/settings, user lifecycle, user-role assignment | [USERS.md](USERS.md) |
| Roles | role lifecycle, Root/default/system invariant-ləri | [ROLES.md](ROLES.md) |
| Permissions | module və permission kataloqu, role-permission assignment | [PERMISSIONS.md](PERMISSIONS.md) |

## Dependency xəritəsi

```text
Permissions ──► Roles ──► Users
                   │         │
                   └────┬────┘
                        ▼
                       Auth
```

- Permissions permission kataloqunu təmin edir.
- Roles permission set-lərini istifadə edir.
- Users rolları istifadəçiyə təyin edir.
- Auth istifadəçini tanıyıb Users + Roles + Permissions nəticəsindən authorization context qurur.

Kodun hazırlanma ardıcıllığı tam modul sırası ilə deyil, aşağıdakı foundation sırası ilə aparılır:

1. Ortaq foundation və database invariant-ləri.
2. Permissions kataloqu və seed.
3. Roles, Root invariant-ləri və role-permission assignment.
4. Users və user-role assignment.
5. Auth core və session/token lifecycle.
6. Email/password recovery.
7. Google OAuth.
8. 2FA.
9. Production hardening və bütün modullar üzrə e2e.

## Ortaq foundation — ayrıca modul deyil

Bu işlər yalnız bir dəfə görülür və bütün modullar istifadə edir:

- config validation və production secret siyasəti;
- Prisma migration və idempotent seed infrastrukturu;
- localized success/error response;
- stable error code və domain exception;
- request/correlation context;
- audit writer və transactional outbox;
- Redis, BullMQ, RabbitMQ adapter-ləri;
- pagination DTO və mapper-lər;
- test database harness;
- Swagger conventions.

## İş vahidi qaydası

Hər checkbox ayrıca review edilə bilən iş vahididir. Bir iş aşağıdakılar birlikdə tamamlanmadan `done` sayılmır:

- migration/schema;
- service biznes qaydası;
- authorization və ownership;
- AZ/EN/RU localization;
- audit/outbox tələb edilirsə hadisə;
- Swagger request/response/error nümunələri;
- unit və uyğun integration/e2e test.

## Milestone-lar

### M0 — Foundation

- [ ] `/api/{lang}` və language validation
- [ ] vahid response/error contract
- [ ] domain errors və stable error codes
- [ ] config schema və production fail-fast
- [ ] test DB isolation
- [ ] migration/seed command-ları

### M1 — IAM authorization bazası

- [ ] Permissions P1–P4
- [ ] Roles R1–R5
- [ ] Users U1–U4
- [ ] Root/Admin/Customer seed
- [ ] authorization guard integration

### M2 — Auth core

- [ ] Auth A1–A4
- [ ] register/login/refresh/me
- [ ] sessions/logout/logout-all
- [ ] end-to-end core flow

### M3 — Account security

- [ ] Auth A5–A6
- [ ] email verification
- [ ] forgot/reset/change password
- [ ] email queue və security notifications

### M4 — Advanced authentication

- [ ] Auth A7–A8
- [ ] Google OAuth
- [ ] TOTP/recovery codes

### M5 — Hardening

- [ ] full audit/outbox
- [ ] cache invalidation və distributed rate limit
- [ ] concurrency/security testləri
- [ ] retention jobs və observability

