# Smart IAM — Auth və authorization sənədi

Bu sənəd SmartWeb-in Auth/IAM modulunun implementasiya kontraktıdır. Məqsəd yalnız login sistemi deyil; istifadəçi, rol, permission, session və audit idarəsini başqa servislərin də istifadə edə biləcəyi müstəqil və genişlənə bilən formada qurmaqdır.

## 1. Əsas qərarlar

- API bazası: `/api/{lang}`. Dəstəklənən dillər `az`, `en`, `ru`-dur.
- Alternativ olaraq `Accept-Language` qəbul edilə bilər, amma URL-dəki `lang` daha yüksək prioritet daşıyır.
- Access token qısaömürlü JWT, refresh token isə yalnız hash formasında DB-də saxlanılır.
- Hər login ayrıca `Session`, hər fiziki cihaz isə təkrarlanmayan `Device` yaradır.
- İstifadəçi bir neçə rola, rol bir neçə permission-a sahib ola bilər.
- Endpoint permission tələb edirsə istifadəçinin bütün rollarından gələn permission-lar birləşdirilir.
- `Root` sistem roludur və virtual `*` permission-a sahibdir. Root üçün `RolePermissions` doldurulmur.
- Root rolu silinə, adı və sistem xüsusiyyətləri dəyişdirilə bilməz. Root-dan `isRoot`, `isSystem` götürülə bilməz.
- Bazada yalnız bir `isRoot = true` rol ola bilər. Bu qayda partial unique index və service transaction ilə qorunur.
- Son Root istifadəçisindən Root rolu götürülə və son Root istifadəçisi deaktiv/silinən vəziyyətə gətirilə bilməz.
- Sistem rolları və permission-ları hard delete edilmir. İstifadəçilərdə soft delete tətbiq olunur.
- Role/permission dəyişiklikləri növbəti request-də qüvvəyə minir; guard authorization məlumatını DB/cache-dən yenidən oxuyur.
- Bütün təhlükəsizlik əməliyyatları `AuditLog`, bütün login cəhdləri `LoginHistory` cədvəlinə yazılır.

## 2. Folder strukturu

```text
src/
├── common/
│   ├── constants/
│   ├── decorators/          # @Public, @CurrentUser, @Permissions, @Roles, @RootOnly
│   ├── enums/
│   ├── exceptions/
│   ├── filters/             # vahid HTTP error response
│   ├── guards/              # JWT, role, permission, root
│   ├── interceptors/        # vahid success response
│   ├── interfaces/
│   ├── pipes/
│   └── utils/
├── config/
│   ├── app.config.ts
│   ├── database.config.ts
│   ├── google.config.ts
│   ├── jwt.config.ts
│   ├── mail.config.ts
│   ├── queue.config.ts
│   └── redis.config.ts
├── database/
│   ├── prisma.module.ts
│   ├── prisma.service.ts
│   └── seed/
├── locales/
│   ├── az/{auth,roles,permissions,validation,common}.json
│   ├── en/{auth,roles,permissions,validation,common}.json
│   └── ru/{auth,roles,permissions,validation,common}.json
└── modules/
    ├── auth/
    │   ├── controllers/
    │   │   ├── auth.controller.ts
    │   │   ├── oauth.controller.ts
    │   │   ├── sessions.controller.ts
    │   │   └── two-factor.controller.ts
    │   ├── services/
    │   │   ├── auth.service.ts
    │   │   ├── token.service.ts
    │   │   ├── email-verification.service.ts
    │   │   ├── password-reset.service.ts
    │   │   ├── oauth.service.ts
    │   │   └── two-factor.service.ts
    │   ├── repositories/
    │   ├── dto/{register,login,token,email,password,session,two-factor}/
    │   ├── strategies/{jwt,google}.strategy.ts
    │   ├── events/
    │   ├── listeners/
    │   ├── interfaces/
    │   └── auth.module.ts
    ├── users/
    ├── roles/
    ├── permissions/
    ├── sessions/
    ├── audit/
    ├── mail/
    └── notifications/
```

Auth böyük görünsə də controller yalnız HTTP kontraktını, service biznes qaydasını, repository isə Prisma sorğularını daşıyır. Rollar və permission-lar ayrıca modul qalır; Auth onları istifadə edir, öz daxilində təkrarlamır.

## 3. Standart response

Uğurlu cavab:

```json
{
  "success": true,
  "message": "Giriş uğurla tamamlandı.",
  "data": {},
  "meta": null
}
```

Xəta cavabı:

```json
{
  "success": false,
  "statusCode": 401,
  "message": "Email və ya şifrə yanlışdır.",
  "errors": [],
  "path": "/api/az/auth/login",
  "timestamp": "2026-07-14T20:00:00.000Z"
}
```

Production response yalnız seçilmiş dildə `message` qaytarır. Eyni cavabda `az/en/ru` mesajlarının hamısının qaytarılması nəzərdə tutulmur.

## 4. Authentication endpoint-ləri

### `POST /api/{lang}/auth/register`

Yeni istifadəçi yaradır, default rolu təyin edir, email verification token-i yaradıb queue vasitəsilə email göndərir. Eyni email/username üçün generic conflict qaytarılır.

```json
{
  "username": "ali",
  "email": "ali@example.com",
  "password": "StrongPass123!",
  "phoneNumber": "+994501234567",
  "firstName": "Ali",
  "lastName": "Məmmədov"
}
```

Qaydalar: email lowercase edilir, username normalize olunur, parol hash-lənir, istifadəçi avtomatik `Customer` default rolunu alır. Email təsdiqlənməyən istifadəçiyə tətbiq siyasətindən asılı olaraq məhdud access token verilə bilər, amma email tələb edən endpoint-lər bağlanır.

### `POST /api/{lang}/auth/login`

```json
{
  "identifier": "ali@example.com",
  "password": "StrongPass123!",
  "device": {
    "fingerprint": "stable-browser-fingerprint",
    "model": null,
    "vendor": null,
    "platform": "Windows"
  }
}
```

Uğurlu cavab `accessToken`, birdəfəlik göstərilən `refreshToken`, `expiresIn`, `sessionId` və user summary qaytarır. 2FA aktivdirsə token əvəzinə qısaömürlü `challengeToken` və `requiresTwoFactor: true` qaytarılır.

### `POST /api/{lang}/auth/refresh`

```json
{ "refreshToken": "raw-refresh-token" }
```

Refresh token rotation məcburidir: köhnə token revoke edilir, eyni session üçün yeni refresh token yaradılır. Revoke olunmuş token-in yenidən istifadəsi token ailəsini/session-u bağlayır.

### `GET /api/{lang}/auth/google`

Google OAuth consent səhifəsinə redirect edir. Callback backend tərəfindən idarə olunur:

`GET /api/{lang}/auth/google/callback`

Google hesabı mövcud local istifadəçi ilə yalnız verified email əsasında təhlükəsiz link edilir. Callback nəticəsi frontend-ə qısaömürlü, birdəfəlik handoff ticket ilə ötürülür. 2FA aktivdirsə handoff exchange token/session əvəzinə password login ilə eyni `challengeToken` contract-ını qaytarır; session və login history yalnız uğurlu 2FA verification-dan sonra yaranır.

### `POST /api/{lang}/auth/verify-email/request`

```json
{ "email": "ali@example.com" }
```

