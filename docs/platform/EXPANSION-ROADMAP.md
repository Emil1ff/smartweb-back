# SmartWeb expansion roadmap

Son yenilənmə: 2026-10-18

Bu sənəd SmartWeb-i demo səviyyəli no-code builder-dən production-səviyyəli,
vertical-agnostic multi-tenant application platformasına aparan normativ icra
planıdır. Core generic primitive və capability-lər təqdim edir; ayrıca domain
paketləri yalnız sənədləşdirilmiş extension contract-ları ilə core-dan asılı ola
bilər, core isə heç bir vertical-dan asılı ola bilməz. Bax:
[ADR-0001](../adr/0001-vertical-agnostic-core.md). Köhnə roadmap-larda `done`
görünən funksiya təhlükəsizlik, concurrency, migration və runtime contract
gate-lərini keçməyibsə burada tamamlanmış hesab edilmir.

## Məhsul sərhədi

```text
Platform account / billing account
  └─ Workspace (tenant, team, lifecycle, entitlement usage)
      └─ Canonical Application
          ├─ immutable Release (UI + schema + capability manifest)
          ├─ Landing
          ├─ Dashboard panels
          ├─ Domain mappings
          └─ Generic capabilities / commands
```

SmartWeb platform billing-i ilə yaradılmış tətbiqin öz commerce axını eyni
subscription, payment və provider contract-ını paylaşmır.

## Definition of done

Bir iş yalnız aşağıdakılar birlikdə hazır olduqda tamamlanır:

- tenant və authorization sərhədləri fail-closed işləyir;
- state transition transaction, idempotency və optimistic concurrency ilə qorunur;
- audit və outbox state dəyişikliyi ilə eyni transaction-dadır;
- migration/backfill və rollback yolu mövcuddur;
- frontend server capability contract-ına əsasən əməliyyat göstərir;
- unit, integration, cross-tenant, concurrency və API contract testləri keçir;
- build, lint, Prisma validate və security audit yaşıl olur;
- runbook, metric və alert yazılır.

## R0 — Yaşıl baseline və secret hygiene

- [x] Backend və frontend production build.
- [x] Prisma schema validation.
- [x] Bütün backend unit testlərini yaşıl et (77 suite / 311 test).
- [x] Backend/frontend lint borcunu sıfırla.
- [ ] Legacy plaintext test credential-larını repository-dən çıxar və rotate et
      (lokal credential faylı artıq root `.gitignore`-dadır; rotation ayrıca qalır).
- [x] Repository CI workflow-larında build, lint, unit, Prisma validate,
      database/E2E və release-audit job-ları tərif olunsun.
- [ ] Remote GitHub run-ları və branch protection required-check policy-si exact
      repository settings ilə ayrıca təsdiqlənsin.
- [x] Ayrı disposable PostgreSQL/Redis test mühiti, `_test` safety guard və
      təkrarlana bilən fixture factory qur; API E2E və legacy-data migration
      upgrade gate-lərini CI-yə daxil et.

## R1 — Security və tenant release blocker-ləri

- [x] Deleted workspace bütün builder və runtime girişini dərhal kəssin
      (SUSPENDED state R2 lifecycle ilə gələcək).
- [x] PUBLIC yalnız explicit read surface olsun; bütün mutation-lar active
      application membership və operation policy tələb etsin.
- [x] OAuth və password login vahid 2FA challenge pipeline-dan keçir
      (recovery assurance ayrıca hardening olaraq qalır).
- [x] Email verification pending self-registration membership-i aktivləşdirməzdən
      əvvəl cari workspace/application/publication və registration-role policy-ni
      row lock altında yenidən yoxlasın.
- [x] Permission grant actor-un effective permission ceiling-i ilə məhdudlaşsın;
      Root explicit bypass, system/security role-ları isə qorunsun.
- [x] Workspace member removal bütün descendant active/pending application
      membership-ləri eyni transaction-da suspend etsin.
- [x] Capability platform kill switch hər runtime manifest/bootstrap/requireActive
      axınında authoritative DB policy-si ilə mövcud runtime-ları da dayandırsın.
- [x] Frontend runtime/auth state application və request id ilə scope olunsun.

