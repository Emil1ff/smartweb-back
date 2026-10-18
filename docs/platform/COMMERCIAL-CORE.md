# Commercial Core: billing, entitlement və custom domain

## Məqsəd

SmartWeb-in kommersiya məntiqi resource adlarına deyil, sahiblik sərhədlərinə görə qurulur:

```text
User
  └─ PlatformBillingAccount    sabit kommersiya authority-si + SaaS abunəsi
      └─ Workspace             explicit billingAccountId + sahiblik + komanda
      └─ Canonical Application vahid məlumat modeli və auth sərhədi
          ├─ Landing           açıq tanıtım və qeydiyyata keçid
          ├─ Dashboard panels  admin/həkim/xəstə kimi auditoriyalar
          ├─ Published version
          └─ Domain mappings   platform ünvanı + custom domainlər
```

Bu səbəbdən Workspace yaradıldıqdan sonra ayrıca bir-birindən qopuq dashboard
layihələri yaradılmır. Eyni biznesin landing-i, panelləri, rolları və domenləri bir
canonical Application daxilində qalır.

## İki fərqli ödəniş konteksti

1. **Platform billing** — explicit PlatformBillingAccount-un SmartWeb planı.
2. **Application commerce** — yaradılmış tətbiqin öz müştərilərindən ödəniş alması.

Bu iki kontekst eyni transaction, provider credential və webhook cədvəllərini
kor-koranə paylaşmır. Hazırkı Commercial Core platform billing-i reallaşdırır.
Application commerce ayrıca capability və application-scoped merchant hesabı kimi
qurulmalıdır.

## Provider credential siyasəti

- Root provider açarını Admin paneldən yazır.
- `secretKey` və `webhookSecret` AES-256-GCM ilə, provider key isə AAD kimi
  istifadə edilərək şifrələnir.
- Şifrələmə açarı yalnız environment secret-dir; provider açarı DB-də ciphertext
  kimi saxlanılır.
- API secret-i heç vaxt geri qaytarmır; yalnız maska və fingerprint saxlanılır.
- API açarının DB-də olması istənilən provider-in avtomatik işləməsi demək deyil.
  Hər real provider üçün signature, checkout və webhook qaydasını bilən adapter
  tələb olunur. Adapter olmayan provider konfiqurasiyası saxlanıla bilər, amma
  aktivləşdirilə bilməz.
- `MANUAL` adapter təqdimat və bank köçürməsi axını üçün tam işləkdir: checkout
  `PENDING` yaranır, Root təsdiq edir, invoice `PAID`, subscription `ACTIVE` olur.

Production-da ayrıca 64 hex simvolluq `PLATFORM_SECRETS_MASTER_KEY` istifadə
edilməlidir. Açar dəyişdiriləcəksə credential rotation prosesi əvvəlcədən icra
olunmalıdır; köhnə açarı dərhal silmək mövcud ciphertext-i oxunmaz edər.

## Abunə və entitlement

SmartWeb platform subscription-u `PlatformBillingAccount`-a aiddir. Workspace
onu `billingAccountId` ilə explicit seçir; OWNER membership-i billing authority
deyil. Ödənilməmiş upgrade mövcud planı dərhal əvəz etmir: invoice hədəf
`planId`-ni saxlayır, plan yalnız uğurlu payment-dən sonra subscription-a
keçirilir. Generated application commerce üçün olan subscription/payment axını
bu cədvəllərdən və entitlement resolver-dən ayrıdır.

```text
checkout (idempotencyKey)
  → OPEN invoice
  → PENDING/REQUIRES_ACTION transaction
  → provider/manual confirmation
  → PAID invoice
  → ACTIVE/TRIALING billing-account subscription
  → effective entitlement
```

Aktiv subscription yoxdursa sistem `FREE` sistem planını fallback kimi götürür.
Workspace entitlement-i yalnız onun explicit billing account-u ilə hesablanır.
Entitlement JSON nümunəsi:

```json
{
  "applications": { "max": 20 },
  "application_panels": { "max": 20 },
  "custom_domain": { "enabled": true, "max": 3 },
  "team_members": { "max": 25 },
  "storage_mb": { "max": 10240 }
}
```

Plan koduna səpələnmiş `if plan === "PRO"` yoxlaması yazılmır. Domain və gələcək
limitlər `WorkspaceEntitlementService` vasitəsilə feature/limit key ilə qərar verir.
Storage limiti application/workspace üzrə ayrıca deyil, billing account-a bağlı
bütün workspace-lərin cəmi üzrə atomik yoxlanır.

## Custom domain lifecycle

Application yaradıldıqda platform domain avtomatik və aktiv yaradılır. Custom
domain axını:

```text
claim hostname
  → birdəfəlik TXT token (yalnız bir dəfə API response-da)
  → token hash DB-də
  → CNAME/ALIAS routing təlimatı
  → DNS TXT verification + cooldown
  → ACTIVE routing, TLS PENDING
  → primary seçimi
```

- Hostname IDN/Punycode normalizasiya olunur.
- Protokol, port, path, wildcard, IP, localhost və platformanın öz domaini bloklanır.
- Eyni hostname yalnız bir aktiv mapping-ə aid ola bilər.
- Application üçün yalnız bir active primary domain partial unique index ilə qorunur.
- Primary custom domain silinər/suspend edilərsə əvvəl platform domain fallback
  seçilir; sistem çıxılmaz ünvanda qalmır.
- Custom domain sayı Workspace planının `custom_domain.max` limiti ilə hesablanır.
- DNS verification routing-i aktiv edir, real public HTTPS üçün edge/proxy qatının
  sertifikat provisioner-i `tlsStatus=PENDING` qeydlərini işləməlidir.
- Production edge: visitor `Host`-u (və ya trusted `X-Forwarded-Host`) upstream-ə
  ötürülməlidir; TLS edge-də terminate olunur. Primary ACTIVE custom domain
  seçildikdə PLATFORM subdomain canonical primary-yə yönləndirilir (`308` /
  hosted SPA `redirect`); eyni qayda `redirectToPrimary` olan secondary
  mapping-lər üçün də keçərlidir.

## API sərhədləri

Root:

```text
GET/PUT  /api/{lang}/platform/billing/providers[/key]
POST     /api/{lang}/platform/billing/providers/{key}/activate|disable
GET/PUT  /api/{lang}/platform/billing/plans[/code]
GET      /api/{lang}/platform/billing/transactions
POST     /api/{lang}/platform/billing/transactions/{id}/confirm-manual
GET      /api/{lang}/platform/domains
POST     /api/{lang}/platform/domains/{id}/activate|suspend
```

Workspace owner:

```text
GET      /api/{lang}/billing/plans
GET      /api/{lang}/billing/providers
GET      /api/{lang}/workspaces/{workspaceId}/billing
POST     /api/{lang}/workspaces/{workspaceId}/billing/checkout
POST     /api/{lang}/workspaces/{workspaceId}/billing/cancel
```

Application manager:

```text
GET/POST /api/{lang}/applications/{applicationId}/domains
POST     /api/{lang}/applications/{applicationId}/domains/{id}/challenge
POST     /api/{lang}/applications/{applicationId}/domains/{id}/verify
PATCH    /api/{lang}/applications/{applicationId}/domains/{id}
DELETE   /api/{lang}/applications/{applicationId}/domains/{id}
```

## Sonrakı provider adapteri

Real provider seçildikdə yalnız həmin provider adapteri əlavə edilir:

1. checkout/session yaratma;
2. redirect/callback davranışı;
3. webhook signature verification;
4. external event idempotency;
5. refund/cancel mapping;
6. secret validation və rotation.

Customer tətbiq kodu və plan/domain biznes məntiqi dəyişmir; registry yeni adapteri
tanıyır və Root DB-dən credential yazaraq onu aktivləşdirir.