Email-in mövcud olub-olmamasını açıqlamayan generic cavab qaytarır. Köhnə istifadə olunmamış token-lər ləğv olunur, rate limit tətbiq edilir.

### `POST /api/{lang}/auth/verify-email/confirm`

```json
{ "token": "raw-verification-token" }
```

Token hash ilə tapılır, expiry/usedAt yoxlanılır və transaction daxilində `emailVerified=true` edilir.

### `POST /api/{lang}/auth/forgot-password`

```json
{ "email": "ali@example.com" }
```

Həmişə generic success cavabı verir. Token yalnız hash formasında saxlanılır və qısaömürlüdür.

### `POST /api/{lang}/auth/reset-password`

```json
{
  "token": "raw-reset-token",
  "newPassword": "NewStrongPass123!",
  "confirmPassword": "NewStrongPass123!"
}
```

Parol dəyişdirildikdən sonra bütün refresh token-lər və session-lar revoke edilir, hadisə audit-ə yazılır.

### `POST /api/{lang}/auth/logout`

Cari access token-dən user/session müəyyən edilir; request body-də refresh token qəbul edilə bilər. Yalnız cari session və ona aid refresh token revoke olunur.

### `POST /api/{lang}/auth/logout-all`

İstifadəçinin bütün aktiv session və refresh token-lərini revoke edir. `exceptCurrent: true` verilərsə cari session saxlanıla bilər.

### `GET /api/{lang}/auth/sessions`

Aktiv session-ları device, browser, OS, IP, location, `lastActivity`, `isCurrent` ilə qaytarır. Raw token heç vaxt response-a daxil edilmir.

### `DELETE /api/{lang}/auth/sessions/{id}`

Yalnız token sahibinin seçilmiş session-unu revoke edir. Başqa istifadəçinin session ID-si üçün məlumat sızdırmayan `404` qaytarılır. Cari session silinərsə cari token də etibarsız olur.

### `GET /api/{lang}/auth/me`

Profil, settings, roles və effektiv permission-ları qaytarır. Root üçün:

```json
{
  "roles": ["ROOT"],
  "permissions": ["*"]
}
```

### `GET /api/{lang}/auth/audit`

Cari istifadəçinin öz auth hadisələrini pagination ilə qaytarır. Başqa istifadəçilərin audit məlumatı üçün ayrıca `Audit.View` permission-u olan admin endpoint-i istifadə edilir.

## 5. 2FA endpoint-ləri

- `POST /api/{lang}/auth/2fa/setup` — encrypted TOTP secret, `otpauth` URI və QR qaytarır; hələ aktiv etmir.
- `POST /api/{lang}/auth/2fa/enable` — TOTP kodunu yoxlayır, 2FA-nı aktiv edir və birdəfəlik recovery code-lar qaytarır.
- `POST /api/{lang}/auth/2fa/disable` — parol + TOTP/recovery code tələb edir və mövcud recovery code-ları etibarsız edir.
- `POST /api/{lang}/auth/2fa/login-verify` — login zamanı verilmiş `challengeToken` ilə TOTP və ya recovery code yoxlayıb token/session yaradır.

Secret plain text saxlanmır; server encryption key ilə şifrələnir. Recovery code-lar yalnız hash formasında saxlanılır və hər biri bir dəfə işləyir.

## 6. Role və permission biznes məntiqi

Əsas permission kodları:

```text
Roles.View       Roles.Create       Roles.Update       Roles.Delete
Roles.Assign     Roles.Unassign
Permissions.View Permissions.Create Permissions.Update Permissions.Delete
Permissions.Assign
Users.View       Users.Update       Users.Delete       Users.AssignRole
Sessions.View    Sessions.Revoke
Audit.View
```

İdarəetmə axını:

1. `POST /api/{lang}/roles` ilə rol yaradılır.
2. `PUT /api/{lang}/roles/{roleId}/permissions` ilə permission set atomik şəkildə təyin olunur.
3. `PUT /api/{lang}/users/{userId}/roles` ilə istifadəçinin role set-i atomik dəyişdirilir.
4. JWT guard user-i tanıyır; permission guard rollardan effektiv permission-ları hesablayır.
5. User Root-dursa permission sorğusu edilmədən `*` kimi allow edilir.

Tövsiyə edilən endpoint-lər:

```text
GET    /api/{lang}/modules
GET    /api/{lang}/permissions
POST   /api/{lang}/permissions
PATCH  /api/{lang}/permissions/{id}
DELETE /api/{lang}/permissions/{id}

GET    /api/{lang}/roles
POST   /api/{lang}/roles
GET    /api/{lang}/roles/{id}
PATCH  /api/{lang}/roles/{id}
DELETE /api/{lang}/roles/{id}
PUT    /api/{lang}/roles/{id}/permissions

GET    /api/{lang}/users/{id}/roles
PUT    /api/{lang}/users/{id}/roles
```

`PUT` endpoint-ləri tam set qəbul edir və transaction ilə işləyir; duplicate assignment yaratmır. Rol silinməzdən əvvəl onun sistem/Root olmadığı yoxlanılır. İstifadəçiyə rol təyin edən operator özündə olmayan və ya öz prioritetindən yüksək rolu verə bilməz; Root bu qaydadan istisnadır.

Role permission set-i dəyişdiriləndə eyni delegation qaydası permission səviyyəsində də tətbiq olunur:
Root xaric actor yalnız aktiv rollarından gələn, permission-u və module-u aktiv olan permission-ları ötürə
bilər. Root bu ceiling-dən explicit istisnadır. Root xaric actor system role-u və ya `Roles.*`,
`Permissions.*`, `Modules.*`, `Users.AssignRole` permission-larından hər hansı birini daşıyan
security-administration role-unu dəyişə bilməz.

## 7. Təhlükəsizlik tələbləri

- Password: Argon2id və ya bcrypt cost 12+, minimum 12 simvol siyasəti.
- Verification/reset/refresh token: CSPRNG ilə yaradılır, DB-də SHA-256 hash saxlanılır.
- Access JWT: `sub`, `jti`, `sessionId`, `type=access`, qısa expiry; secret production-da məcburidir.
- Login, register, verification və password reset endpoint-lərinə Redis əsaslı rate limit.
- Cookie istifadə edilərsə refresh token `HttpOnly`, `Secure`, `SameSite` ilə verilir və CSRF qorunur.
- IP/location risk siqnalıdır, təkbaşına autentifikasiya faktoru deyil.
- Audit log dəyişdirilməzdir; normal CRUD ilə update/delete olunmur.
- Swagger production-da konfiqurasiya ilə bağlana və ya qoruna bilər.

## 8. İcra mərhələləri

### Mərhələ 1 — Kontrakt və foundation

- Yuxarıdakı folder strukturuna refactor.
- `/api/{lang}` route və vahid localized response/error formatı.
- Prisma schema constraint/index-ləri, migration və idempotent seed.
- Root, Admin, Customer rolları; Modules və ilkin Permissions seed-i.
- JWT/permission/root guard-ları və config validation.

Qəbul şərti: tətbiq boş DB üzərində migration + seed-dən sonra qalxır, Root yalnız bir dəfə yaranır və dəyişdirilə bilmir.

### Mərhələ 2 — Əsas Auth

- Register, login, refresh rotation, me, logout, logout-all.
- Device və session lifecycle.
- LoginHistory və AuditLog.
- Unit, integration və e2e testləri.

Qəbul şərti: iki cihazla login, seçilmiş session logout və bütün session-lardan logout e2e testlərlə işləyir.

