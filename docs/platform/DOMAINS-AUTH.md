# Domain, branded authentication və routing

## Məqsəd

Hər published application müstəqil sayt kimi açıla bilər:

```text
smart-crm.smartweb.app
crm.company.az
company.com
```

UI və authentication application brendi ilə göstərilir, identity və təhlükəsizlik isə mərkəzi Smart IAM tərəfindən idarə olunur.

```text
Verified Domain
  → Application
  → Published Version
  → Branded Auth UI
  → Central Smart IAM
  → Application-scoped Session
  → SIMPLE/RBAC access
```

## Domain növləri

### Platform subdomain

Application yaradılarkən avtomatik rezerv olunur:

```text
{applicationSlug}.smartweb.app
```

- slug platformada unique-dir;
- reserved/system/prohibited adlar bloklanır;
- wildcard DNS və TLS istifadə olunur;
- application custom domain olmadan dərhal preview/publish edilə bilir;
- slug dəyişəndə köhnə ünvana redirect grace period siyasəti tətbiq edilə bilər.

### External custom domain

İstifadəçi başqa registrardan aldığı domaini qoşur:

```text
app.company.az
crm.company.com
company.com
```

Subdomain üçün əsas routing record-u:

```text
Type: CNAME
Name: crm
Value: domains.smartweb.app
```

Ownership verification ayrıca TXT record ilə edilir:

```text
Type: TXT
Name: _smartweb-verification.crm
Value: smartweb-verification={single-domain-token}
```

Root/apex domain üçün provider imkanına görə `ALIAS`, `ANAME`, CNAME flattening və ya idarə olunan `A/AAAA` strategiyası istifadə edilir. İlk custom-domain buraxılışında subdomain əsas tövsiyədir.

### SmartWeb-dən domain satınalma

Sonrakı kommersiya mərhələsində registrar/reseller API inteqrasiyası ilə:

```text
search → availability/price → purchase → registration
→ DNS setup → application mapping → TLS → renewal
```

Bu funksiya external custom domain tamamlandıqdan sonra hazırlanır. Domain owner məlumatı, renewal, expiration, transfer, refund, WHOIS privacy və TLD qaydaları ayrıca billing/domain context tələb edir.

## Domain modeli

```text
DomainMapping
- id
- workspaceId
- applicationId
- hostnameNormalized
- type: PLATFORM_SUBDOMAIN | CUSTOM_EXTERNAL | PURCHASED
- status
- statusBeforeSuspension
- suspensionSource
- suspensionReasonCode
- suspendedAt
- verificationTokenHash
- verificationMethod
- verifiedAt
- tlsStatus
- isPrimary
- redirectToPrimary
- lastCheckedAt
- failureReasonCode
- createdAt
- updatedAt
- deletedAt
```

Unique invariant-lər:

```text
UNIQUE lower(hostnameNormalized) WHERE deletedAt IS NULL
UNIQUE applicationId WHERE isPrimary = true AND deletedAt IS NULL
```

Hostname Unicode/punycode normalization, lowercase və trailing-dot təmizlənməsindən sonra saxlanılır. IP literal, localhost, private/internal hostname və platformanın qorunan domain-ləri custom mapping kimi qəbul edilmir.

## Domain lifecycle

```text
PENDING_VERIFICATION
→ VERIFIED
→ TLS_PROVISIONING
→ ACTIVE
```

Yan vəziyyətlər:

```text
VERIFICATION_FAILED
TLS_FAILED
SUSPENDED
EXPIRED
REMOVED
```

`SUSPENDED` səbəb daşıyan state-dir. Transition əvvəlki statusu
`statusBeforeSuspension`-da, authority-ni `suspensionSource`-da, stable səbəbi
`suspensionReasonCode`-da, zamanı isə `suspendedAt`-da saxlayır; actor audit
record-unda qalır. Reactivation yalnız öz causal source-unu buraxa və exact
əvvəlki statusu bərpa edə bilər; generic `SUSPENDED → ACTIVE` shortcut yoxdur.
`failureReasonCode` verification/TLS yoxlamasının nəticəsidir və suspension
provenance-ni əvəz etmir. `LEGACY_UNKNOWN` source-u operator
reconciliation/backfill olmadan avtomatik açılmır.

```text
suspensionSource: PLATFORM_OPERATOR | SECURITY | BILLING | LEGACY_UNKNOWN
```