Release gate: cross-tenant və stale-session security suite tam yaşıl olmadan yeni
capability production-a çıxmır.

## R2 — Lifecycle, billing və entitlement bütövlüyü

- [ ] Workspace üçün `ACTIVE / SUSPENDED / DELETING / DELETED` state machine.
- [x] Application üçün owner-editable lifecycle ilə platform suspension-u ayır;
      RootOnly enforcement prior status/source/reason/actor/time saxlayır.
- [x] Domain suspension source/reason saxla; application delete/restore mapping
      statusunu dəyişmir və reactivation yalnız öz səbəbini geri açır.
- [x] SmartWeb subscription üçün vahid `PlatformBillingAccount` authority seç;
      workspace entitlement-i təsadüfi OWNER-dən çıxarılmasın.
- [x] Yeni legacy workspace checkout-u platform billing-dən ayır: checkout və
      pending manual activation `410 LEGACY_WORKSPACE_CHECKOUT_DEPRECATED`
      qaytarır, bütün UI keçidləri `/studio/plans` account billing-ə gedir.
- [ ] Mövcud legacy subscription-ların provider reconciliation/backfill cleanup-ı:
      bütün state-lər entitlement-neutraldır və account plana auto-promote/auto-refund
      edilmir. Cancel API `ACTIVE/TRIALING` üçün `cancelAtPeriodEnd` niyyətini,
      `INCOMPLETE/PAST_DUE` üçün immediate cancel-i audit+outbox ilə atomik yazır;
      paid invoice/transaction ledger-i saxlanır. Xarici provider refund/cancel və
      period-end executor tamamlanana qədər operator reconciliation tələb olunur.
- [x] TEST checkout production-da hard-disabled olsun.
- [x] Account overview və runtime eyni `ACTIVE/TRIALING + unexpired` effective
      subscription qaydasını istifadə etsin; expired account subscription dunning
      zamanı billing-account lock-u altında `PAST_DUE` edilsin.
- [x] Create/restore, invitation create/accept və account-plan downgrade
      limitlərini eyni transaction-da `PlatformBillingAccount` row lock-u ilə qoru;
      valid pending invitation seat rezerv etsin, accept öz invite-ını təkrar saymasın.
- [x] Upload zamanı storage entitlement-i və billing-account səviyyəli usage eyni
      account lock-u altında yenidən oxunsun; downgrade impact storage-ı da bloklasın.
- [ ] Plan/price/entitlement versiyalansın; mövcud subscriber tarixçəsi dəyişməsin.
- [ ] Payment, subscription, invoice, audit və outbox atomik state machine olsun.

## R3 — Versioned data və release platforması

- [x] `Release` UI snapshot, schema snapshot və capability manifest-i birlikdə saxlasın.
- [x] Hosted/public discovery metadata-sı active release-ə pinlənsin; paralel publish
      bir bootstrap daxilində UI və capability version-larını qarışdırmasın.
- [x] Release update və direct delete DB-də bloklansın; yalnız parent application
      lifecycle cascade-i tarixçəni silə bilsin.
- [x] Runtime record resolver yalnız active release schema-sını oxusun.
- [x] Generic field schema change workflow:
      `PROPOSED -> VALIDATED -> BACKFILLING -> READY -> ACTIVE | FAILED`.
- [x] Required/unique/index/search/sort strengthening üçün bounded impact
      preview, 1–500-lük resumable authoritative backfill, write fence və
      non-destructive rollback.
- [ ] Constraint zəiflətmə, type change və relation migration üçün dual-schema
      forward/reverse adapter workflow-u.
- [ ] Integer daxil bütün field constraint-lər server və database-də tətbiq edilsin.
- [ ] Tenant-owned graph üçün composite foreign key-lər əlavə olunsun.
- [ ] PostgreSQL RLS və request transaction tenant context-i tətbiq edilsin.
- [x] Record update `{ version }`, DELETE isə `{ expectedVersion }` optimistic
      contract-ı tələb etsin.
- [ ] Relation cardinality, required relation və delete policy DB səviyyəsində qorunsun.

## R4 — Vertical/Plugin SDK və domain-package contract

