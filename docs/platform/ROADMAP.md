# Platform implementasiya roadmap-u

> 2026-10-18 rebaseline: production və genişlənmə üçün cari normativ plan
> [EXPANSION-ROADMAP.md](EXPANSION-ROADMAP.md)-dir. Bu sənəddəki əvvəlki
> `done` işarələri feature mövcudluğunu göstərir; production hardening statusunu yox.

Bu plan IAM roadmap-ı ilə koordinasiyalıdır. Hər mərhələ migration, localization, authorization, audit, Swagger və testlə birlikdə tamamlanır.

SmartWeb-in məhsul sərhədi vertical-agnostic multi-tenant application
builder-dir. Core yalnız generic platform primitive-ləri və capability-lər
daşıyır; domain paketləri core-dan asılı ola bilər, core isə heç bir vertical-dan
asılı ola bilməz. Bax: [ADR-0001](../adr/0001-vertical-agnostic-core.md).

## P0 — Platform foundation

- [ ] platform module sərhədləri və request context
- [ ] tenant-aware repository conventions
- [ ] PostgreSQL RLS strategiyası
- [ ] domain errors, audit və outbox foundation
- [ ] test database və cross-tenant security harness

## P1 — Workspace

- [x] Workspace CRUD/lifecycle
- [x] personal workspace bootstrap
- [x] builder membership və invite
- [x] sabit builder rolları
- [x] ownership transfer və last-owner invariant-i
- [x] workspace audit

## P2 — Application core

- [x] create wizard backend contract və lifecycle
- [x] tenant Owner üçün explicit lifecycle matrix-i və optimistic version
- [x] RootOnly platform suspend/reactivate, causal provenance və exact prior-status restore
- [x] soft delete/30-day restore zamanı domain statusunu dəyişməyən lifecycle
- [x] template/theme registry
- [x] single/multiple panel
- [x] navigation metadata və default home route
- [x] SIMPLE/RBAC feature selection
- [x] system page registry bootstrap

## P3 — Dynamic data engine

- [x] DataModel/DataField metadata
- [x] JSONB record storage və validation
- [x] filter/sort/search AST
- [x] one-to-one/one-to-many/many-to-many relation metadata
- [x] schema soft delete və optimistic version
- [x] file asset integration
- [x] schema impact analysis

## P4 — Page builder MVP

- [x] 12-column structured layout contract
- [x] page template-ləri
- [x] component registry/versioning
- [x] Table, Form, Detail və Stats
- [x] data binding və typed actions
- [x] autosave/optimistic conflict
- [x] builder publish validation

## P5 — Publishing

- [x] mutable revisioned draft
- [x] immutable snapshot compiler
- [x] short-lived, revision-bound schema-only preview
- [x] optimistic/concurrent publish lock və pipeline
- [x] delete/platform suspension ilə yarışan publish/rollback activation fence-i
- [x] immutable version history
- [x] SmartWeb subdomain resolution

## P6 — Application users və access

- [x] application membership və invitation lifecycle
- [x] public self-registration
- [x] SIMPLE owner/member lifecycle
- [x] application-scoped RBAC management
- [x] model permission generation
- [x] model runtime CRUD permission enforcement
- [x] ALL/OWN/ASSIGNED record scope (application membership)
- [x] published runtime panel/page/component/action access
- [x] SIMPLE ↔ RBAC impact-preview və təhlükəsiz migration

## P7 — System pages

- [x] Profile və application profile
- [x] Notifications və preferences
- [x] append-only Audit səhifəsi
- [x] Personal/Application Settings ayrılığı
- [x] panel bindings və localization

## P8 — Commercial və production

- [ ] entitlement/usage service
- [ ] plan limitləri və downgrade flow
- [ ] custom domain/TLS
- [ ] retention/purge jobs
- [ ] observability və operational dashboard
- [ ] load, concurrency və tenant-isolation security testləri
- [x] application suspension/delete üçün hosted+ID runtime və signed-file content revocation fence-i

## P9 — Domain və branded authentication

### Domain V1

- [ ] wildcard `*.smartweb.app` DNS/TLS və slug reservation
- [x] Host → DomainMapping → Application edge resolution
- [ ] same-origin `/api` gateway
- [ ] branded login/register/recovery pages
- [ ] host-only application-scoped session cookie
- [ ] platform subdomain əsaslı email linkləri

V1 status qeydi: hosted context, ID-siz subdomain runtime, branded login/register gate və application invitation üçün
trusted subdomain linki hazırdır. Recovery linklərinin application context-i, tam same-origin gateway və host-only cookie
qalmış hardening işləridir; buna görə yuxarıdakı ümumi bəndlər hələ tamamlanmış sayılmır.

### Domain V2

- [ ] external custom domain əlavə etmək
- [ ] TXT/CNAME ownership verification və retry
- [ ] automatic TLS lifecycle
- [x] primary/canonical domain və redirect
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

## UX remediation və runtime ayrılığı

Mövcud backend foundation üzərində növbəti implementasiya sırasının normativ mənbəyi
[BUILDER-STUDIO-UX.md](BUILDER-STUDIO-UX.md)-dir:

1. Studio navigation cleanup və `Dizayn` template səhifəsi.
2. Cədvəl kartından contextual field/relation/delete UX-i və PK/FK diagramı.
3. Panel-context page creation və runtime sidebar materialization.
4. Studio shell-dən müstəqil Preview Runtime.
5. Published Runtime record və system səhifələri, Site Root qaydası.
6. Preview daxilindən publish və eyni tabda live keçid.
7. SmartWeb subdomain/same-origin gateway və production E2E hardening.
