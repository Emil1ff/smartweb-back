# Platform API — Workspace, Application, Panel və Domain

## Workspace

| Endpoint                                         | Policy                     | Cədvəllər və transaction                                             |
| ------------------------------------------------ | -------------------------- | -------------------------------------------------------------------- |
| `GET /workspaces`                                | platform user              | workspaces + actor-only current membership id/role/version            |
| `POST /workspaces`                               | entitlement                | W workspace + Owner membership + audit/outbox; personal/company type |
| `GET /workspaces/{id}`                           | membership                 | workspace + membership + usage summary                               |
| `PATCH /workspaces/{id}`                         | Owner/Admin                | versioned identity/settings update                                   |
| `DELETE /workspaces/{id}`                        | Owner + recent auth        | L last owner; soft delete applications cascade workflow; purge job   |
| `POST /workspaces/{id}/restore`                  | Owner/platform policy      | grace/unique/status check                                            |
| `GET /workspaces/{id}/members`                   | Owner/Admin                | memberships + safe users cursor                                      |
| `POST /workspaces/{id}/invitations`              | Owner/Admin + member limit | invitation supersede/create + audit/outbox, sonra one-time mail job  |
| `GET /workspaces/{id}/invitations`               | Owner/Admin                | safe invitation registry; expired status computed                    |
| `DELETE /workspaces/{id}/invitations/{inviteId}` | Owner/Admin                | pending invitation revoke + audit/outbox                             |
| `POST /workspace-invitations/accept`             | invited identity           | L invite; membership upsert; invite consume; audit/event             |
| `PATCH /workspaces/{id}/members/{memberId}`      | hierarchy                  | role change; last Owner protected                                    |
| `DELETE /workspaces/{id}/members/{memberId}`     | hierarchy                  | last Owner/self rules; membership disable                            |
| `POST /workspaces/{id}/transfer-ownership`       | Owner + recent auth        | L workspace/all owners; old/new role atomik; audit/security email    |
| `GET /workspaces/{id}/usage`                     | Owner/Admin                | usage_counters + entitlements                                        |

Workspace dəvətində Owner `ADMIN|MEMBER`, Admin yalnız `MEMBER` rolu verə
bilər. Raw 256-bit base64url token database-də SHA-256 hash kimi saxlanır; açıq
token yalnız create response və mail queue-nun one-time delivery payload-unda
olur, audit/domain outbox/log-a yazılmır. Link validated `APP_FRONTEND_URL`
üzərində `/auth/workspace-invitation?token=...` kimi qurulur. Qəbul zamanı token
replay/expiry, authenticated email identity və `team_members.max` limiti row
lock altında yenidən yoxlanır.

Member role update/remove və ownership transfer cari membership version-u tələb
edir. Stale version `WORKSPACE_MEMBERSHIP_VERSION_CONFLICT` qaytarır; client son
snapshot-u yeniləməli, amma mutation-u avtomatik təkrarlamamalıdır. Member
removal descendant application membership-lərini eyni transaction-da suspend
edir. Ownership transfer yalnız `COMPANY` Owner və son 10 dəqiqədə təsdiqlənmiş
sessiya üçün icazəlidir.

Workspace list/detail xülasəsindəki `membershipRole` platform səviyyəli effektiv
authority-ni (`ROOT`, `PLATFORM_ADMIN` daxil) göstərir. Ayrı
`currentMembership` yalnız sorğunu edən istifadəçinin həmin tenant-dakı
`id/role/version` dəyərlərini və ya `null` qaytarır; digər üzvlərin məlumatını
açmır. Client MEMBER self-leave və Root-un real Owner membership-i ilə ownership
transferi üçün məhz bu optimistic metadata-nı istifadə edir.

## Applications

