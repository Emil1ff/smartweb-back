# Permissions modulu

## Məsuliyyət

Permissions sistemdə mövcud modulların və atomik əməliyyat icazələrinin kataloqudur. Permission qərarının endpoint-də tətbiqi guard/policy qatında, permission-ın rola verilməsi isə Roles modulunun service-i ilə aparılır.

## Endpoint scope

```text
GET    /api/{lang}/modules
POST   /api/{lang}/modules
GET    /api/{lang}/modules/{id}
PATCH  /api/{lang}/modules/{id}
POST   /api/{lang}/modules/{id}/activate
POST   /api/{lang}/modules/{id}/deactivate

GET    /api/{lang}/permissions
POST   /api/{lang}/permissions
GET    /api/{lang}/permissions/{id}
PATCH  /api/{lang}/permissions/{id}
POST   /api/{lang}/permissions/{id}/activate
POST   /api/{lang}/permissions/{id}/deactivate
```

Permission-lar:

```text
Modules.View
Modules.Create
Modules.Update
Modules.Activate
Modules.Deactivate
Permissions.View
Permissions.Create
Permissions.Update
Permissions.Activate
Permissions.Deactivate
```

## Folder strukturu

```text
permissions/
├── controllers/
│   ├── modules.controller.ts
│   └── permissions.controller.ts
├── services/
│   ├── modules.service.ts
│   └── permissions.service.ts
├── repositories/
├── dto/
├── mappers/
├── validators/permission-code.validator.ts
├── events/
└── permissions.module.ts
```

## Naming kontraktı

```text
Module code: PascalCase plural domain name
Permission code: {ModuleCode}.{Action}

Users.View
Users.Update
Roles.AssignPermissions
Orders.Cancel
Reports.Export
```

- `code` backend identity-sidir, display `name` deyil.
- Permission code yaradılandan sonra rename edilmir.
- Yeni semantika üçün yeni code yaradılır; köhnə code deprecate/deactivate edilir.
- Action allow-list məcburi deyil; domenə uyğun `Approve`, `Cancel`, `Export` kimi action-lar mümkündür.
- Wildcard permission DB-də yaradılmır. `*` yalnız Root-un virtual nəticəsidir.

## Invariant-lər

- Module və Permission code global unique-dir.
- Permission öz code prefix-i ilə uyğun Module-a aid olmalıdır.
- System module/permission normal CRUD ilə silinmir.
- Permission role-larda istifadə edilirsə hard delete edilmir.
- Deactivate olunmuş permission authorization hesabına daxil edilmir.
- Module deactivate ediləndə alt permission-lar effektiv olaraq deaktiv sayılır.
- Module silinməsi alt permission olduqda `RESTRICT` edilir.
- Permission CRUD yalnız kataloqu dəyişir; Root üçün assignment yaratmır.
- Frontend menyu və button-ları bu kataloqdan qura bilər, amma backend guard əsas təhlükəsizlik qatıdır.

## İş paketləri

### P1 — Module kataloqu

- [x] list/detail və permission grouping
- [x] create/update və optimistic version
- [x] activate/deactivate
- [x] order/icon/presentation validation
- [x] system module code identity protection (code update DTO-da yoxdur)

### P2 — Permission kataloqu

- [x] list/detail, cursor və module grouping
- [x] code/prefix/PascalCase validator
- [x] create və safe display-field update; code/action immutable-dir
- [x] activate/deactivate/deprecation
- [x] role usage count
- [x] system permission identity protection

### P3 — Seed registry

- [x] code-first declarative permission registry
- [x] idempotent module/permission upsert
- [x] registry-dən çıxmış system permission üçün explicit deprecation
- [x] Root assignment yaratmamaq (`*` virtualdır)
- [x] Admin roluna aktiv system permission sync

Registry nümunəsi:

```ts
{
  module: { code: 'Users', name: 'Users' },
  permissions: [
    { code: 'Users.View', action: 'View' },
    { code: 'Users.Update', action: 'Update' },
    { code: 'Users.AssignRole', action: 'AssignRole' },
  ],
}
```

### P4 — Cache, audit və events

- [x] permission/module status dəyişəndə affected user-ləri tapmaq
- [x] 60 saniyəlik authz cache və explicit invalidation
- [x] create/update/activate/deactivate audit
- [x] transactional permission catalog outbox event record-ləri
- [ ] outbox publisher/retry worker
- [x] frontend catalog üçün weak ETag/version

## Kataloq response-u

```json
{
  "id": "module-uuid",
  "code": "Users",
  "name": "Users",
  "icon": "users",
  "order": 10,
  "isActive": true,
  "permissions": [
    {
      "id": "permission-uuid",
      "code": "Users.View",
      "name": "View users",
      "action": "View",
      "group": "User management",
      "isActive": true,
      "isSystem": true
    }
  ]
}
```

Localized display lazımdırsa identity cədvəlində üç sütun saxlamaq əvəzinə translation key və locale catalog yanaşması istifadə olunur.

## Qəbul ssenariləri

- Seed təkrar işləyəndə duplicate yaratmır.
- Yanlış module prefix-li permission rədd edilir.
- System permission hard delete edilmir.
- Deactivate permission normal user-dən dərhal götürülür.
- Eyni anda əlavə edilən yeni permission Root üçün avtomatik işləyir.
- Frontend module catalog order və grouping ilə stabil qaytarılır.

## Testlər

- permission-code validator unit test;
- unique/prefix/system invariant integration test;
- idempotent seed test;
- deactivate + cache invalidation integration test;
- modules/permissions CRUD e2e test.

## Lokal qəbul nəticəsi

2026-07-16 tarixində registry lokal PostgreSQL-də iki dəfə təhlükəsiz işlədilib və
Admin permission sync təsdiqlənib. Real lokal HTTP axınında bunlar keçib:

```text
Admin register/role assignment,
module create/list/update/deactivate/activate,
permission create/list/detail/update/deactivate/activate,
yanlış module prefix-in 400 ilə bloklanması,
catalog ETag header
```

Build uğurludur; ümumi nəticə `10 test suite / 21 test`-dir. Azure deployment
dəyişdirilməyib.
