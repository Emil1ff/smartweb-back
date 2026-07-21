# Users modulu

## Core implementasiya statusu (2026-07-17)

- [x] Safe list/detail, filter, allow-list sort ve cursor pagination
- [x] Profile, settings ve notification preferences self-service
- [x] Admin create/update ve lifecycle emeliyyatlari
- [x] Soft delete/restore ve session/token invalidation
- [x] Atomik full-set user-role assignment ve priority policy
- [x] Paralel last-Root emeliyyatlari ucun PostgreSQL transaction advisory lock
- [x] Aktiv Root hesabinda inactive, deleted ve locked user-lerin xaric edilmesi
- [x] Authz cache invalidation
- [x] User create/update/lifecycle/roles transactional Outbox event-leri
- [x] Audit before/after role snapshot-i

Lokal qebulda allow-list sort, user create, role replacement, lock, unlock ve soft-delete real HTTP ile kecib. Outbox event-leri PostgreSQL-de tesdiqlenib, test datasi sonra temizlenib. Invite workflow, Files-service avatar reference ve U5 identity workflow-lari core-dan sonrakı ayrica paketlerdir.

## Məsuliyyət

Users istifadəçinin identity məlumatını, profilini, settings/notification seçimlərini, lifecycle statusunu və user-role assignment-i idarə edir. Credential/token yaratmır.

## Endpoint scope

```text
GET    /api/{lang}/users
POST   /api/{lang}/users
GET    /api/{lang}/users/{id}
PATCH  /api/{lang}/users/{id}
DELETE /api/{lang}/users/{id}
POST   /api/{lang}/users/{id}/restore
POST   /api/{lang}/users/{id}/activate
POST   /api/{lang}/users/{id}/deactivate
POST   /api/{lang}/users/{id}/lock
POST   /api/{lang}/users/{id}/unlock
GET    /api/{lang}/users/{id}/roles
PUT    /api/{lang}/users/{id}/roles
GET    /api/{lang}/users/me/profile
PATCH  /api/{lang}/users/me/profile
GET    /api/{lang}/users/me/settings
PATCH  /api/{lang}/users/me/settings
GET    /api/{lang}/users/me/notification-preferences
PATCH  /api/{lang}/users/me/notification-preferences
```

Admin endpoint permission-ları:

```text
Users.View
Users.Create
Users.Update
Users.Delete
Users.Restore
Users.Activate
Users.Deactivate
Users.Lock
Users.Unlock
Users.AssignRole
Users.Export
```

Öz profile/settings endpoint-ləri ownership əsasında işləyir və admin permission tələb etmir.

## Folder strukturu

```text
users/
├── controllers/
│   ├── users.controller.ts
│   └── my-profile.controller.ts
├── services/
│   ├── users.service.ts
│   ├── user-lifecycle.service.ts
│   ├── user-roles.service.ts
│   └── user-settings.service.ts
├── repositories/
├── dto/
├── mappers/
├── policies/
├── events/
└── users.module.ts
```

## Biznes invariant-ləri

- Email və username global case-insensitive unique-dir.
- Admin user yaradanda temporary password və ya invite workflow istifadə edilir; password response/log-a çıxmır.
- User soft-delete olunur; audit və cross-service identity pozulmur.
- User özünü silə, deactivate edə, lock edə və ya öz role set-ini dəyişə bilməz.
- Root yalnız başqa Root tərəfindən idarə edilə bilər.
- Son aktiv Root deactivate, delete, lock və ya Root-dan unassign edilə bilməz.
- Operator öz maksimum priority-sinə bərabər/yüksək user-i idarə edə bilməz; Root istisnadır.
- Email dəyişmə sadə `PATCH` deyil; yeni email verification workflow tələb edir.
- `securityStamp` və `tokenVersion` yalnız security mutation service-ləri ilə dəyişir.
- Response heç vaxt password hash, token, 2FA secret və daxili security field qaytarmır.

## İş paketləri

### U1 — Read modeli

- [x] list/detail service query-ləri
- [x] UUID cursor pagination və allow-list filter
- [x] safe User view mapper
- [x] `Users.View` permission
- [x] soft-deleted visibility siyasəti
- [x] allow-list sort (`id`, `createdAt`, `username`; `asc`/`desc`)

Qəbul: list/detail sensitive sahə sızdırmır və filter/sort injection qəbul etmir.

### U2 — Profile və settings

- [x] profile get/update
- [x] language/theme/timezone/date/currency validation
- [x] notification preferences
- [ ] avatar Files-service reference siyasəti
- [x] JWT ownership əsasında yalnız self endpoint-ləri

Qəbul: AZ/EN/RU settings response-u və ownership e2e test olunur.

### U3 — Admin lifecycle

- [x] admin create (temporary password body-də qəbul edilir, response/log-a çıxmır)
- [ ] ayrıca invite workflow
- [x] safe update; email bu endpoint-lə dəyişmir
- [x] activate/deactivate
- [x] temporary/permanent lock və unlock
- [x] soft delete və inactive restore
- [x] token/session invalidation
- [x] audit action/reason
- [x] transactional outbox events

Qəbul: deaktiv/silinmiş user login və refresh edə bilmir; restore unique invariant-i pozmur.

### U4 — UserRole assignment

- [x] role set read
- [x] atomic full-set `PUT`
- [x] role existence validation
- [x] role active validation
- [x] operator priority policy
- [x] self-escalation qoruması
- [x] son aktiv Root üçün invariant yoxlaması
- [x] paralel last-Root transaction/advisory lock
- [x] authz cache invalidation
- [x] `iam.user.roles_changed.v1`

Qəbul: normal admin özündən güclü rol verə bilmir; Root verə bilir; son Root invariant-i paralel request-də də qorunur.

### U5 — Claims və gələcək identity dəyişmə

- [ ] UserClaims read/write siyasəti
- [ ] verified email change workflow
- [ ] verified phone change workflow
- [ ] account merge üçün ayrıca təhlükəsizlik dizaynı

Bu paket core buraxılış üçün məcburi deyil; yarımçıq account merge implementasiya edilmir.

## Lokal qəbul nəticəsi

2026-07-16 tarixində yalnız lokal PostgreSQL/Redis/API üzərində aşağıdakı real HTTP
axınları yoxlanılıb və hamısı uğurla keçib:

```text
register, self profile, self settings, notification preferences,
admin create, list, update, lock, unlock, deactivate, activate,
roles GET, roles PUT, soft delete, restore
```

Build uğurludur; ümumi nəticə `8 test suite / 17 test`-dir. Azure deployment bu
mərhələdə dəyişdirilməyib.

## Audit action-ları

```text
USER_CREATED
USER_UPDATED
USER_ACTIVATED
USER_DEACTIVATED
USER_LOCKED
USER_UNLOCKED
USER_DELETED
USER_RESTORED
USER_PROFILE_UPDATED
USER_SETTINGS_UPDATED
USER_ROLES_REPLACED
```

## Testlər

- mapper redaction unit test;
- priority və ownership policy unit test;
- unique/soft-delete integration test;
- concurrent last-Root integration test;
- CRUD/lifecycle/user-role e2e test;
- AZ/EN/RU response və error testləri.