### Mərhələ 3 — Email və password recovery

- Verify email request/confirm.
- Forgot/reset password.
- BullMQ mail queue, template-lər və retry siyasəti.
- Enumeration qoruması və rate limit.

Qəbul şərti: token expiry, replay, resend və reset-dən sonra session revocation testləri keçir.

### Mərhələ 4 — IAM idarəetməsi

- Module, Permission, Role CRUD.
- RolePermission və UserRole assignment.
- Root invariant-ləri və priority qaydaları.
- Admin audit endpoint-ləri.

Qəbul şərti: yeni permission Root-a avtomatik çatır, normal rol isə yalnız assignment-dən sonra onu əldə edir; Root update/delete cəhdləri bloklanır.

### Mərhələ 5 — Google OAuth və 2FA

- Google login/linking/callback.
- TOTP setup/enable/disable/login verify.
- Recovery code lifecycle.

Qəbul şərti: local və Google account linking, 2FA challenge və recovery-code replay ssenariləri e2e testlərlə keçir.

### Mərhələ 6 — Production hardening

- Redis cache invalidation, distributed rate limit, token reuse detection.
- Mail/RabbitMQ event-ləri, observability, Pino redaction.
- Backup/restore, secret rotation, load və security testləri.
- OpenAPI sənədinin request/response nümunələri ilə tamamlanması.

## 9. Definition of Done

Endpoint yalnız controller mövcud olduqda tamamlanmış sayılmır. Prisma migration, seed, localized AZ/EN/RU mesajlar, authorization qaydası, audit yazısı, Swagger schema, unit/integration/e2e test və təhlükəsizlik edge-case-ləri birlikdə tamamlanmalıdır.

## 10. Sistem sərhədi və məsuliyyətlər

Smart IAM aşağıdakılara cavabdehdir:

- istifadəçinin unikal identity-si və credential-ları;
- email/telefon verification status-u;
- local və external provider login-ləri;
- access/refresh token və session lifecycle;
- role, permission, claim və authorization qərarı;
- 2FA və recovery code lifecycle;
- auth təhlükəsizlik hadisələri və audit izi;
- istifadəçinin əsas profil, dil və təhlükəsizlik seçimləri.

Smart IAM aşağıdakı biznes məlumatlarını saxlamır:

- sifariş, ödəniş, anbar, CRM və digər domen məlumatları;
- başqa servislərin daxili authorization qaydaları;
- notification və email-in çatdırılma tarixçəsinin tam biznes modeli;
- faylın özü. Avatar üçün yalnız Files servisinin verdiyi stabil identifier/URL saxlanılır.

Başqa servis Auth DB-yə birbaşa qoşulmur. Identity məlumatı HTTP/gRPC API və domain event-lərlə paylaşılır. Başqa servisdə `userId` xarici identifier kimi saxlanılır, foreign key ilə Auth DB-yə bağlanmır.

### İlkin scope qərarı

İlk versiya single-tenant olacaq. Schema gələcək multi-tenant keçidinə mane olmamalıdır, amma indidən bütün cədvəllərə formal `tenantId` əlavə edilməyəcək. Multi-tenant aktiv ediləndə `Tenant`, `Membership`, tenant-scoped role/permission və composite unique constraint-lər ayrıca migration ilə əlavə ediləcək. Bu qərar tenant davranışının yarımçıq implementasiya edilməsinin qarşısını alır.

## 11. Domain modeli və invariant-lər

### User

User identity-nin əsas aggregate root-udur.

- `email` canonical lowercase formada saxlanılır; göstərilmə forması ayrıca tələb olunarsa profile-da saxlanılır.
- `username` trim edilir və `normalizedUsername` ilə case-insensitive unique qorunur.
- Soft-delete olunmuş email/username-in yenidən istifadəsi ilkin versiyada qadağandır. Account restore təhlükəsiz və auditli olur.
- `passwordHash = null` yalnız external-provider-only hesab üçün mümkündür.
- `isActive=false` bütün yeni login, refresh və authorization sorğularını bloklayır.
- `isLocked=true` + gələcək `lockoutEnd` müvəqqəti lock, `lockoutEnd=null` admin lock deməkdir.
- `securityStamp` parol, 2FA və kritik security dəyişikliklərində yenilənir. Token-dəki stamp fərqlidirsə token etibarsızdır.
- `tokenVersion` logout-all və credential compromise zamanı artırılır. Köhnə versiyalı access token-lər dərhal bloklanır.

### Role

- `normalizedName` uppercase və unique-dir.
- `isRoot=true` yalnız `ROOT` sistem rolunda mümkündür.
- `isDefault=true` yalnız bir aktiv rol üçün mümkündür.
- `priority` böyük olduqca rol daha güclüdür.
- Operator yalnız öz maksimum role priority-sindən aşağı rolu idarə edə bilər. Root istisnadır.
- `isSystem=true` rolun silinməsini və identity sahələrinin dəyişməsini bloklayır; göstərilən ad və rəng kimi təqdimat sahələri ayrıca siyasətlə dəyişə bilər.
- Role silinməsi hard delete əvəzinə `isActive=false`/soft delete ilə planlanır ki, audit əlaqəsi itməsin.

### Permission və Module

- Permission code formatı `Module.Action`-dır: `Users.View`, `Orders.Cancel`.
- `code` dəyişməz identity-dir. Ad/təsvir localization key ilə təqdim olunur.
- `Module.code` və `Permission.code` global unique-dir.
- Permission silinməsi mövcud endpoint-lərin authorization davranışını dəyişdirdiyinə görə yalnız istifadə olunmadıqda mümkündür; əks halda disable edilir.
- Backend authorization yalnız permission code-a əsaslanır. Frontend-in menyunu gizlətməsi təhlükəsizlik nəzarəti sayılmır.
- Bir endpoint bir neçə permission tələb etdikdə default məntiq `ALL`-dır. `ANY` lazım olduqda ayrıca decorator seçimi açıq göstərilir.

### Session və RefreshToken

- Hər session bir login kontekstidir və eyni anda yalnız bir aktiv refresh token başlığına sahibdir.
- Rotation zamanı köhnə token `replacedByTokenId` ilə yenisinə bağlanır.
- Token ailəsinin identifier-i `familyId`-dir. Revoke edilmiş token reuse edilərsə bütün family və session revoke olunur.
- Session `ACTIVE`, `REVOKED`, `EXPIRED` effektiv vəziyyətlərindən birindədir. `isCurrent` DB sahəsi deyil; cari access token-in `sessionId`-si ilə response zamanı hesablanır.
- `lastActivity` hər request-də DB-yə yazılmır; throttled update və ya Redis buffer vasitəsilə müəyyən intervalda yenilənir.
- Device fingerprint authentication faktoru deyil. O yalnız device grouping və risk siqnalıdır.

### Verification və reset token-ləri

- Bir istifadəçi və məqsəd üçün eyni anda yalnız son aktiv token keçərlidir.
- Raw token yalnız email linkində mövcuddur; log, audit və DB-yə yazılmır.
- Token purpose ayrıca saxlanılır və bir purpose üçün yaradılan token başqa axında işləyə bilməz.
- İstifadə olunmuş, expired və superseded token eyni generic invalid response qaytarır.

## 12. Database constraint və indeks planı

Prisma modelindən əlavə database migration səviyyəsində aşağıdakılar qorunacaq:

