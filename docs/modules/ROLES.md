# Roles modulu

## Implementasiya statusu (2026-07-16)

- [x] Role list/detail, cursor pagination, filter, userCount ve permissionCount
- [x] Normal role create/update/delete ve activate/deactivate lifecycle
- [x] Normalized name, duplicate mapping ve optimistic `version` lock
- [x] Root virtual `*`, immutable Root ve reserved ROOT adi
- [x] Database partial unique Root ve aktiv default invariantleri
- [x] System/default role mutation qorumalari
- [x] Operator priority escalation qorumasi
- [x] Atomik full-set role-permission `PUT`
- [x] Actor effective-permission delegation ceiling-i və Root explicit bypass
- [x] System və security-administration role-permission qoruması
- [x] Aktiv permission/module yoxlamasi ve grantedBy/grantedAt
- [x] Affected-user authz cache invalidation
- [x] Audit log ve transactional Outbox event
- [x] Paralel last-Root emeliyyatlari ucun transaction advisory lock
- [x] AZ/EN/RU success response-lari

Lokal qebul: Prisma migration, build ve butun test suite-leri ugurla kecib. Outbox publisher/retry worker ayrica platform delivery merhelesinde qalir.

## Məsuliyyət

Roles rol kataloqunu, role lifecycle-ı, Root/default/system invariant-lərini və role-permission set assignment-i idarə edir. İstifadəçiyə rol vermək Users modulunun işidir.

## Endpoint scope

```text
GET    /api/{lang}/roles
POST   /api/{lang}/roles
GET    /api/{lang}/roles/{id}
PATCH  /api/{lang}/roles/{id}
DELETE /api/{lang}/roles/{id}
POST   /api/{lang}/roles/{id}/activate
POST   /api/{lang}/roles/{id}/deactivate
GET    /api/{lang}/roles/{id}/permissions
PUT    /api/{lang}/roles/{id}/permissions
GET    /api/{lang}/roles/{id}/users
```

Permission-lar:

```text
Roles.View
Roles.Create
Roles.Update
Roles.Delete
Roles.Activate
Roles.Deactivate
Roles.AssignPermissions
Roles.ViewUsers
```

## Folder strukturu

```text
roles/
├── controllers/roles.controller.ts
├── services/
│   ├── roles.service.ts
│   └── role-permissions.service.ts
├── repositories/
├── dto/
├── mappers/
├── policies/role-priority.policy.ts
├── events/
└── roles.module.ts
```

## Root qaydası

```text
normalizedName = ROOT
isRoot = true
isSystem = true
effectivePermissions = ["*"]
RolePermissions rows = 0
```

- Root normal CRUD ilə yaradıla bilməz.
- Root silinə, deactivate edilə və identity/security sahələri dəyişdirilə bilməz.
- Root-a permission assign/unassign endpoint-i `ROLE_ROOT_IMMUTABLE` qaytarır.
- Bazada yalnız bir Root role olur; partial unique index bunu qoruyur.
- Yeni permission yaradılan kimi Root onu assignment olmadan əldə edir.

## Digər invariant-lər

- `normalizedName` unique və dəyişiklik zamanı server tərəfindən hesablanır.
- Client `isRoot`, `isSystem`, `isDefault` yaza bilməz.
- Yalnız bir aktiv default role olur.
- Default role deactivate/delete edilməzdən əvvəl başqa default atomik təyin edilməlidir.
- System role silinmir; icazəli presentation field-ləri ayrıca allow-list ilə update edilir.
- İstifadəçisi olan normal rol hard delete edilmir; deactivate edilir və ya əvvəlcə migration planı tələb olunur.
- Operator öz maximum priority-sinə bərabər/yüksək rolu yarada və idarə edə bilməz.
- Root xaric operator rola yalnız öz aktiv rollarından, aktiv permission və aktiv module-dan gələn effektiv
  permission-ları verə bilər. Yoxlama replacement transaction-ının içində aparılır.
- Root xaric operator system role-un permission set-ini və `Roles.*`, `Permissions.*`, `Modules.*` və
  `Users.AssignRole` permission-u daşıyan security-administration rolunu dəyişə bilməz.
- Priority dəyişməsi privilege escalation kimi audit olunur.
- Role deactivate ediləndə assignment audit üçün qala bilər, amma effektiv authz-yə daxil edilmir.

## İş paketləri

### R1 — Role read modeli

- [ ] list/detail
- [ ] cursor pagination/filter/sort
- [ ] userCount və permissionCount
- [ ] Root effective permission mapper
- [ ] localized display fields

### R2 — Normal role CRUD

- [ ] create və normalization
- [ ] safe update allow-list
- [ ] activate/deactivate
- [ ] delete/deprecation siyasəti
- [ ] unique conflict mapping
- [ ] optimistic concurrency version

### R3 — Root/default/system qoruması

- [ ] partial unique migration
- [ ] Root mutation policy
- [ ] default-role transition transaction
- [ ] system role field allow-list
- [ ] bypass edilə bilməyən service invariant testləri

### R4 — RolePermission assignment

- [ ] permission set read
- [ ] atomic full-set `PUT`
- [ ] permission active/existence validation
- [ ] Root assignment block
- [ ] grantedBy/grantedAt
- [ ] role version update
- [ ] affected-user cache invalidation

### R5 — Audit və events

- [ ] create/update/deactivate audit
- [ ] before/after redacted snapshot
- [ ] `iam.role.permissions_changed.v1`
- [ ] correlation/actor/reason

## Qəbul ssenariləri

- Normal role yaradılır, permission set verilir və user assignment üçün görünür.
- Duplicate normalized name `409 ROLE_NAME_EXISTS` qaytarır.
- Root update/delete/deactivate/permission mutation cəhdlərinin hamısı bloklanır.
- Default rolu boş qoyan transition bloklanır.
- Operator özündən yüksək priority rolunu dəyişə bilmir.
- Operator özündə olmayan permission-u ötürə bilmir; Root bu ceiling-dən explicit istisnadır.
- System və security-administration role permission mutation-u Root xaric actor üçün bloklanır.
- Permission set dəyişəndə həmin rola sahib user-in növbəti request-i yeni authorization görür.

## Testlər

- normalization/priority/Root policy unit test;
- Root/default partial unique integration test;
- permission replacement transaction test;
- concurrent default/Root mutation test;
- role CRUD və permission assignment e2e test.