| Endpoint                                                       | Policy                                 | Cədvəllər və transaction                                                                                                                      |
| -------------------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /workspaces/{wid}/applications`                           | workspace member                       | applications + domain/publish summary                                                                                                         |
| `POST /workspaces/{wid}/applications`                          | `applications.max`, builder permission | app + settings + locales + default panel + draft + system pages/auth pages + owner membership + platform subdomain reservation + audit/outbox |
| `GET /applications/{id}`                                       | builder membership                     | aggregate summary, no runtime bulk data                                                                                                       |
| `PATCH /applications/{id}`                                     | Owner/Admin by field                    | presentation/settings update + optimistic `version`; lifecycle status qəbul edilmir                                                          |
| `POST /applications/{id}/lifecycle` `{version,status}`         | tenant Owner                           | explicit owner state matrix; application row lock; `SUSPENDED` həmişə rədd edilir; audit/outbox atomik                                       |
| `DELETE /applications/{id}` `{version}`                        | Owner + recent auth                    | soft delete; prior status/provenance; preview-token revoke; domain status dəyişmir                                                           |
| `POST /applications/{id}/restore` `{version}`                  | Owner + recent auth + 30-day grace     | exact prior application status restore; domain status və revoked credentials dəyişmir                                                        |
| `POST /applications/{id}/duplicate`                            | entitlement + Idempotency-Key          | background copy metadata/draft; records optional explicit flag                                                                                |

Endpoint-lərin tam public prefix-i `/api/{lang}`-dır. Owner lifecycle üçün
qanuni matrix:

```text
DRAFT_ONLY → ARCHIVED
ACTIVE → MAINTENANCE | ARCHIVED
MAINTENANCE → ACTIVE | ARCHIVED
ARCHIVED → ACTIVE       yalnız publishedVersion > 0
ARCHIVED → DRAFT_ONLY   yalnız publishedVersion = 0
```

`DRAFT_ONLY → ACTIVE` yalnız publish operation-ına məxsusdur. Same-state,
cədvəldə olmayan edge və tenant tərəfindən `SUSPENDED`-ə daxil/çıxış `409`
qaytarır. Bütün lifecycle/delete/restore command-ləri cari application
`version`-unu tələb edir; stale request avtomatik retry edilmir.

### Platform application enforcement

| Endpoint                                                                 | Policy   | Davranış                                                                                                                   |
| ------------------------------------------------------------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/{lang}/platform/applications`                                  | RootOnly | cross-workspace operational list + lifecycle/provenance; tenant membership fallback yoxdur                                |
| `POST /api/{lang}/platform/applications/{applicationId}/suspend`         | RootOnly | body `{version,reasonCode}`; exact prior status və platform actor/reason/timestamp saxlanır; runtime/publish/file fence açılır |
| `POST /api/{lang}/platform/applications/{applicationId}/reactivate`      | RootOnly | body `{version}`; yalnız platform-origin suspension-u exact `statusBeforeSuspension` vəziyyətinə qaytarır                   |

Tenant Owner platform suspension-u generic update, owner lifecycle, publish,
delete/restore və ya domain mutation ilə aça bilməz. Root reactivation da
`LEGACY_UNKNOWN` və başqa causal source-u avtomatik buraxmır.

Authorized application projection-u ayrıca `lifecycle` envelope-u qaytarır:

```text
status, version, publishedVersion,
deletedAt, deletedBy, restorableUntil, statusBeforeDeletion,
suspendedAt, suspendedBy, suspensionSource, suspensionReasonCode,
statusBeforeSuspension
```

`restorableUntil` exact server-calculated UTC timestamp-dır
(`deletedAt + 30 gün`), application deleted deyilsə `null`-dır. Client grace
deadline-ını lokal hesablamır. Eyni response-dakı `allowedActions` actor və cari
state üçün server-authoritative əməliyyat siyahısıdır; UI statusdan action
icad etmir. Root platform list-i də həmin lifecycle/provenance contract-ını
qaytarır.

Soft delete application availability overlay-dir, domain lifecycle command-i
deyil. Delete `statusBeforeDeletion`, `deletedAt` və `deletedBy` saxlayır və
preview tokenləri geri dönməz şəkildə revoke edir, amma heç bir
`DomainMapping.status`-u dəyişmir. Restore 30 günlük grace-i row lock altında
yenidən yoxlayır, exact `statusBeforeDeletion`-ı qaytarır və domain statusu və
revoke edilmiş preview tokenləri özbaşına aktivləşdirmir. Mövcud identity
session-u saxlanılsa belə live application fence-i delete/suspension zamanı
ondan runtime access üçün istifadə etməyə imkan vermir.