```text
UNIQUE lower(users.email)
UNIQUE lower(users.username)
UNIQUE roles(normalized_name)
UNIQUE permissions(code)
UNIQUE modules(code)
UNIQUE oauth_providers(provider, provider_user_id)
UNIQUE user_roles(user_id, role_id)
UNIQUE role_permissions(role_id, permission_id)
UNIQUE devices(fingerprint) WHERE fingerprint IS NOT NULL
UNIQUE roles(is_root) WHERE is_root = true
UNIQUE roles(is_default) WHERE is_default = true AND deleted_at IS NULL
```

Əsas indekslər:

```text
users(email), users(username), users(deleted_at, is_active)
sessions(user_id, revoked_at, expires_at)
refresh_tokens(token_hash), refresh_tokens(user_id, family_id)
login_histories(user_id, created_at DESC)
audit_logs(user_id, created_at DESC)
audit_logs(resource, resource_id, created_at DESC)
email_verification_tokens(user_id, expires_at)
password_reset_tokens(user_id, expires_at)
```

Referential action qaydaları:

- User soft delete edilir; audit log `SET NULL` ilə qorunur.
- UserRole və RolePermission join-ləri aggregate silindikdə `CASCADE` ola bilər.
- Module permission-a malikdirsə `RESTRICT` tətbiq olunur.
- Session silinmir; retention müddətindən sonra ayrıca cleanup job arxivləyir/purge edir.
- Audit log və login history normal foreign-key cascade ilə silinmir.

Migration-lar production-da `prisma migrate deploy` ilə işləyir. Container startup zamanı `prisma db push` istifadə edilmir.

## 13. Token kontraktı

### Access token claim-ləri

```json
{
  "iss": "smart-iam",
  "aud": ["smart-web"],
  "sub": "user-uuid",
  "jti": "token-uuid",
  "sid": "session-uuid",
  "ver": 3,
  "sst": "security-stamp-digest",
  "type": "access",
  "iat": 1784060000,
  "exp": 1784060900
}
```

Rol və bütün permission-lar JWT-yə doldurulmur. Bunun səbəbi token ölçüsü, gecikmiş revoke və permission dəyişikliklərinin köhnə token-də qalmasıdır. Authorization context Redis-də qısa TTL ilə saxlanılır və DB source of truth olaraq qalır. Root status-u da yalnız DB/cache context-dən müəyyən edilir; client-in göndərdiyi claim-ə kor-koranə etibar edilmir.

### Token müddətləri

- Access token: default 15 dəqiqə.
- Refresh token: default 30 gün; remember-me siyasəti ayrıca konfiqurasiya olunur.
- Email verification: default 24 saat.
- Password reset: default 30 dəqiqə.
- 2FA login ticket: default 5 dəqiqə və yalnız bir dəfə istifadə olunur.

Müddətlər config ilə dəyişir, amma kod daxilində fərqli yerlərdə hardcode edilmir.

### Key rotation

Production üçün asymmetric `RS256`/`ES256` üstün tutulur. JWT header-də `kid` olur, aktiv və əvvəlki public key-lər verification üçün saxlanılır. Secret/key heç vaxt repo, Swagger nümunəsi və log-a daxil edilmir.

## 14. Authentication state machine-ləri

### Login

```text
credentials submitted
  → generic user lookup
  → active/lock status check
  → password verification
  → failed: counter + LoginHistory + generic 401
  → success: counter reset + risk evaluation
      → 2FA enabled: short-lived 2FA ticket
      → 2FA disabled: Device upsert → Session → token pair
  → LoginHistory + AuditLog
```

Login failure səbəbi daxili log-da dəqiq, client response-da generic olur. Bu user enumeration və account-state sızmasının qarşısını alır.

### Refresh rotation

```text
raw refresh token
  → hash lookup
  → expiry/revocation/session/user checks
  → transaction lock
  → old token revoke
  → new token create in same family
  → session head update
  → new access + refresh response
```

Eyni refresh token ilə paralel iki request gəldikdə yalnız biri uğurlu olur. Digəri reuse kimi qiymətləndirilib session-u təhlükəsiz bağlaya bilər; frontend refresh request-lərini single-flight etməlidir.

### Password reset

```text
forgot request → generic 202 → token hash → queued email
confirm token → password policy → transaction
  → token used
  → passwordHash update
  → securityStamp/tokenVersion update
  → all sessions and refresh families revoke
  → audit + security notification
```

### Account lifecycle

```text
PENDING_EMAIL → ACTIVE → LOCKED / DISABLED → ACTIVE
ACTIVE → SOFT_DELETED → RESTORED
```

Soft-deleted, disabled və permanently locked account login/refresh edə bilməz. Restore yalnız səlahiyyətli admin tərəfindən audit səbəbi ilə edilir.

## 15. Endpoint authorization matrisi

| Endpoint qrupu        | Public | Authenticated | Permission      | Qeyd                            |
| --------------------- | -----: | ------------: | --------------- | ------------------------------- |
| Register/Login/Google |   bəli |          xeyr | yoxdur          | rate limited                    |
| Verify/Forgot/Reset   |   bəli |          xeyr | yoxdur          | generic response                |
| Refresh               |  token |          xeyr | yoxdur          | refresh credential tələb edir   |
| Logout/Logout-all/Me  |   xeyr |          bəli | yoxdur          | öz hesabı                       |
| Öz session-ları       |   xeyr |          bəli | yoxdur          | ownership check                 |
| Öz auth audit-i       |   xeyr |          bəli | yoxdur          | yalnız təhlükəsizlik hadisələri |
| Users idarəsi         |   xeyr |          bəli | `Users.*`       | priority qaydası                |
| Roles idarəsi         |   xeyr |          bəli | `Roles.*`       | Root invariant-ləri             |
| Permissions idarəsi   |   xeyr |          bəli | `Permissions.*` | system permission qorunur       |
| Global sessions       |   xeyr |          bəli | `Sessions.*`    | admin əməliyyatı                |
| Global audit          |   xeyr |          bəli | `Audit.View`    | sensitive field redaction       |

Ownership authorization permission guard-dan ayrıdır. Məsələn, user öz session-unu permission-sız silə bilər, başqa user-in session-u üçün isə `Sessions.Revoke` və ayrıca admin route lazımdır.

## 16. API davranış qaydaları

### HTTP status-lar

- `200 OK`: uğurlu read/update və idempotent logout.
- `201 Created`: register, role, permission yaradılması.
- `202 Accepted`: email göndərmə queue-ya qəbul edildi.
- `204 No Content`: body tələb etməyən revoke/delete.
- `400 Bad Request`: semantik olaraq səhv input.
- `401 Unauthorized`: credential/token yoxdur və ya etibarsızdır.
- `403 Forbidden`: identity məlumdur, authorization çatmır.
- `404 Not Found`: resource yoxdur və ya ownership səbəbilə gizlədilir.
- `409 Conflict`: unique/invariant ziddiyyəti.
- `422 Unprocessable Entity`: yaxşı formatlı, amma biznes validation-dan keçməyən request.
- `429 Too Many Requests`: rate limit.

### Pagination

List endpoint-ləri cursor pagination istifadə edir:

```json
{
  "data": [],
  "meta": {
    "nextCursor": "opaque-cursor-or-null",
    "hasNextPage": false,
    "limit": 20
  }
}
```