Axın:

1. entitlement və workspace/application ownership yoxlanılır;
2. hostname normalize və global uniqueness yoxlanılır;
3. unikal verification challenge yaradılır;
4. DNS TXT/CNAME authoritative resolver-lərdən yoxlanılır;
5. ownership təsdiqlənir;
6. TLS certificate provision olunur;
7. edge routing mapping aktiv edilir;
8. domain primary seçilə bilər;
9. audit və `application.domain.activated` event-i yazılır.

DNS propagation asynchronous olduğuna görə verification job retry/backoff istifadə edir. Client “verify” düyməsini limitsiz vura bilmir.

## Ownership və domain takeover qoruması

- Domain yalnız verification challenge bu application üçün təsdiqləndikdən sonra route olunur.
- CNAME-in SmartWeb-ə baxması təkbaşına ownership üçün kifayət sayılmaya bilər; TXT challenge tələb olunur.
- Silinmiş domain mapping köhnə hostname-i dərhal başqa application-a vermir;
  təhlükəsizlik cooldown tətbiq olunur. Application soft-delete isə mapping-i
  silmir və ya suspend etmir; hostname reservation saxlanılır, application
  authority fence-i content-i bloklayır.
- Periodik DNS revalidation ownership itkisini aşkarlayır.
- Mapping suspend ediləndə köhnə application content-i göstərilmir.
- Host header yalnız verified mapping lookup üçün istifadə edilir; link generation və redirect üçün etibarlı mənbə sayılmır.
- Redirect target allow-list/verified primary domain-dən gəlir; open redirect qəbul edilmir.

## Primary domain və canonical routing

Application bir neçə domain daşıya bilər:

```text
smart-crm.smartweb.app
crm.company.az       ← primary
dashboard.company.az
```

Yalnız biri primary olur. Digərləri configuration-a görə primary domain-ə `308 Permanent Redirect` edə bilər. PLATFORM subdomain isə primary ACTIVE CUSTOM domain olduqda default olaraq canonical primary-yə yönləndirilir (`DomainRoutingService` + hosted SPA). Primary dəyişməsi:

- yeni domain-in `ACTIVE` olmasını tələb edir;
- link-generation cache-ni invalidasiya edir;
- OAuth return allow-list-i yeniləyir;
- notification/email link base URL-ni dəyişir;
- audit olunur.

SEO olan public application-da canonical URL primary domain-dir. Private dashboard-da əsas məqsəd cookie və callback sabitliyidir.

## Edge və application resolution

```text
Incoming HTTPS request
  → normalized Host
  → active DomainMapping
  → non-deleted Application
  → workspace/application suspension authority check
  → active PublishedVersion
  → Panel/Page route
```

Naməlum/suspend hostname default application-a düşmür. `ACTIVE` mapping də
soft-deleted və ya platform-suspended application-u bypass etmir. Təhlükəsiz
platform error page qaytarılır. Cache key domain ID, application authority
version-u və published version ID daşıyır; application lifecycle event-i hostname
resolution/runtime cache-ni invalidasiya edir.

## Application lifecycle ilə causal ayrılıq

Application soft-delete/restore və DomainMapping suspend/reactivate ayrı state
machine-lərdir:

```text
application delete  → mapping statusuna toxunma; application fence runtime-ı bağlayır
application restore → mapping statusuna toxunma; mapping öz əvvəlki vəziyyətində qalır
domain suspend      → yalnız həmin mapping-i bağla və cause/provenance saxla
domain reactivate   → yalnız həmin cause-u buraxıb exact prior statusu qaytar
```

Bu qayda iki təhlükəli avtomatizmi qadağan edir: application delete bütün
domain-ləri səbəbsiz `SUSPENDED` etmir; restore isə Root/DNS tərəfindən ayrıca
suspend edilmiş domain-i `ACTIVE` etmir. Eyni şəkildə Root application suspend-
unu tenantın domain əməliyyatı aça bilməz.

## Same-origin API gateway

Browser-in custom domain-dən birbaşa uzaq IAM API-yə cookie request göndərməsi əsas model deyil. Application origin-i həm UI, həm API təqdim edir:

```text
UI:  https://crm.company.az/*
API: https://crm.company.az/api/*
```