`SUSPENDED` application üçün tenant update və delete fail-closed-dur; hold-u
silinmə yolu ilə bypass etmək olmaz. Suspension yalnız provenance-ə uyğun Root
reactivation/remediation-dan sonra owner lifecycle-a qaytarılır.

Stable lifecycle error-ları minimum bunlardır:

```text
APPLICATION_VERSION_CONFLICT
APPLICATION_STATUS_TRANSITION_INVALID
APPLICATION_ARCHIVE_RESTORE_TARGET_INVALID
APPLICATION_PLATFORM_SUSPENDED
APPLICATION_ALREADY_SUSPENDED
APPLICATION_SUSPENSION_SOURCE_MISMATCH
APPLICATION_ALREADY_DELETED
APPLICATION_NOT_DELETED
APPLICATION_RESTORE_WINDOW_EXPIRED        (410)
APPLICATION_DELETE_STATE_INVALID
```

Platform suspend `reasonCode` dəyəri 3–64 simvolluq uppercase stable code-dur
(`^[A-Z][A-Z0-9_]{2,63}$`); sərbəst mətn, token və ya PII həmin field-ə yazılmır.

### Application create atomik bootstrap

```text
applications
application_settings + application_auth_settings
application_locales(default)
application_memberships(owner)
panels(default admin panel)
application_drafts
pages(system profile/notifications/audit/settings + auth pages)
navigation_items
domain_mappings(platform subdomain)
audit_logs + outbox_events
```

Uğursuz addımda application yarımçıq qalmır. Ağır template materialization transaction sonrası idempotent job ola bilər, application `PROVISIONING` statusunda saxlanır.

### Application template/theme catalog

| Endpoint                                     | Policy                      | Davranış                                                             |
| -------------------------------------------- | --------------------------- | -------------------------------------------------------------------- |
| `GET /application-catalog`                   | authenticated platform user | yalnız active, version-lı template/theme catalog və contract version |
| `POST /application-catalog/templates`        | Root                        | strict model/field/page blueprint validation; audit/outbox           |
| `PATCH /application-catalog/templates/{key}` | Root + optimistic version   | custom template metadata/definition/status; built-in immutable       |
| `POST /application-catalog/themes`           | Root                        | strict colors/typography/shape design-token contract; audit/outbox   |
| `PATCH /application-catalog/themes/{key}`    | Root + optimistic version   | custom theme metadata/tokens/status; built-in immutable              |

Application create zamanı template və theme transaction daxilində active registry-dən resolve olunur.
Application `templateKey/templateVersion`, `themeKey/themeVersion` və resolved theme snapshot saxlayır.
Template model, system field, səhifə, component və RBAC permission-ları application bootstrap transaction-ının
bir hissəsidir; validation və ya materialization xətasında heç bir yarımçıq aggregate qalmır. Theme dəyişimi
də registry snapshot + strict override merge + application optimistic version ilə aparılır.

## Panels və navigation

| Endpoint                                           | Policy                   | Cədvəllər və davranış                                           |
| -------------------------------------------------- | ------------------------ | --------------------------------------------------------------- |
| `GET /applications/{id}/panels`                    | builder read             | panels + default/page counts                                    |
| `POST /applications/{id}/panels`                   | Developer/Editor + limit | draft-bound panel + navigation root; slug unique                |
| `GET /applications/{id}/panels/{pid}`              | builder read             | panel/navigation/pages summary                                  |
| `PATCH /applications/{id}/panels/{pid}`            | Editor                   | version; system/security fields allow-list                      |
| `DELETE /applications/{id}/panels/{pid}`           | Developer                | last/default/linked page impact block; soft delete              |
| `PUT /applications/{id}/panels/{pid}/navigation`   | Editor                   | validate tree/no cycle/page ownership; full-set revision update |
| `POST /applications/{id}/panels/{pid}/set-default` | Developer                | L application/current panel; atomic default switch              |

## Dynamic schema impact

