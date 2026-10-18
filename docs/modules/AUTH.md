# Auth modulu

## Implementasiya statusu (2026-07-17)

- [x] Auth qovlugu tam Prettier ve ESLint qebulundan kecir
- [x] Register/login/refresh/logout Outbox event-leri
- [x] Email verification ve password lifecycle Outbox event-leri
- [x] Google account link/create/login Outbox event-leri
- [x] 2FA setup/enable/disable/recovery/login Outbox event-leri
- [x] QR create/scan/approve/deny/consume/login Outbox event-leri
- [x] QR state kecidleri Redis Lua ile atomikdir
- [x] Eyni QR approve/exchange ucun paralel request testi
- [x] TOTP eyni 30 saniyelik addimda atomik single-use claim
- [x] Eyni 2FA challenge ucun paralel completion testi
- [x] Email verification ve password reset replay testleri
- [x] BullMQ/Redis E2E teardown ve open-handle problemi baglanib
- [x] Real lokal PostgreSQL/Redis ile Auth E2E paketi

Xarici Resend/SMTP delivery və real Google provider callback qəbulu
credential/infra asılı inteqrasiya testidir; kod provider sərhədində kontrollu
error, queue və delivery-ledger müqaviləsi ilə yoxlanır. Production mail rollout
və real test qaydası [EMAIL-DELIVERY.md](../technical/EMAIL-DELIVERY.md)-dədir.

## Məsuliyyət

Auth credential yoxlaması, token/session lifecycle, email verification, password recovery, Google OAuth və 2FA-nı idarə edir. User CRUD, role CRUD və permission CRUD Auth moduluna daxil deyil.

## Asılılıqlar

- Users: istifadəçi statusu, profile summary və security version.
- Roles/Permissions: effektiv authorization context.
- Sessions/Devices: login konteksti.
- Audit: təhlükəsizlik hadisələri.
- Mail/BullMQ: verification və recovery mesajları.
- Redis: rate limit, authz cache və qısaömürlü 2FA ticket.

## Endpoint scope

```text
POST   /api/{lang}/auth/register
POST   /api/{lang}/auth/login
POST   /api/{lang}/auth/refresh
GET    /api/{lang}/auth/google
GET    /api/{lang}/auth/google/callback
POST   /api/{lang}/auth/verify-email/request
POST   /api/{lang}/auth/verify-email/confirm
POST   /api/{lang}/auth/forgot-password
POST   /api/{lang}/auth/reset-password
POST   /api/{lang}/auth/change-password
POST   /api/{lang}/auth/logout
POST   /api/{lang}/auth/logout-all
GET    /api/{lang}/auth/sessions
DELETE /api/{lang}/auth/sessions/{id}
POST   /api/{lang}/auth/2fa/setup
POST   /api/{lang}/auth/2fa/enable
POST   /api/{lang}/auth/2fa/disable
POST   /api/{lang}/auth/2fa/login-verify
POST   /api/{lang}/auth/2fa/recovery-codes/regenerate
GET    /api/{lang}/auth/me
GET    /api/{lang}/auth/audit
POST   /api/{lang}/auth/qr/sessions
GET    /api/{lang}/auth/qr/sessions/{id}/status
POST   /api/{lang}/auth/qr/scan
POST   /api/{lang}/auth/qr/approve
POST   /api/{lang}/auth/qr/deny
POST   /api/{lang}/auth/qr/exchange
```

## Daxili folder strukturu

```text
auth/
├── controllers/
│   ├── auth.controller.ts
│   ├── oauth.controller.ts
│   ├── sessions.controller.ts
│   └── two-factor.controller.ts
├── services/
│   ├── auth.service.ts
│   ├── token.service.ts
│   ├── session.service.ts
│   ├── email-verification.service.ts
│   ├── password-reset.service.ts
│   ├── oauth.service.ts
│   └── two-factor.service.ts
├── repositories/
├── dto/
│   ├── credentials/
│   ├── tokens/
│   ├── verification/
│   ├── password/
│   ├── sessions/
│   └── two-factor/
├── strategies/
├── interfaces/
├── mappers/
├── events/
├── listeners/
└── auth.module.ts
```

## İş paketləri

### A1 — Auth foundation

- [x] controller/service folder strukturuna refactor
- [x] JWT config və production secret validation
- [x] access-token claim validation: issuer, audience, type, `sid`, `ver`, `sst`
- [x] `@Public`, JWT, permission və Root guard pipeline
- [x] localized HTTP/domain error foundation
- [x] auth request context: IP, user agent, locale, request ID

Qəbul: public endpoint token istəmir; başqa bütün endpoint-lər default olaraq JWT tələb edir; inactive/deleted/locked user bloklanır.

### A2 — Register və login

- [x] register normalization və password policy foundation
- [x] default Customer role assignment
- [x] password hash və timing-safe credential flow
- [x] failed-login counter və lockout policy
- [x] Device upsert və Session yaratmaq
- [x] LoginHistory + AuditLog
- [x] access/refresh token pair