Edge/gateway daxildə request-i uyğun servisə route edir:

```text
crm.company.az/api/auth/*   → IAM/Auth
crm.company.az/api/data/*   → Record API
crm.company.az/api/app/*    → Application Runtime API
```

Gateway verified DomainMapping-dən `applicationId`, `workspaceId` və `domainId` context yaradır. Client-in body/header daxilində göndərdiyi application ID authoritative deyil.

Üstünlüklər:

- first-party cookie;
- daha sadə CORS;
- vahid CSRF siyasəti;
- branded auth URL-ləri;
- tenant context-in mərkəzi resolution-u.

## Branded authentication səhifələri

Hər application üçün qorunan system auth pages registry olur:

```text
system.auth.login
system.auth.register
system.auth.forgot-password
system.auth.reset-password
system.auth.verify-email
system.auth.invitation
system.auth.access-denied
```

Application sahibi bunların logo, background, rəng, heading, kömək mətni, legal link və social-login görünüşünü dəyişə bilər. Credential field, CSRF, submit action, redirect validation və security mesajları silinə və arbitrary JavaScript ilə əvəz edilə bilməz.

Route-lar:

```text
/login
/register
/forgot-password
/reset-password
/verify-email
/invitations/accept
/auth/callback
```

## Registration mode

```text
CLOSED
INVITE_ONLY
PUBLIC
```

### Closed

Register endpoint yeni membership yaratmır. Owner/admin user yaradır və ya gələcək enterprise SSO provisioning istifadə edir.

### Invite only

Invite application, email, intended membership/default role, expiry və purpose-a bağlıdır. Raw token yalnız linkdə olur, DB-də hash saxlanılır.

### Public

```text
register
→ email verification
→ application membership
→ RBAC aktivdirsə default application role
→ login/session
```

Public mode email verification, rate limit, anti-bot/risk siyasəti və terms acceptance tələb edir.

## Application-scoped session

Custom domain session-u minimum bunlara bağlıdır:

```text
userId
applicationId
domainId/canonical application origin
sessionId
tokenVersion/securityStamp
```

Bir application session-u başqa application-a authorization vermir. Eyni mərkəzi user müxtəlif application-larda ayrıca membership və session context daşıya bilər.

Cookie tövsiyəsi:

```text
Set-Cookie: smartweb_session={opaque-or-protected-value};
HttpOnly; Secure; SameSite=Lax; Path=/
```

Cookie host-only olur; təhlükəsiz səbəb olmadan `Domain=.company.az` verilmir. State-changing cookie request-lərində CSRF token/origin yoxlaması tətbiq olunur. Sensitive auth response və token browser log/history/query string-ə çıxmır.

## SIMPLE və RBAC davranışı

SIMPLE application-da login sonrası:

```text
APPLICATION_OWNER → settings/builder idarəsi
APPLICATION_USER  → published application istifadəsi
```

RBAC application-da application-scoped roles/permissions yüklənir:

```text
app_123:Customers.View
app_123:Orders.Update
```

Hostname/application context ilə permission scope uyğun gəlmirsə request rədd edilir.

## Google OAuth

Minlərlə custom domain-i provider console-da callback kimi qeyd etmək əvəzinə mərkəzi callback istifadə olunur:

```text
https://auth.smartweb.app/oauth/google/callback
```

Axın:

```text
crm.company.az/login
→ auth.smartweb.app/authorize
→ Google consent
→ auth.smartweb.app/oauth/google/callback
→ short-lived single-use authorization code
→ crm.company.az/auth/callback?code=...
→ server-side code exchange
→ host-only application session
```

Tələblər:

- OAuth `state` və `nonce`;
- PKCE;
- exact verified return origin;
- authorization code üçün bir dəfə istifadə və qısa expiry;
- application/domain binding;
- redirect allow-list;
- provider email verification və təhlükəsiz account linking.

Raw provider access/refresh token client-ə və application sahibinə qaytarılmır.

## Email və invitation link-ləri

Link base URL request Host-dan deyil, DB-dəki aktiv primary domain-dən yaradılır:

```text
https://crm.company.az/verify-email?token=...
https://crm.company.az/reset-password?token=...
https://crm.company.az/invitations/accept?token=...
```

Custom primary domain yoxdursa platform subdomain istifadə edilir. Token query-də ola bilər, amma açılışdan sonra dərhal exchange edilərək URL history-dən təmizlənir; referrer policy token sızmasını bloklayır.