| Endpoint                                                                    | Policy                  | Davranış                                                                                      |
| --------------------------------------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------- |
| `POST /applications/{id}/models/{modelId}/deletion-impact`                  | application Owner/Admin | active record/relation, draft/published binding və RBAC permission təsirini hesablayır        |
| `POST /applications/{id}/models/{modelId}/fields/{fieldId}/deletion-impact` | application Owner/Admin | record JSON value, index/unique projection və builder binding təsirini hesablayır             |
| `POST /applications/{id}/relations/{relationId}/deletion-impact`            | application Owner/Admin | silinəcək runtime record edge-ləri və draft/published reference-ləri hesablayır               |
| uyğun `DELETE` endpoint-i                                                   | application Owner/Admin | `version + impactToken + confirmation` tələb edir; row lock altında impact yenidən hesablanır |

Preview cavabı `blockers`, `warnings`, `destructive`, dependency count/path-ləri, cari resource version-u,
opaque impact token və `DELETE_MODEL`, `DELETE_FIELD` və ya `DELETE_RELATION` confirmation mətnini qaytarır.
Token və ya version köhnəlibsə mutation `409` ilə dayanır. Model record/relation və aktiv draft binding olduqda,
field aktiv draft binding olduqda confirmation blocker-i keçə bilmir. Relation silinməsi record edge-lərini eyni
transaction daxilində fiziki silir; field isə deprecated edilir və mövcud record JSON dəyəri rollback üçün qorunur.

## Application membership/access

| Endpoint                                                             | Mode                                           | Cədvəllər və davranış                                                                                           |
| -------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `GET /applications/{id}/members`                                     | root və ya aktiv app Owner                     | aktiv/soft-deleted membership, safe user profile və app roles                                                   |
| `GET /applications/{id}/invitations`                                 | root və ya aktiv app Owner                     | invitation metadata; raw token və hash qaytarılmır                                                              |
| `POST /applications/{id}/invitations`                                | root və ya aktiv app Owner                     | əvvəlki pending invite supersede; SHA-256 hash persistence; raw token yalnız bir dəfə response-da               |
| `DELETE /applications/{id}/invitations/{iid}`                        | root və ya aktiv app Owner                     | pending invitation revoke; audit/outbox                                                                         |
| `POST /application-invitations/accept`                               | invited authenticated email                    | row lock; membership upsert/reactivate; RBAC default role; invite consume atomik                                |
| `GET /applications/{id}/registration`                                | public + ACTIVE/published/PUBLIC mode          | branded registration üçün təhlükəsiz application metadata; digər mode/status 404                                |
| `POST /applications/{id}/registration`                               | public + rate limit                            | platform user + pending app membership + RBAC default role + session + audit/outbox atomik                      |
| `POST /applications/{id}/registration/join`                          | verified authenticated user + PUBLIC mode      | active membership create; suspended/removed self-reactivation bloklanır                                         |
| `PATCH /applications/{id}/registration`                              | root və ya aktiv app Owner                     | optimistic version + draft revision; CLOSED/INVITE_ONLY/PUBLIC dəyişimi audit/outbox ilə                        |
| `PATCH /applications/{id}/members/{mid}`                             | root və ya aktiv app Owner                     | ACTIVE/SUSPENDED və optimistic version; paralel last-owner lock                                                 |
| `DELETE /applications/{id}/members/{mid}`                            | root və ya aktiv app Owner                     | soft delete/suspend; paralel last-owner lock                                                                    |
| `GET /applications/{id}/permissions`                                 | RBAC + root/app Owner                          | active application permission catalog                                                                           |
| `GET /applications/{id}/roles`                                       | RBAC + root/app Owner                          | roles, permission detail və assignment counts                                                                   |
| `POST/PATCH/DELETE /applications/{id}/roles...`                      | RBAC + root/app Owner                          | normalized app-scoped identity; optimistic version; system/default/owner immutable; in-use delete guard         |
| `PUT /applications/{id}/roles/{rid}/permissions`                     | RBAC + root/app Owner                          | yalnız həmin app-in aktiv permission ID-ləri; atomic full replacement və version lock                           |
| `PUT /applications/{id}/members/{mid}/roles`                         | RBAC + root/app Owner                          | yalnız active USER membership və non-owner app roles; atomic full replacement və version lock                   |
| `GET /applications/{id}/access/me`                                   | active app membership/root                     | effective roles, permission codes, virtual owner status; no cross-tenant fallback                               |
| `GET /applications/{id}/runtime/bootstrap`                           | active app membership/root + published version | permission-filtered panels/pages, effective access context; draft data is never read                            |
| `GET /applications/{id}/runtime/panels/{panelSlug}/pages/{pageSlug}` | panel → page → component/action access chain   | immutable published page/schema payload; denied page is 404, denied components/actions are omitted              |
| `GET/PUT /applications/{id}/record-policies`                         | advanced RBAC                                  | validate model permission and safe filter AST                                                                   |
| `POST /applications/{id}/access-mode/preview`                        | Owner/root                                     | deterministic counts, retained config, draft/published policy blockers, expected version + opaque impact token  |
| `POST /applications/{id}/access-mode`                                | Owner/root + recent auth                       | row lock + version/token/confirmation; SIMPLE→RBAC idempotent bootstrap, reverse retention; audit/outbox atomik |

