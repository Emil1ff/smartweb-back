# Traceability və implementasiya qapıları

## Modul → əsas cədvəllər → API sənədi

| Modul | Əsas cədvəllər | Endpoint mənbəyi |
|---|---|---|
| Auth | users, sessions, refresh_tokens, challenges, OAuth, token tables | API-IAM |
| Permissions | iam_modules, permissions | API-IAM |
| Roles | roles, role_permissions, claims | API-IAM |
| Users | users aggregate, user_roles | API-IAM |
| Workspace | workspaces, memberships, invitations | API-PLATFORM |
| Application | applications, settings, panels, memberships | API-PLATFORM |
| Domain | domain_mappings, auth configs, app sessions | API-PLATFORM |
| Schema | data_models, fields, relations, change plans | API-BUILDER-RUNTIME |
| Records | records, relation edges, index values, files | API-BUILDER-RUNTIME |
| Builder | drafts, pages, components, navigation | API-BUILDER-RUNTIME |
| Publish | versions, jobs, preview tokens | API-BUILDER-RUNTIME |
| SmartCare | patient/practitioner profiles, care-team assignments, appointments | SMARTCARE-IDENTITY |
| Mail delivery | platform integrations, email deliveries/events | EMAIL-DELIVERY |
| System | notifications, audit, outbox | bütün API sənədləri |

## Hər endpoint üçün Definition of Ready

- [ ] route/method və public/auth scope bəllidir
- [ ] DTO normalization/validation bəllidir
- [ ] permission/ownership/record policy bəllidir
- [ ] read/write cədvəlləri bəllidir
- [ ] transaction/lock/idempotency qərarı bəllidir
- [ ] response mapper və status bəllidir
- [ ] stable error code-lar bəllidir
- [ ] audit/event/cache təsiri bəllidir
- [ ] rate limit/retention/security təsiri bəllidir

## Definition of Done

- [ ] migration və rollback/forward siyasəti
- [ ] repository scope testləri
- [ ] service invariant unit testləri
- [ ] real PostgreSQL integration/concurrency testləri
- [ ] authorization/IDOR e2e
- [ ] AZ/EN/RU success/error e2e
- [ ] Swagger DTO/response/error nümunələri
- [ ] audit/outbox assertion
- [ ] log secret/PII redaction testi
- [ ] metric/health təsiri

## Məcburi cross-cutting e2e ssenariləri

1. Empty DB migrate+seed → Root login → Root `*`.
2. Permission→Role→User assignment → allow/deny; Root mutation block.
3. Register→verify→login→refresh rotation→selected/all logout.
4. Workspace create→invite→ownership transfer→last-owner protection.
5. Application bootstrap bütün system page/panel/subdomain aggregate-i ilə atomikdir.
6. Application A user/record/token/domain ilə Application B-yə keçə bilmir.
7. Model→fields→relation→records→Table/Form binding→publish→runtime CRUD.
8. Breaking field/relation dəyişməsi impact plan olmadan publish edilmir.
9. Draft mutation canlı published version-u dəyişmir; rollback immutable yeni activation yaradır.
10. Custom domain verify→TLS→primary→branded login; Host poisoning/takeover bloklanır.
11. SIMPLE→RBAC migration ownership itirmir; RBAC permission/record scope işləyir.
12. Application soft delete domain/session/runtime access-i bağlayır; grace restore işləyir.
13. Eyni mail job-un paralel/retry dispatch-i bir provider send-i yaradır;
    ambiguous SMTP nəticəsi auto-resend edilmir, Resend webhook signature/replay,
    erkən event reconciliation və terminal event ordering fail-closed yoxlanır.
14. SmartCare profile və care-team mutation-ları application scope-dan çıxa
    bilmir; strict appointment booking/reschedule/transition aktiv native profil,
    vaxt-müvafiq relationship, optimistic version, audit və outbox ilə atomikdir.

## Açıq implementasiya ADR-ləri

Bu spesifikasiya davranışı bağlayır; aşağıdakı vendor/texnologiya seçimi implementasiyadan əvvəl qısa ADR tələb edir:

- UUIDv7 library və PostgreSQL generation yeri;
- JWT RS256/ES256 key provider;
- DNS/TLS edge provider;
- S3 və virus scan provider;
- JSONB indexed-field fiziki strategiyası;
- RLS session variable/context mexanizmi;
- registrar/payment provider;
- component config JSON Schema library.

ADR davranış invariant-lərini dəyişə bilməz; dəyişərsə əsas sənədlər də versionlanır.