Default limit `20`, maksimum `100`-dür. Sort sahələri allow-list ilə məhdudlaşdırılır. Client-dən gələn raw DB column/order expression qəbul edilmir.

### Idempotency və concurrency

- Logout, session revoke və verification request idempotent davranır.
- Role permission və user role set-ləri `PUT` ilə tam əvəz edilir və transaction istifadə edir.
- Kritik update-lərdə `updatedAt` və ya `version` optimistic concurrency üçün yoxlanılır.
- Producer hər logical email queue job-u üçün bir dəfə UUID v4 `jobId` yaradır;
  Bull retry-ləri həmin ID-ni stabil saxlayır və delivery ledger onu
  deduplication sərhədi kimi istifadə edir. Provider retry və uncertainty
  kontraktı [EMAIL-DELIVERY.md](technical/EMAIL-DELIVERY.md)-dədir.

## 17. DTO və validation kontraktı

### Password siyasəti

- 12–128 simvol;
- ən azı hərf və rəqəm;
- whitespace-only və məlum zəif parollar qadağandır;
- username/email-in özünü ehtiva edən parollar rədd edilir;
- Unicode normalization tətbiq edilir;
- API heç vaxt parolu loglamır və response-a qaytarmır.

Kompleks məcburi simvol qaydaları əvəzinə uzunluq və breached/common-password yoxlaması üstün tutulur.

### Normalization

- Email: trim + lowercase + format validation.
- Username: trim + Unicode normalization; icazəli simvollar ayrıca regex ilə.
- Telefon: E.164 formatına çevrilir.
- Language: yalnız `az`, `en`, `ru`.
- UUID/path id: request DB-yə çatmamış validate edilir.
- Unknown body field-ləri `forbidNonWhitelisted` ilə rədd edilir.

`confirmPassword` yalnız input DTO sahəsidir və persistence layer-ə ötürülmür.

## 18. Error code kataloqu

Localized `message` insan üçündür, sabit `code` isə frontend logic üçündür:

```text
AUTH_INVALID_CREDENTIALS
AUTH_ACCOUNT_UNAVAILABLE
AUTH_EMAIL_NOT_VERIFIED
AUTH_TOKEN_INVALID
AUTH_TOKEN_EXPIRED
AUTH_REFRESH_REUSED
AUTH_2FA_REQUIRED
AUTH_2FA_INVALID
AUTH_RATE_LIMITED
SESSION_NOT_FOUND
SESSION_REVOKED
ROLE_NOT_FOUND
ROLE_NAME_EXISTS
ROLE_SYSTEM_IMMUTABLE
ROLE_ROOT_IMMUTABLE
ROLE_LAST_ROOT_REQUIRED
ROLE_PRIORITY_FORBIDDEN
PERMISSION_NOT_FOUND
PERMISSION_CODE_EXISTS
PERMISSION_SYSTEM_IMMUTABLE
USER_NOT_FOUND
USER_ROLE_FORBIDDEN
VALIDATION_FAILED
INTERNAL_ERROR
```

Error response nümunəsi:

```json
{
  "success": false,
  "statusCode": 409,
  "code": "ROLE_ROOT_IMMUTABLE",
  "message": "Root rolu dəyişdirilə bilməz.",
  "errors": [],
  "requestId": "req_01...",
  "path": "/api/az/roles/root-id",
  "timestamp": "2026-07-14T20:00:00.000Z"
}
```

## 19. Localization kontraktı

Translation key-lər namespace ilə idarə olunur:

```text
auth.login.success
auth.credentials.invalid
auth.email.verification_sent
roles.root.immutable
permissions.assignment.updated
validation.email.invalid
common.internal_error
```

Dil seçimi ardıcıllığı:

1. URL `{lang}`;
2. authenticated user setting;
3. `Accept-Language`;
4. sistem default-u `az`.

URL-də dəstəklənməyən dil silent fallback etmir; `404` və ya `400 LANGUAGE_NOT_SUPPORTED` qaytarır. Audit log-da message yox, sabit action/error code saxlanılır ki, sonradan istənilən dildə göstərilə bilsin.

Email template-ləri də eyni dil fallback siyasətini istifadə edir. Queue payload-a hazır HTML deyil, `templateKey`, `locale` və minimal template data yazılır.

## 20. Audit və LoginHistory kataloqu

Audit action-ları sabit enum-dur:

```text
AUTH_REGISTERED
AUTH_LOGIN_SUCCEEDED
AUTH_LOGIN_FAILED
AUTH_LOGGED_OUT
AUTH_LOGGED_OUT_ALL
AUTH_TOKEN_REFRESHED
AUTH_REFRESH_REUSE_DETECTED
AUTH_EMAIL_VERIFICATION_REQUESTED
AUTH_EMAIL_VERIFIED
AUTH_PASSWORD_RESET_REQUESTED
AUTH_PASSWORD_RESET_COMPLETED
AUTH_PASSWORD_CHANGED
AUTH_2FA_SETUP_STARTED
AUTH_2FA_ENABLED
AUTH_2FA_DISABLED
AUTH_2FA_CHALLENGE_FAILED
AUTH_GOOGLE_LINKED
AUTH_GOOGLE_LOGIN_SUCCEEDED
SESSION_REVOKED
ROLE_CREATED
ROLE_UPDATED
ROLE_DELETED
ROLE_PERMISSIONS_REPLACED
USER_ROLES_REPLACED
PERMISSION_CREATED
PERMISSION_UPDATED
PERMISSION_DISABLED
USER_DISABLED
USER_RESTORED
```

Audit record `actorUserId`, `subjectUserId`, action, resource, resourceId, result, reason, requestId, sessionId, IP, user-agent summary və redacted before/after snapshot saxlayır.

Heç vaxt audit-ə bunlar yazılmır:

- password/passwordHash;
- raw access, refresh, verification və reset token;
- TOTP secret və recovery code;
- OAuth access/refresh token;
- tam cookie/header dump.

LoginHistory hər login cəhdini saxlayır. Naməlum identifier üçün `userId=null`, identifier isə irreversible keyed hash şəklində saxlanıla bilər.

## 21. Domain event və queue kontraktı

İlkin event-lər:

```text
iam.user.registered.v1
iam.user.email_verified.v1
iam.user.password_changed.v1
iam.user.disabled.v1
iam.user.deleted.v1
iam.user.roles_changed.v1
iam.role.permissions_changed.v1
iam.session.revoked.v1
iam.security.suspicious_login.v1
```

Event envelope:

```json
{
  "eventId": "uuid",
  "eventType": "iam.user.registered.v1",
  "occurredAt": "2026-07-14T20:00:00.000Z",
  "producer": "smart-iam",
  "correlationId": "request-id",
  "aggregateId": "user-uuid",
  "version": 1,
  "data": {}
}
```

DB dəyişikliyi və event publish arasında məlumat itirməmək üçün transactional outbox pattern istifadə olunur. Consumer-lər `eventId` ilə idempotent işləyir. RabbitMQ müvəqqəti unavailable olduqda Auth request-in əsas DB transaction-ı itmir; outbox publisher retry edir.

Mail queue job-ları:

```text
VERIFY_EMAIL
RESET_PASSWORD
PASSWORD_CHANGED
APPLICATION_INVITATION
PLATFORM_NOTIFICATION
```

Queue payload-ları durable və potensial untrusted input sayılır: worker exact
field set, email/header, URL, locale və ISO date contract-larını runtime-da
validate etmədən template və provider-ə ötürmür.