## Settings və localization

| Endpoint                                           | Cədvəllər                      | Davranış                                                                 |
| -------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------ |
| `GET/PATCH /applications/{id}/settings`            | application_settings           | section-based permission; versioned; security change may revoke sessions |
| `GET/PUT /applications/{id}/locales`               | locales/translations           | one default; removing used locale impact check                           |
| `GET/PUT /applications/{id}/translations/{locale}` | translations                   | namespace/key bulk upsert; draft revision                                |
| `GET/PATCH /applications/{id}/auth-settings`       | auth settings/page configs     | registration/provider/legal redirect validation                          |
| `GET/PATCH /users/me/application-settings/{appId}` | membership profile/preferences | application membership profile; personal only                            |

## Domain

| Endpoint                                            | Policy                      | Cədvəllər və flow                                            |
| --------------------------------------------------- | --------------------------- | ------------------------------------------------------------ |
| `GET /applications/{id}/domains`                    | Owner/Admin                 | domain_mappings status/TLS, no raw token                     |
| `POST /applications/{id}/domains`                   | `custom_domain.enabled/max` | normalize/global unique; challenge hash; pending row + audit |
| `POST /applications/{id}/domains/{did}/verify`      | Owner/Admin, rate limit     | DNS async/sync check; verified → TLS job; `202`              |
| `POST /applications/{id}/domains/{did}/set-primary` | ACTIVE only                 | L app/domains; partial unique switch; cache/OAuth/link event |
| `PATCH /applications/{id}/domains/{did}`            | Owner/Admin                 | redirect flag/presentation-safe config                       |
| `DELETE /applications/{id}/domains/{did}`           | Owner/Admin + `{version}`   | Root-suspended hostname reservation rədd edilir; primary fallback tələb olunur; intrinsic status saxlanaraq soft-delete olunur |
| `GET /domains/search`                               | domain purchase entitlement | registrar read/cache; availability not reservation           |
| `POST /domains/purchase`                            | Owner+billing+idempotency   | order/subscription/payment/provider workflow; async state    |
| `POST /domains/{id}/renew`                          | owner/billing               | registrar idempotent renewal + subscription/audit            |

Gateway runtime `Host → domain_mappings(ACTIVE) → non-deleted/non-suspended
application → published_version`; unknown Host default tenant-a düşmür. Domain
mapping-in `ACTIVE` olması application authority fence-ni əvəz etmir.

Platform subdomain runtime endpoint-ləri:

- `GET /{lang}/runtime/bootstrap`
- `GET /{lang}/runtime/panels/{panelSlug}/pages/{pageSlug}`

Bu endpoint-lərdə `applicationId` client-dən alınmır; tenant yalnız normalize edilmiş HTTP `Host` və aktiv
`DomainMapping` ilə müəyyən edilir. PUBLIC application anonim oxuna bilər, PRIVATE application isə aktiv application
membership tələb edir. Naməlum, suspend, publish edilməmiş və silinmiş mapping eyni təhlükəsiz `404` cavabını qaytarır.

Application `SUSPENDED` və ya soft-deleted olduqda həm Host-based, həm ID-li
runtime/bootstrap/registration/capability surface-ləri fail-closed bloklanır.
Eyni qayda file metadata/upload/access-url və artıq verilmiş signed content token-
in stream edilməsi zamanı canlı şəkildə yenidən yoxlanır. Publish/rollback
activation final transaction-da application row/version/status-u yenidən
yoxladığı üçün paralel Root suspension-u `ACTIVE` ilə overwrite edə bilməz.

