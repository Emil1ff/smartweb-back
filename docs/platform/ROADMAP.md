# Platform implementasiya roadmap-u

Bu plan IAM roadmap-ı ilə koordinasiyalıdır. Hər mərhələ migration, localization, authorization, audit, Swagger və testlə birlikdə tamamlanır.

## P0 — Platform foundation

- [ ] platform module sərhədləri və request context
- [ ] tenant-aware repository conventions
- [ ] PostgreSQL RLS strategiyası
- [ ] domain errors, audit və outbox foundation
- [ ] test database və cross-tenant security harness

## P1 — Workspace

- [x] Workspace CRUD/lifecycle
- [ ] personal workspace bootstrap
- [ ] builder membership və invite
- [ ] sabit builder rolları
- [ ] ownership transfer və last-owner invariant-i
- [x] workspace audit

## P2 — Application core

- [ ] create wizard və lifecycle
- [ ] template/theme registry
- [ ] single/multiple panel
- [ ] navigation və default route
- [ ] SIMPLE/RBAC feature selection
- [ ] system page registry bootstrap

## P3 — Dynamic data engine

- [ ] DataModel/DataField metadata
- [ ] JSONB record storage və validation
- [ ] filter/sort/search AST
- [ ] one-to-one/one-to-many relation
- [ ] soft delete və record version
- [ ] file asset integration
- [ ] schema impact analysis

## P4 — Page builder MVP

- [ ] 12-column responsive grid
- [ ] page template-ləri
- [ ] component registry/versioning
- [ ] Table, Form, Detail və Stats
- [ ] data binding və typed actions
- [ ] autosave/optimistic conflict
- [ ] builder validation

## P5 — Publishing

- [ ] mutable draft
- [ ] immutable snapshot compiler
- [ ] preview
- [ ] publish lock/pipeline
- [ ] history və rollback
- [ ] SmartWeb subdomain resolution

## P6 — Application users və access

- [ ] application membership/invitation/registration
- [ ] SIMPLE mode
- [ ] application-scoped RBAC
- [ ] model permission generation
- [ ] ALL/OWN/ASSIGNED record scope
- [ ] panel/page/action access
- [ ] SIMPLE → RBAC migration

## P7 — System pages

- [ ] Profile və application profile
- [ ] Notifications və preferences
- [ ] append-only Audit səhifəsi
- [ ] Personal/Application Settings ayrılığı
- [ ] panel bindings və localization

## P8 — Commercial və production

- [ ] entitlement/usage service
- [ ] plan limitləri və downgrade flow
- [ ] custom domain/TLS
- [ ] retention/purge jobs
- [ ] observability və operational dashboard
- [ ] load, concurrency və tenant-isolation security testləri

## P9 — Domain və branded authentication

### Domain V1

- [ ] wildcard `*.smartweb.app` DNS/TLS və slug reservation
- [ ] Host → DomainMapping → Application edge resolution
- [ ] same-origin `/api` gateway
- [ ] branded login/register/recovery pages
- [ ] host-only application-scoped session cookie
- [ ] platform subdomain əsaslı email linkləri

### Domain V2

- [ ] external custom domain əlavə etmək
- [ ] TXT/CNAME ownership verification və retry
- [ ] automatic TLS lifecycle
- [ ] primary/canonical domain və redirect
- [ ] periodic DNS revalidation və takeover cooldown
- [ ] Google OAuth mərkəzi callback + verified return origin
- [ ] custom-domain verification/reset/invitation linkləri

### Domain V3

- [ ] registrar/reseller integration
- [ ] domain search, availability və qiymət
- [ ] purchase/registration və avtomatik DNS
- [ ] renewal, expiration, grace və transfer lifecycle
- [ ] WHOIS privacy/billing
- [ ] custom email sender üçün SPF/DKIM/DMARC verification

## MVP sərhədi

MVP P0–P7-nin əsas hissələridir. Landing builder, arbitrary JavaScript, realtime multiplayer editing, visual automation, many-to-many UI, custom component marketplace və dedicated database provisioning sonrakı buraxılışlara qalır.