SmartWeb core-a sabit biznes sahəsi əlavə etmir. Yeni sahə yalnız ayrıca package
olaraq, generic capability və extension port-larından istifadə etməklə qurulur.
Package mövcud olmadıqda core build, boot, migration və runtime tam işləməlidir.

### Package manifest və lifecycle

- [ ] Stable package key/version, core compatibility və dependency manifest-i.
- [ ] Explicit install, validate, activate, suspend, upgrade, export və retire
      lifecycle-ı; gizli auto-install yoxdur.
- [ ] Package-owned permission, route, event və config namespace-ləri.
- [ ] Package data/migration ownership və uninstall üçün non-destructive impact
      preview, export və backup-approved cleanup contract-ı.
- [ ] Published release package manifest-ini immutable snapshot kimi saxlasın;
      platform kill switch və installation statusu dərhal revocation versin.

### Generic extension port-ları

- [ ] Core package kodunu import etmədən provider registry contribution qəbul etsin.
- [ ] Authorization, principal mapping, command policy və projection üçün
      vertical-neutral extension interface-lər yaradılsın.
- [ ] Extension failure fail-closed, tenant-scoped, observable və audit olunan olsun.
- [ ] Static dependency rule core-dan vertical package importunu CI-də bloklasın.
- [ ] Package-siz regression suite generic appointments daxil bütün core
      workflow-ların müstəqil işlədiyini sübut etsin.

### Generic scheduling

- [x] Capability səviyyəsində appointment request, availability və generated slot API.
- [x] Reserve/confirm/reschedule/check-in/complete/cancel/no-show commands.
- [x] Provider/customer overlap transaction lock-ları.
- [ ] Room/resource allocation üçün vertical-neutral resource reservation modeli.
- [ ] Reminder job-ları və delivery statusu.

Retired SmartCare prototipi current runtime və ya SDK nümunəsi deyil. Tarixi
contract arxivdə saxlanılır; onun migration/cədvəlləri phase 1-də yalnız data
itkisinin qarşısını almaq üçün inertdir və ayrıca export/backup təsdiqli
forward-only migration-dan əvvəl silinmir.

## R5 — Builder və capability ekosistemi

- [ ] Server-provided capability map ilə bütün frontend action-ları guard et.
- [x] Workspace member/invitation/ownership UI-ni tamamla: Owner/Admin hierarchy,
      optimistic role/remove/transfer, recent-auth, quota CTA, auth-preserving
      acceptance route-u və validated mail queue delivery-si.
- [ ] Draft capability manager ilə published runtime endpoint-lərini ayır.
- [ ] Workflow/approval engine və signed webhook delivery.
- [ ] Durable notification delivery, retry, dead-letter və per-recipient status.
  Workspace/application invite transaction-u ilə queue enqueue arasında qalan
  crash window-u encrypted transactional delivery outbox və operator resend/status
  axını ilə bağla; API-ni DB commit olub mail job yaranmadığı halda qeyri-müəyyən
  nəticədə qoyma.
- [ ] Realtime chat və video yalnız relationship authorization hazır olduqdan sonra.
- [ ] Payments, PDF/e-sign, maps və external API provider-lərini graduation
      gate-ləri ilə mərhələli burax.

## R6 — Production və scale

- [ ] Same-origin gateway, host-only cookie və branded recovery flow.
- [ ] Custom domain DNS revalidation, TLS automation və takeover cooldown.
- [ ] Queue/job idempotency, retry, dead-letter və operator replay UI.
- [ ] Structured logs, traces, metrics, SLO və alert-lər.
- [ ] Backup/restore drill, PITR, retention və legal hold.
- [ ] Load, chaos, concurrency və tenant-isolation testləri.
- [ ] Zero-downtime migration və rollback runbook.

## Cari icra sırası

1. R0 test baseline və R1 release blocker-ləri.
2. R2 billing/lifecycle və R3 immutable release.
3. Generic release-safe schema operator/observability gate-ləri.
4. Vertical/Plugin SDK, extension port-ları və domain-package lifecycle contract-ı.
5. SDK-dan istifadə edən ayrıca, core-dan birtərəfli asılı domain paketləri.
6. Capability ecosystem və production scale.

Yeni feature bu ardıcıllığı yalnız ayrıca risk qərarı ilə qabaqlaya bilər.