## Email sender domain

İlkin sender:

```text
Smart CRM <no-reply@notify.smartweb.app>
```

Application `Reply-To` təyin edə bilər. Custom sender:

```text
no-reply@company.az
```

üçün ayrıca SPF, DKIM və DMARC verification tələb olunur. Web custom domain verification email göndərmə hüququ vermir.

## Domain removal və failure

Domain remove ediləndə:

1. primary-dirsə başqa aktiv primary seçilir;
2. edge mapping deaktiv edilir;
3. OAuth return URL allow-list-dən çıxarılır;
4. email link generation platform subdomain-ə keçir;
5. TLS lifecycle cleanup planlanır;
6. cache invalidasiya və audit edilir.

Browser-də köhnə host-only cookie qala bilər, amma active mapping olmadığı üçün server onu application-a qəbul etmir.

External domain DNS-i itərsə xəbərdarlıq və grace period-dan sonra mapping suspend edilir. Purchased domain ayrıca renewal lifecycle istifadə edir:

```text
ACTIVE → RENEWAL_DUE → GRACE_PERIOD
→ EXPIRED → REDEMPTION → RELEASED
```

## Audit hadisələri

```text
DOMAIN_ADDED
DOMAIN_VERIFICATION_REQUESTED
DOMAIN_VERIFIED
DOMAIN_VERIFICATION_FAILED
DOMAIN_TLS_ACTIVATED
DOMAIN_ACTIVATED
DOMAIN_PRIMARY_CHANGED
DOMAIN_SUSPENDED
DOMAIN_REMOVED
DOMAIN_PURCHASED
DOMAIN_RENEWED
DOMAIN_EXPIRED
AUTH_BRANDING_UPDATED
REGISTRATION_MODE_CHANGED
```

DNS token, cookie, OAuth code və auth token audit/log-a yazılmır.

Domain status mutation-u optimistic `version` tələb edir. Suspend/reactivate
transaction-ı prior status + source/reason/timestamp, actor-lu audit və outbox-u
atomik saxlayır. Stale version və source mismatch fail-closed conflict-dir;
reactivation `ACTIVE` default-u seçmir.

## Entitlement key-ləri

```text
platform_subdomain.enabled
custom_domain.enabled
custom_domains.max
custom_sender_domain.enabled
domain_purchase.enabled
```

Plan downgrade aktiv domain-i dərhal başqa müştəriyə vermir. Grace period, warning və platform subdomain fallback tətbiq olunur.

## Mərhələlər

### Domain V1 — Platform subdomain

- wildcard `*.smartweb.app` routing/TLS;
- slug reservation;
- same-origin `/api` gateway;
- branded auth pages;
- application-scoped session;
- platform subdomain email links.

### Domain V2 — External custom domain

- TXT/CNAME verification;
- domain state machine;
- automatic TLS;
- primary/canonical domain;
- OAuth verified return origin;
- custom-domain email links;
- periodic ownership revalidation.

### Domain V3 — Domain commerce

- registrar/reseller integration;
- search/availability/price;
- purchase/registration;
- renewal/expiration/transfer;
- WHOIS privacy və billing;
- custom sender domain.

## Qəbul ssenariləri

- İki application eyni hostname-i götürə bilmir.
- TXT challenge başqa application üçün reuse edilə bilmir.
- Naməlum Host heç bir default tenant-a düşmür.
- Platform subdomain və custom domain eyni published version-u təhlükəsiz açır.
- Primary domain dəyişəndə email link, redirect və OAuth return yenilənir.
- Application A cookie/token-i Application B-də işləmir.
- Silinmiş/suspend domain köhnə application content-i göstərmir.
- Soft-deleted və ya Root-suspended application-ın `ACTIVE` domain-i content
  göstərmir; restore ayrıca suspend edilmiş domain-i aktivləşdirmir.
- Domain reactivation yalnız uyğun `suspensionSource`-u buraxır və exact
  `statusBeforeSuspension` vəziyyətini bərpa edir.
- Google callback yalnız verified return origin-ə qayıdır.
- Host-header poisoning ilə reset/verification link-i dəyişdirilə bilmir.
- Custom sender web-domain verification ilə avtomatik aktiv olmur.