## 22. Cache və invalidation

Redis cache key-ləri versiyalı və namespace-lidir:

```text
iam:v1:authz:user:{userId}
iam:v1:session:{sessionId}
iam:v1:ratelimit:{purpose}:{subject}
iam:v1:2fa-ticket:{ticketId}
```

UserRole, RolePermission, role status, permission status və user active/locked status dəyişdikdə əlaqəli authz cache dərhal invalidasiya olunur. Cache uğursuzluğu authorization-u avtomatik allow etmir; DB fallback işləyir. Root məlumatı sonsuz TTL ilə cache edilmir.

## 23. Security threat modeli

| Təhlükə                | Qarşı tədbir                                                                |
| ---------------------- | --------------------------------------------------------------------------- |
| User enumeration       | generic login/forgot/verify cavabı və yaxın response timing                 |
| Credential stuffing    | IP + identifier rate limit, progressive delay, risk notification            |
| Refresh token theft    | hash storage, rotation, family reuse detection, session revoke              |
| JWT theft              | qısa TTL, session/securityStamp check, TLS, secure storage                  |
| CSRF                   | bearer header və ya cookie rejimində CSRF token + SameSite                  |
| XSS token theft        | refresh token HttpOnly cookie; CSP/frontend sanitization                    |
| Privilege escalation   | server-side guard, priority rule, Root invariant, audit                     |
| IDOR                   | ownership check və admin route ayrılığı                                     |
| OAuth account takeover | state/nonce/PKCE, verified email, exact redirect URI                        |
| 2FA brute force        | ticket-bound rate limit, short TTL, attempt counter                         |
| Secret leakage         | config validation, log redaction, secret manager, no defaults in production |
| Race condition         | DB transaction, unique constraint, row/advisory lock                        |
| Audit tampering        | append-only access, restricted DB role, retention/export                    |

Production-da default JWT secret ilə tətbiq başlamamalıdır. Startup config validation çatışmayan və zəif secret olduqda fail-fast edir.

## 24. Privacy, retention və cleanup

Default retention siyasəti konfiqurasiya edilə bilən olacaq:

- expired verification/reset token: 7–30 gün sonra purge;
- revoked/expired refresh token: təhlükəsizlik araşdırması müddətindən sonra purge;
- session metadata: 1 il;
- login history: 1 il;
- audit log: ən azı biznes/compliance tələbi qədər, məsələn 2–5 il;
- IP və location: minimum zəruri müddət, sonra anonymization.

Account deletion personal profile məlumatını anonymize edə bilər, amma hüquqi/audit invariant-ləri üçün minimal pseudonymous record saxlanıla bilər. Retention rəqəmləri production-a çıxmazdan əvvəl hüquqi tələblə təsdiqlənməlidir.

## 25. Observability və operational readiness

Hər request üçün `requestId/correlationId` yaradılır və response header-də qaytarılır. Structured log minimum bu sahələri daşıyır:

```text
timestamp, level, service, environment, requestId,
userId, sessionId, route, method, statusCode, durationMs, errorCode
```

Sensitive field redaction logger səviyyəsində mərkəzi tətbiq olunur.

Əsas metric-lər:

- login success/failure sayı və latency;
- refresh success/reuse detection;
- email queue depth/failure;
- active/revoked session sayı;
- 2FA challenge failure;
- 401/403/429 nisbəti;
- Prisma pool saturation və query latency;
- Redis/RabbitMQ availability.

Health endpoint-ləri:

- `/health/live`: process yaşayır;
- `/health/ready`: PostgreSQL və kritik dependency-lər hazırdır;
- dependency detail public response-da secret/topology sızdırmır.

## 26. Seed və bootstrap qaydası

Seed idempotentdir və təkrar işlədikdə duplicate yaratmır:

1. `az`, `en`, `ru` dillərini upsert edir.
2. IAM modullarını upsert edir.
3. Permission-ları code ilə upsert edir.
4. `ROOT`, `ADMIN`, `CUSTOMER` rollarını upsert edir.
5. Admin və Customer üçün role permission set-lərini sync edir.
6. Root üçün `RolePermission` yaratmır.
7. İlkin Root user-i yalnız açıq bootstrap prosesi ilə yaradır.

Root credential source code və seed faylında olmur. Production bootstrap birdəfəlik secret/environment və ya ayrıca CLI command ilə işləyir; tamamlandıqdan sonra bootstrap mexanizmi deaktiv edilir. Temporary password ilk login-də dəyişdirilməlidir.

## 27. Test strategiyası və qəbul matrisi

### Unit test

- password/token utility;
- language resolution və error mapping;
- Root/role/permission/priority qərarları;
- session və refresh state transition;
- DTO normalization/validation.

### Integration test

- Prisma repository və real PostgreSQL constraint-ləri;
- transaction rollback;
- concurrent refresh və role assignment;
- Redis cache invalidation;
- outbox write və publisher retry.

### E2E test

- register → verify → login → refresh → me → logout;
- forgot → reset → köhnə session-ların bloklanması;
- iki device login → session list → birini revoke → logout-all;
- role create → permission assign → user assign → endpoint allow/deny;
- yeni permission əlavə ediləndə Root allow, normal role deny;
- Root update/delete/unassign/last-root disable cəhdlərinin bloklanması;
- Google callback/linking failure və success;
- 2FA setup/enable/login/recovery/disable;
- AZ/EN/RU success, validation və business error cavabları;
- rate limit və ownership/IDOR ssenariləri.

### Security test

- token replay və refresh reuse;
- expired/wrong-purpose token;
- malformed JWT və wrong issuer/audience/type;
- SQL/NoSQL injection payload-ları;
- mass assignment;
- open redirect və OAuth state mismatch;
- brute-force/rate-limit bypass;
- log redaction yoxlaması.

Test mühiti hər run-da izolə edilmiş DB istifadə edir. E2E test production/dev DB-yə qoşula bilməz; canonical `TEST_DATABASE_URL` dəyişəni və `_test` suffix guard-ı istifadə olunur.

## 28. Açıq API və daxili API ayrılığı

Public Auth endpoint-ləri internet-facing ola bilər. Role, permission, global audit və user administration endpoint-ləri admin panel üçündür və ayrıca permission tələb edir. Service-to-service istifadədə istifadəçi access token-i ilə machine credential qarışdırılmır; gələcəkdə ayrıca `ClientApplication`, `ServiceAccount`, scope və API key/client-credentials modeli əlavə edilir.

Swagger qrupları:

```text
Auth
Two Factor Authentication
Sessions
Users
Roles
Permissions
Audit
System
```

Hər Swagger əməliyyatında summary, auth tələbi, permission, DTO schema, localized response nümunəsi və əsas error response-lar göstərilir.

## 29. Kodlama sərhədləri

- Controller Prisma çağırmır və biznes qərarı vermir.
- Service HTTP `Request/Response` obyektindən asılı olmur; request context ayrıca typed obyektlə ötürülür.
- Repository authorization qərarı vermir.
- Guard böyük mutation etmir; yalnız identity/context resolve və authorization edir.
- Token, password və crypto əməliyyatları bir mərkəzi service/util-də olur.
- Domain error-lar sabit code daşıyır, global filter onları HTTP/localized response-a çevirir.
- Queue/event publish əsas transaction-dan birbaşa edilmir; outbox istifadə olunur.
- Prisma-generated type API response kimi birbaşa qaytarılmır; mapper təhlükəsiz view model yaradır.
- `process.env` modulun içində səpələnmir; validated ConfigService istifadə olunur.