Qəbul: register → login real PostgreSQL e2e keçir; duplicate identifier generic conflict, səhv login generic 401 qaytarır.

### A3 — Refresh lifecycle

- [x] opaque refresh token və SHA-256 hash storage
- [x] `familyId`, `parentTokenId`, `replacedByTokenId`, rotation
- [x] atomic claim və concurrent refresh qoruması
- [x] reuse detection və bütün family/session revoke
- [x] expired/revoked/user/session status yoxlamaları

Qəbul: eyni refresh token ikinci dəfə işləmir; paralel refresh-də yalnız bir etibarlı token başlığı qalır.

### A4 — Session idarəsi

- [x] session list və cari session hesablanması
- [x] current logout
- [x] selected session revoke + ownership
- [x] logout-all və `tokenVersion`
- [x] throttled `lastActivity`
- [x] new-login və revoked-session audit qeydləri (notification delivery ayrıca Notifications mərhələsində)

Qəbul: iki device session testində seçilmiş logout yalnız həmin session-u, logout-all isə hamısını bağlayır.

### A5 — Email verification

- [x] request/confirm DTO və service
- [x] single-active token siyasəti
- [x] token hash, expiry, `usedAt`, purpose
- [x] generic enumeration-safe response
- [x] BullMQ localized email job
- [x] resend rate limit

Qəbul: valid, expired, replay və superseded token ssenariləri test olunur.

### A6 — Password lifecycle

- [x] forgot-password generic request
- [x] reset token lifecycle
- [x] reset sonrası bütün session/token revoke
- [x] authenticated change-password
- [x] securityStamp/tokenVersion update
- [x] password-changed security email

Qəbul: reset-dən əvvəl verilmiş access və refresh token-lər dərhal işləmir.

### A7 — Google OAuth

- [x] config, strategy, state/nonce/PKCE
- [x] callback və exact redirect URI
- [x] verified-email account linking siyasəti
- [x] provider-only user yaradılması
- [x] normal session/token/audit lifecycle
- [x] provider conflict və callback failure testləri

Qəbul: yeni Google user, mövcud local account link və state mismatch e2e ssenariləri işləyir.

### A8 — TOTP və recovery codes

- [x] encrypted TOTP secret
- [x] setup QR/otpauth URI
- [x] enable challenge
- [x] login ticket və attempt limit
- [x] disable üçün recent auth + password/code
- [x] hashed single-use recovery codes
- [x] recovery code regeneration

Qəbul: 2FA aktiv user login zamanı token almadan challenge-a keçir; recovery code replay bloklanır.

### A9 — Mobil QR login və production hardening

- [x] web üçün yüksək entropiyalı QR challenge və browser binding secret
- [x] Redis state machine: `CREATED → SCANNED → APPROVED → CONSUMED`
- [x] `DENIED` və TTL əsaslı `EXPIRED` sonluqları
- [x] authenticated mobil scan/approve/deny
- [x] atomik birdəfəlik web exchange və ayrıca web session/refresh family
- [x] QR payload-da token, user ID, email və credential saxlanmaması
- [x] `GET /auth/me` və şəxsi `GET /auth/audit`
- [x] auth rate-limit, CORS allow-list və cleanup siyasəti
- [x] QR audit hadisələri və replay/ownership/concurrency testləri

QR login endpointləri:

```text
POST /api/{lang}/auth/qr/sessions
GET  /api/{lang}/auth/qr/sessions/{id}/status
POST /api/{lang}/auth/qr/scan
POST /api/{lang}/auth/qr/approve
POST /api/{lang}/auth/qr/deny
POST /api/{lang}/auth/qr/exchange
```

QR yalnız `smartweb://qr-login?token=<opaque-challenge>` deep link-i daşıyır. Web ayrıca `browserSecret` alır və status/exchange zamanı təqdim edir; mobil QR-dan bu secret-i əldə etmir. Approve mövcud mobil session-u web-ə köçürmür, web üçün yeni Device, Session, access token və refresh family yaradır. Challenge maksimum iki dəqiqə yaşayır və exchange Redis Lua əməliyyatı ilə bir dəfə consume olunur.

Qəbul: başqa browser secret-i status/exchange edə bilmir; başqa mobil user scan olunmuş challenge-i approve edə bilmir; paralel exchange-də yalnız biri token alır; consumed və expired QR təkrar işləmir.

## Auth modulundan kənar saxlanılanlar

- Admin user CRUD → Users.
- Role yaratmaq/silmək → Roles.
- Permission kataloqu → Permissions.
- Başqa user-in session/audit idarəsi → Sessions/Audit admin modulu.

## Auth test faylları

```text
auth.service.spec.ts
token.service.spec.ts
session.service.spec.ts
email-verification.service.spec.ts
password-reset.service.spec.ts
oauth.service.spec.ts
two-factor.service.spec.ts
auth-core.e2e-spec.ts
auth-recovery.e2e-spec.ts
auth-oauth.e2e-spec.ts
auth-2fa.e2e-spec.ts
```