## Record runtime authorization

- Workspace membership application runtime membership-i əvəz etmir; authenticated runtime request üçün aktiv `ApplicationMembership` tələb olunur.
- SIMPLE mode aktiv USER üçün model əməliyyatlarını açır, amma `SHARED/OWNER/ASSIGNED` record scope-u hər query və mutation-da qalır.
- RBAC mode `modelKey.View/Create/Update/Delete` permission code-larını list/query/aggregate/detail/relation/create/update/delete axınlarında yoxlayır.
- Application OWNER və platform root virtual manager access alır. Assignment owner/assignee yalnız həmin application-un aktiv member-i ola bilər.
- Relation read hədəf modelin `View` permission-ını ayrıca tələb edir. `Export` permission-u yaradılır, lakin export endpoint-i ayrıca mərhələdə aktivləşdiriləcək.

## System pages runtime ownership

- Profile: platform `UserProfile` dəyişmir; application görünüşü `ApplicationMemberProfile` ilə membership-ə bağlanır.
- Preferences: `ApplicationMemberPreference` locale/timezone və notification seçimlərini application üzrə saxlayır.
- Notifications: `Notification.applicationId` platform inbox-u ilə application inbox-unu sərt ayırır.
- Audit: `AuditLog.applicationId` tenant scope-dur; SIMPLE Owner/all, member/own; RBAC-da `system.audit.View`.
- Settings: personal user settings və owner-only `ApplicationSystemSetting` ayrı endpoint/policy-dir.

| Endpoint                                                           | Policy                   | Davranış                                                                                |
| ------------------------------------------------------------------ | ------------------------ | --------------------------------------------------------------------------------------- |
| `GET/PATCH /applications/{id}/system/profile`                      | aktiv application member | self profile; application setting edit-i söndürə bilər; version `0` create contract-dır |
| `GET/PATCH /applications/{id}/system/preferences`                  | aktiv application member | self locale/timezone/notification preferences; optimistic version                       |
| `GET/PATCH /applications/{id}/system/settings`                     | application Owner/root   | application operational defaults; optimistic version + audit/outbox                     |
| `GET /applications/{id}/system/notifications`                      | aktiv application member | yalnız həmin application və cari user recipient row-ları                                |
| `PATCH /applications/{id}/system/notifications/{recipientId}/read` | recipient                | application + user scope birlikdə yoxlanır                                              |
| `POST /applications/{id}/system/notifications/read-all`            | aktiv application member | yalnız cari application inbox-u dəyişir                                                 |
| `POST /applications/{id}/system/notifications/send`                | application Owner/root   | `ALL` və ya membership ID əsaslı `SELECTED`; audit/outbox atomik                        |
| `GET /applications/{id}/system/audit`                              | aktiv member             | Owner/all, SIMPLE member/own, RBAC permission/all; append-only read projection          |

## Workspace-owned panel topology

`POST /workspaces` body-si `panelMode=SINGLE|MULTIPLE` qəbul edir. Bu seçim
immutable workspace topology-sidir. `POST /workspaces/{wid}/applications`
application mode-u həmin workspace-dən inherit edir:

- `SINGLE` → bir canonical DASHBOARD aggregate + dəqiq bir aktiv Admin panel;
- `MULTIPLE` → bir canonical DASHBOARD aggregate + `RBAC` + application
  daxilində bir neçə role-a bağlı panel.

Application create body-sindəki `panelMode` yalnız geriyə uyğun contract
validation üçündür; fərqli dəyər `WORKSPACE_PANEL_MODE_MISMATCH` qaytarır.
Workspace-də aktiv canonical dashboard varsa ikinci create
`WORKSPACE_DASHBOARD_EXISTS` qaytarır. `GET .../applications` response-u
`workspace.panelMode`, `canonicalApplicationId` və `legacyApplicationCount`
qaytarır.

Landing ayrıca gələcək `LANDING_PAGE` surface-dir. Admin/Resident kimi dashboard
panelləri landing application-ları deyil və eyni canonical DASHBOARD daxilində
yaradılmalıdır.