## 30. Implementasiyadan əvvəl bağlanmış yekun qərarlar

| Mövzu                | Qərar                                            |
| -------------------- | ------------------------------------------------ |
| API yolu             | `/api/{lang}`                                    |
| Dillər               | `az`, `en`, `ru`                                 |
| Authorization        | DB/Redis əsaslı RBAC, server-side guards         |
| Root                 | tək, dəyişməz sistem rolu, virtual `*`           |
| Default rol          | `CUSTOMER`, yalnız bir default rol               |
| Token                | qısa access JWT + rotating opaque refresh token  |
| Session              | hər login üçün ayrıca, seçilmiş/all revoke       |
| 2FA                  | TOTP + birdəfəlik recovery codes                 |
| OAuth                | Google, təhlükəsiz account linking               |
| Email                | BullMQ queue, localized template                 |
| Event                | transactional outbox + RabbitMQ                  |
| Delete               | User/Role üçün audit qoruyan soft-disable/delete |
| Pagination           | cursor-based                                     |
| Audit                | append-only, redacted, stable action codes       |
| Production migration | `prisma migrate deploy`, `db push` yoxdur        |
| Source of truth      | PostgreSQL; Redis yalnız cache/ephemeral state   |

Bu qərarlardan biri dəyişdiriləcəksə implementasiyadan əvvəl bu sənəddə ADR qeydi ilə dəyişdirilməlidir. Kod və Swagger bu sənədə uyğun olmalı, sənəd koda sonradan uyğunlaşdırılan formal fayla çevrilməməlidir.

## 31. Tam Auth API kataloqu

| Method | Path                                             | Credential                | Rate limit      | Audit action                  |
| ------ | ------------------------------------------------ | ------------------------- | --------------- | ----------------------------- |
| POST   | `/api/{lang}/auth/register`                      | public                    | IP + email      | `AUTH_REGISTERED`             |
| POST   | `/api/{lang}/auth/login`                         | public                    | IP + identifier | success/failure               |
| POST   | `/api/{lang}/auth/refresh`                       | refresh token             | token + IP      | `AUTH_TOKEN_REFRESHED`        |
| GET    | `/api/{lang}/auth/google`                        | public                    | IP              | redirect ayrıca audit olunmur |
| GET    | `/api/{lang}/auth/google/callback`               | OAuth code/state          | IP + state      | Google login/link action      |
| POST   | `/api/{lang}/auth/verify-email/request`          | public/auth               | email + IP      | request action                |
| POST   | `/api/{lang}/auth/verify-email/confirm`          | verification token        | token + IP      | `AUTH_EMAIL_VERIFIED`         |
| POST   | `/api/{lang}/auth/forgot-password`               | public                    | email + IP      | request action                |
| POST   | `/api/{lang}/auth/reset-password`                | reset token               | token + IP      | completed action              |
| POST   | `/api/{lang}/auth/change-password`               | access + current password | user + IP       | changed action                |
| POST   | `/api/{lang}/auth/logout`                        | access/refresh            | user            | logged out                    |
| POST   | `/api/{lang}/auth/logout-all`                    | access                    | user            | logged out all                |
| GET    | `/api/{lang}/auth/sessions`                      | access                    | user            | read audit tələb olunmur      |
| DELETE | `/api/{lang}/auth/sessions/{id}`                 | access                    | user            | session revoked               |
| GET    | `/api/{lang}/auth/me`                            | access                    | user            | read audit tələb olunmur      |
| GET    | `/api/{lang}/auth/audit`                         | access                    | user            | read audit tələb olunmur      |
| POST   | `/api/{lang}/auth/2fa/setup`                     | access + recent auth      | user            | setup started                 |
| POST   | `/api/{lang}/auth/2fa/enable`                    | access + TOTP             | user            | enabled                       |
| POST   | `/api/{lang}/auth/2fa/disable`                   | access + password + code  | user            | disabled                      |
| POST   | `/api/{lang}/auth/2fa/login-verify`              | 2FA ticket                | ticket + IP     | success/failure               |
| POST   | `/api/{lang}/auth/2fa/recovery-codes/regenerate` | access + password + TOTP  | user            | codes regenerated             |

`change-password` və recovery-code regeneration ilkin siyahıda olmasa da təhlükəsiz tam Auth lifecycle üçün məcburidir. Email/telefon dəyişmə ayrıca verified-change workflow kimi Users/Profile mərhələsində dizayn ediləcək; mövcud verified identity birbaşa sadə profile update ilə dəyişdirilməyəcək.

### Login success response

```json
{
  "success": true,
  "message": "Giriş uğurla tamamlandı.",
  "data": {
    "user": {
      "id": "uuid",
      "username": "ali",
      "email": "ali@example.com",
      "emailVerified": true,
      "language": "az"
    },
    "tokens": {
      "accessToken": "jwt",
      "refreshToken": "opaque-token",
      "tokenType": "Bearer",
      "accessExpiresIn": 900,
      "refreshExpiresAt": "2026-08-13T20:00:00.000Z"
    },
    "session": {
      "id": "uuid",
      "isCurrent": true
    }
  },
  "meta": null
}
```

`expiresIn` həmişə saniyədir; `15m` kimi internal config string API contract-a çıxmır.

### 2FA tələb olunan login response

```json
{
  "success": true,
  "message": "İki mərhələli doğrulama tələb olunur.",
  "data": {
    "requiresTwoFactor": true,
    "challengeToken": "single-use-opaque-ticket",
    "expiresIn": 300
  },
  "meta": null
}
```

Bu mərhələdə access/refresh token və aktiv session yaradılmır. Uğurlu `login-verify` login-i tamamlayır.

### Session list item

```json
{
  "id": "uuid",
  "device": {
    "id": "uuid",
    "name": "Chrome on Windows",
    "model": null,
    "vendor": null,
    "platform": "Windows"
  },
  "browser": "Chrome",
  "browserVersion": "126",
  "os": "Windows 11",
  "deviceType": "desktop",
  "ipAddressMasked": "192.0.2.xxx",
  "country": "AZ",
  "city": "Baku",
  "createdAt": "2026-07-14T20:00:00.000Z",
  "lastActivityAt": "2026-07-14T20:10:00.000Z",
  "expiresAt": "2026-08-13T20:00:00.000Z",
  "isCurrent": true
}
```

Öz session list-ində IP privacy siyasətinə görə maskalana bilər; təhlükəsizlik auditində icazəli halda tam IP görünür.

### Me response

```json
{
  "id": "uuid",
  "username": "ali",
  "email": "ali@example.com",
  "phoneNumber": "+994501234567",
  "emailVerified": true,
  "phoneVerified": false,
  "twoFactorEnabled": true,
  "profile": {
    "firstName": "Ali",
    "lastName": "Məmmədov",
    "avatar": null,
    "timezone": "Asia/Baku"
  },
  "settings": {
    "language": "az",
    "theme": "system",
    "timezone": "Asia/Baku"
  },
  "roles": [{ "id": "uuid", "code": "ADMIN", "name": "Admin" }],
  "permissions": ["Users.View", "Roles.View"]
}
```

Normal user üçün permission-lar unique və stabil sort ilə qaytarılır. Root üçün yalnız `permissions: ["*"]` qaytarılır.

## 32. Role və permission API payload-ları

### Role yaratmaq

`POST /api/{lang}/roles`

```json
{
  "name": "Support Manager",
  "description": "Support komandasını idarə edir",
  "priority": 300,
  "color": "#2563EB"
}
```

Client `normalizedName`, `isRoot`, `isSystem` və `isDefault` yaza bilməz. Bu sahələr yalnız xüsusi bootstrap/system command ilə idarə olunur.

### Role permission set-i

`PUT /api/{lang}/roles/{roleId}/permissions`

```json
{
  "permissionIds": ["uuid-1", "uuid-2"],
  "version": 4
}
```

Service bütün ID-lərin mövcud/aktiv olduğunu, operatorun bu rolu idarə edə bildiyini və rolun Root olmadığını yoxlayır. Set transaction ilə diff edilir, `grantedBy` yazılır, role version artırılır, cache invalidasiya və audit/outbox event yaradılır.

Root üçün cavab:

```json
{
  "success": false,
  "statusCode": 409,
  "code": "ROLE_ROOT_IMMUTABLE",
  "message": "Root rolunun permission-ları dəyişdirilə bilməz.",
  "errors": []
}
```

### User role set-i

`PUT /api/{lang}/users/{userId}/roles`

```json
{
  "roleIds": ["uuid-admin", "uuid-editor"],
  "version": 7,
  "reason": "Support komandasına keçirildi"
}
```

`reason` privileged assignment audit-i üçün tələb oluna bilər. Operator öz rolunu dəyişməklə öz səlahiyyətini yüksəldə bilməz. Son Root invariant-i transaction lock daxilində yoxlanılır.

### Permission yaratmaq

`POST /api/{lang}/permissions`

```json
{
  "moduleId": "uuid",
  "code": "Tickets.Assign",
  "name": "Assign ticket",
  "description": "Ticket-i agentə təyin etməyə icazə verir",
  "group": "Ticket management",
  "action": "Assign"
}
```

Permission `code` yaradıldıqdan sonra dəyişmir. Rename lazım olsa display `name` dəyişir; semantik code dəyişikliyi yeni permission + köhnənin deprecation prosesi ilə edilir.

## 33. Authorization qərar alqoritmi

Hər qorunan request üçün ardıcıllıq:

```text
1. Route public-dirsə davam et.
2. Bearer token signature, kid, issuer, audience, type, exp yoxla.
3. userId + sessionId + tokenVersion + securityStamp kontekstini yoxla.
4. User active/deleted/locked statusunu yoxla.
5. Session active/revoked/expired statusunu yoxla.
6. Authz context-i Redis-dən, yoxdursa DB-dən yüklə.
7. Root-dursa ALLOW.
8. @RootOnly varsa DENY.
9. @Roles varsa tələb olunan role mode-u ilə yoxla.
10. @Permissions varsa ALL/ANY mode-u ilə yoxla.
11. Resource ownership/policy tələb olunursa ayrıca policy yoxla.
12. ALLOW; lastActivity throttled update et.
```

Default deny prinsipi tətbiq olunur. Yeni controller public deyil; `@Public()` açıq yazılmayıbsa JWT tələb olunur. Metadata yoxdursa authenticated endpoint yalnız identity tələb edir, amma admin controller-lərdə class səviyyəsində minimum permission məcburidir.

Decorator nümunələri:

```ts
@Public()
@Permissions('Users.View')
@Permissions({ mode: 'all', codes: ['Users.View', 'Users.Export'] })
@Permissions({ mode: 'any', codes: ['Users.Update', 'Users.Manage'] })
@Roles('ADMIN')
@RootOnly()
```

Role decorator əsas biznes authorization üçün deyil, nadir system-level qaydalar üçündür. Gündəlik endpoint qoruması permission əsaslıdır; bununla rol adları dəyişəndə controller-lər dağılmır.

## 34. Kritik biznes edge-case qərarları

- Eyni user paralel login edə bilər; hər login ayrıca session yaradır.
- Eyni device fingerprint yeni session yaratmağa mane olmur, yalnız eyni Device record reuse edilir.
- Logout artıq revoke edilmiş session üçün idempotent success qaytarır.
- User öz cari session-unu sessions endpoint-i ilə revoke etdikdə response-dan sonra access token etibarsız olur.
- Logout-all transaction zamanı yaranan yeni session race-i tokenVersion və transaction siyasəti ilə bloklanır.
- Password dəyişərkən cari parol səhvdirsə generic credential error və rate limit tətbiq olunur.
- Password reset bütün session-ları bağlayır; normal change-password default olaraq bütün digər session-ları bağlayıb cari session üçün yeni token pair verə bilər.
- Email verify linkinə ikinci dəfə klik generic already-processed/invalid nəticəsi verir və state dəyişmir.
- OAuth provider email-i sonradan dəyişsə local account avtomatik başqa hesaba keçirilmir.
- Eyni verified email ilə local hesab varsa Google provider yalnız explicit təhlükəsiz linking siyasəti ilə qoşulur.
- Google-only user password reset istəsə account existence açıqlanmır; password yaratmaq ayrıca authenticated/recovery workflow tələb edir.
- 2FA setup yenidən başladıldıqda əvvəlki aktiv olmayan secret ləğv olunur; aktiv 2FA disable edilmədən səssiz əvəz edilmir.
- Recovery code istifadə olunduğu anda transaction ilə `usedAt` yazılır; paralel replay yalnız bir dəfə keçir.
- Role deaktiv edildikdə assignment-lər audit üçün qala bilər, amma effektiv authorization-a daxil edilmir.
- Permission deaktiv edildikdə bütün role-larda dərhal effektivliyini itirir və authz cache invalidasiya olunur.
- Root istifadəçi normal role-lara da sahib ola bilər, amma effektiv permission response-u yenə yalnız `*` olur.
- Root rolu normal role CRUD endpoint-lərindən heç vaxt yaradılmır.
- Self-delete, self-disable və self-role-change ayrıca siyasətlə bloklanır və ya ikinci Root approval tələb edir.

## 35. Hazır sənədləşmə ilə kod arasındakı bilinən fərqlər

Hazırkı repository ilkin skeletdir və bu sənəd target contract-dır. Kodlama başlananda aşağıdakı fərqlər planlı şəkildə bağlanmalıdır:

- hazırkı prefix `/api/v1`-dir, target `/api/{lang}`-dır;
- bəzi localization mesajları kod daxilindədir, target namespace JSON kataloqlarıdır;
- hazırkı response bütün dillərin `messages` obyektini qaytarır, target yalnız seçilmiş dili qaytarır;
- guard hazırda əsas DB authz-ni edir, amma session/tokenVersion/securityStamp yoxlaması tamamlanmayıb;
- `isCurrent` və refresh/session əlaqəsi target modelə uyğun refactor olunmalıdır;
- Users/Roles/Permissions/Sessions/Audit modulları hələ target service/repository/controller qatlarına malik deyil;
- email, queue, OAuth, 2FA, outbox və Redis implementasiya edilməyib;
- Docker startup `db push` istifadə edir, target migration deploy-dur;
- Prisma schema yeni invariant sahələri, partial index migration-ları və retention state-ləri ilə genişlənməlidir.

Bu siyahı implementasiyanın ilk backlog-u kimi istifadə olunacaq və hər tamamlanan fərq testlə bağlanacaq.
