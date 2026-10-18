# Tam database kataloqu

## Ümumi sahə qısaltmaları

`audit`: `created_at timestamptz`, `updated_at timestamptz`, lazım olduqda actor sahələri. `soft`: `deleted_at timestamptz?`, `deleted_by uuid?`. Bütün JSON sahələr server-side schema validation keçir.

## IAM və identity

### `users`

`id uuid PK`; `username citext`; `normalized_username text`; `email citext`; `normalized_email text`; `password_hash text?`; `phone_e164 text?`; `email_verified_at timestamptz?`; `phone_verified_at timestamptz?`; `status UserStatus`; `lockout_end timestamptz?`; `failed_login_count int default 0`; `security_stamp uuid`; `token_version int default 1`; `default_language_id uuid? FK languages`; audit + soft + `version int`.

Unique: normalized username/email, phone when non-null. Index: `(status,deleted_at)`. User hard-delete edilmir.

### Profil və preference

- `user_profiles`: `id`, `user_id UNIQUE FK users`, ad/soyad/avatar/birthDate/gender/timezone/country/city/address/postalCode/bio, audit.
- `languages`: `id`, `code UNIQUE`, `name`, `is_default`, `is_active`; partial unique one default.
- `user_settings`: `id`, `user_id UNIQUE`, `language_id`, theme/timezone/date/time/currency, audit.
- `notification_preferences`: `id`, `user_id UNIQUE`, email/sms/push/marketing/security booleans, channel JSON, audit.
- `user_claims`: `id`, `user_id`, `type`, `value`, audit; unique `(user_id,type,value)`.

### Platform IAM kataloqu

- `iam_modules`: `id`, `code UNIQUE`, `name_key`, icon/order, `is_system`, `is_active`, audit.
- `permissions`: `id`, `module_id`, `code UNIQUE`, `name_key`, description_key/group/action, system/active, audit, version.
- `roles`: `id`, `name`, `normalized_name UNIQUE`, description, priority, color, system/root/default/active, audit + soft + version. Partial unique `is_root=true`, `is_default=true AND active`.
- `user_roles`: `(user_id,role_id) PK`, assigned_by/at, reason.
- `role_permissions`: `(role_id,permission_id) PK`, granted_by/at. Root üçün row yoxdur.
- `role_claims`: `id`, `role_id`, type/value, audit; unique `(role_id,type,value)`.

### Credential/session

- `devices`: `id`, `user_id?`, fingerprint hash, model/vendor/platform, first/last seen, audit; unique `(user_id,fingerprint_hash)` when non-null.
- `sessions`: `id`, `user_id`, `device_id?`, status, IP/location/browser/OS/platform/deviceType/userAgent, created/lastActivity/expires/revoked timestamps, revoke reason, token_version_at_issue. Index `(user_id,status,expires_at)`.
- `refresh_tokens`: `id`, `session_id`, `user_id`, `family_id uuid`, `token_hash UNIQUE`, `parent_token_id?`, `replaced_by_token_id?`, expires/used/revoked timestamps, revoke reason, created IP. Index `(family_id)`, `(session_id,revoked_at)`.
- `oauth_accounts`: `id`, `user_id`, provider, provider_user_id, provider_email/avatar, token metadata (provider token encrypted only if needed), linked/last_login; unique `(provider,provider_user_id)`.
- `email_verification_tokens`: id/user/tokenHash unique/purpose/expires/used/superseded/created.
- `password_reset_tokens`: same pattern plus requested IP.
- `two_factor_secrets`: id/user unique/encrypted secret/status/enabledAt/keyVersion/audit.
- `recovery_codes`: id/twoFactorId/codeHash unique/usedAt/createdAt.
- `auth_challenges`: id/user/applicationId?/type/ticketHash/status/attempts/expires/context JSON/audit; 2FA və short-lived flows.
- `login_histories`: id/userId?/identifierHash/sessionId?/applicationId?/IP/location/device/browser/OS/success/failureCode/risk JSON/createdAt.
- `revoked_jtis`: id/jti unique/user/session/expires/reason; yalnız dərhal access-token revoke tələb edən hallar.

## Workspace və builder

- `workspaces`: id/name/slug unique/status/owner_user_id/default_language_id/panel_mode, audit + soft + version.
- `workspace_memberships`: id/workspace_id/user_id/role/status/joined_at, audit; unique active `(workspace_id,user_id)`.
- `workspace_invitations`: id/workspace_id/email_normalized/role/token_hash unique/status/expires/invited_by/accepted_by, audit.
- `subscriptions`: id/workspace_id/provider/customer/subscription IDs/status/plan_code/period/cancel timestamps, audit.
- `entitlements`: id/workspace_id/application_id?/key/value JSON/source/effective period; unique active scope+key.
- `usage_counters`: id/workspace_id/application_id?/key/period/value/updatedAt; unique scope+key+period.

## Application core

- `applications`: id/workspace_id/name/slug/status/type/is_canonical/visibility/access_mode/registration_mode/default_language_id/current_draft_id?/published_version_id?/theme_id?/audit+soft+version. Unique `(workspace_id,slug)`.
- `workspaces.panel_mode`: `SINGLE|MULTIPLE`; dashboard topology source-of-truth.
- `applications.is_canonical`: workspace/type üçün aktiv əsas aggregate marker-i.
  PostgreSQL partial unique index `(workspace_id,type) WHERE is_canonical AND
deleted_at IS NULL` paralel ikinci canonical create-i bloklayır. Legacy
  non-canonical rows data itkisi olmadan saxlanılır.
- `application_memberships`: id/application_id/user_id/status/is_owner/application_profile JSON/joinedAt/audit; unique `(application_id,user_id)`.
- `application_invitations`: id/application/email/roleIds JSON/tokenHash/status/expires/inviter/acceptedBy/audit.
- `application_roles`: id/application_id/name/normalized_name/description/priority/system/owner/default/active/audit+soft+version; unique `(application_id,normalized_name)`, partial one owner/default.
- `application_permissions`: id/application_id/module_key/code/name/description/action/system/active/audit+version; unique `(application_id,code)`; `*` row yaradılmır.
- `application_role_permissions`: composite role+permission, granted metadata.
- `application_member_roles`: composite membership+role, assigned metadata.
- `application_record_policies`: id/application_id/role_id?/permission_code/scope ALL|OWN|ASSIGNED|TEAM|CUSTOM_FILTER/filter JSON/audit.

### Retired SmartCare storage — phase 1 inert retention

`PatientProfile`, `PractitionerProfile`, `CareTeamAssignment`, əlaqəli enum-lar
və `CapabilityAppointment.patientProfileId/practitionerProfileId` tarixi
SmartCare prototipindən qalan fiziki schema obyektləridir. Onlar current
SmartWeb runtime contract-ının, generic appointment provider-inin və ya yeni
application quruluşunun hissəsi deyil.

Phase 1 qaydası:

- SmartCare route/service/config/UI yoxdur; tarixi obyektlər biznes authority-si
  deyil, yeni sətir/link yaradılmır, mutation olunmur və response-a çıxmır;
- runtime yalnız authorization widening və səssiz data itkisini önləyən minimal
  migration guard üçün legacy config və nullable appointment-link metadata-sını
  oxuya bilər;
- tarixi migration dəyişdirilmir və cədvəllər mövcud məlumatı dağıdıcı şəkildə
  itirməmək üçün müvəqqəti saxlanılır;
- yeni SmartCare profili, assignment-ı və appointment profil link-i yaradılmır;
- generic appointment authority-si `providerMembershipId` və
  `customerMembershipId` üzərində qalır; availability və bütün lifecycle
  funksiyaları klinik profil olmadan işləyir;
- published appointment config-də `requireCareRelationship` exact `false` və ya
  absent olduqda generic runtime işləyir; `true` və malformed dəyər
  `APPOINTMENT_LEGACY_CONFIG_MIGRATION_REQUIRED` ilə fail-closed bloklanır;
- legacy profile reference-i olan appointment response-da həmin ID-ləri göstərmir
  və reschedule zamanı `APPOINTMENT_LEGACY_LINK_MIGRATION_REQUIRED` qaytarır.

Phase 2 yalnız ayrıca owner/operator təsdiqi ilə icra olunur:

1. Retained sətirlər tenant-scoped formatda export edilir, count/hash qeyd olunur.
2. Production backup və restore drill uğurla yoxlanır.
3. Aktiv appointment installation-ları versioned API ilə suspend → legacy
   config-i tam safe config-lə əvəz et → activate → republish ardıcıllığında
   neutralize edilir; UI yoxdur və direct SQL update qadağandır.
4. Yeni forward-only migration yalnız bundan sonra qalan retired config açarını
   təmizləyir və nullable appointment profil reference-lərini export-dan sonra
   ayırır.
5. Foreign key/index/sütunlar, sonra üç cədvəl və yalnız onlara aid enum-lar
   drop edilir.
6. Tətbiq olunmuş SmartCare migration faylları silinmir və yenidən yazılmır.

Tarixi model kontraktı yalnız arxivdədir:
[RETIRED SmartCare identity](../archive/verticals/smartcare/SMARTCARE-IDENTITY.md).

### Panel və settings

- `panels`: id/application_id/key/name/slug/layout_type/theme_override JSON/default_page_id?/access_policy JSON/order/system/active/audit+soft+version; unique `(application_id,slug)`.
- `application_settings`: application_id PK, branding/general/security/localization/retention JSON bölmələri, audit+version.
- `application_locales`: id/application_id/code/name/default/active; unique app+code, partial one default.
- `application_translations`: id/application_id/locale/namespace/key/value/version; unique app+locale+namespace+key.
- `themes`: id/workspace_id?/application_id?/name/tokens JSON/system/audit+version.

## Domain və auth branding

- `domain_mappings`: id/workspace_id/application_id/hostname_normalized/type/status/verification_token_hash/method/verified_at/tls_status/is_primary/redirect_to_primary/last_checked/failure/audit+soft+version; global unique active hostname, partial one primary/app.
- `auth_page_configs`: id/application_id/system_key/config JSON/audit+version; unique app+systemKey.
- `application_auth_settings`: application_id PK, registration/social providers/password policy/redirects/legal JSON, audit+version.
- `application_sessions`: id/application_id/membership_id/user_id/domain_id?/platform_session_id?/status/created/lastActivity/expires/revoked/IP/device metadata. Index app+user+status.

## Dynamic schema və records

- `data_models`: id/application_id/key/name/plural_name/status/ownership_mode/schema_version/audit+soft+version; unique `(application_id,key)`.
- `data_fields`: id/application_id/model_id/key/label/type/required/unique/default JSON/validation JSON/indexed/searchable/sortable/sensitive/system/status/order/audit+soft+version; unique `(model_id,key)`.
- `data_relations`: id/application_id/key/source_model_id/target_model_id/type/source_field_id?/target_field_id?/required/on_delete/status/audit+soft+version; unique `(application_id,key)`.
- `application_records`: id/application_id/model_id/schema_version/data JSONB/owner_id?/assigned_to?/created_by/updated_by/timestamps/deleted_at/version. Index app+model+deleted, owner, assigned; partition-ready.
- `record_relations`: id/application_id/relation_id/source_record_id/target_record_id/created metadata; unique relation+source+target; relation-specific cardinality unique indexes.
- `record_index_values`: id/application/model/record/field/value_text/value_numeric/value_time/value_bool; only configured indexed fields, typed indexes.
- `record_unique_values`: application/model/field/value_hash üzrə dataset-wide unique registry; record+field də unikaldır.
- `file_assets`: id/workspace/application/storage_key/original_name/mime/size/checksum/status/access/createdBy/timestamps/deletedAt; unique storageKey.
- `file_asset_references`: id/asset_id/record_id/field_id/position/created_at; unique `(record_id,field_id,position)`, asset usage və təhlükəsiz delete invariant-i.

Relation soft-delete `record_relations` edge-lərini dərhal purge etmir. Yeni
active release deprecated relation-u policy-dən çıxarır; retained edge bağlı
record silinəndə cleanup olunur. Beləliklə immutable köhnə release identity-si
və data tarixçəsi publish zamanı səssiz itmir.

## Builder və publishing

- `application_drafts`: id/application_id/base_version_id?/revision/status/config_hash/createdBy/updatedAt/version; one active draft/app.
- `pages`: id/application_id/draft_id/panel_id/key/name/slug/type/system_key?/layout JSON/data_bindings JSON/access_policy JSON/status/audit+soft+version; unique draft+panel+slug; systemKey unique app.
- `components`: id/application/page/parent_component?/type/component_version/grid JSON/config JSON/bindings JSON/access_policy JSON/order/audit+soft+version.
- `navigation_items`: id/application/draft/panel/parent?/type/page_id?/label/icon/url/order/visibility JSON/audit+version.
- `published_versions`: id/application_id/version_number/status/snapshot JSONB/schema_hash/published_by/published_at/source_draft_revision/notes; unique app+number; immutable.
- `publish_jobs`: id/application/draft/idempotency/status/stage/progress/validation JSON/error/started/completed/actor; unique app+idempotency.
- `schema_change_plans`: id/application/model/field, status
  `PROPOSED|VALIDATED|BACKFILLING|READY|ACTIVE|FAILED`, source published/draft/
  model/field version-ları, nullable target version binding-ləri, immutable
  source/target constraint və backfill JSON snapshot-ları, impact, resumable
  cursor/counter-lər, stable failure metadata, optimistic version və lifecycle/
  rollback/activation actor-timestamp-ləri. Composite tenant/model/field/release
  FK-ləri, bir model üçün bir unresolved plan partial unique index-i, counter/
  timestamp check-ləri və legal transition/immutability trigger-i DB boundary-
  sində tətbiq olunur. Rolled-back plan `FAILED + rolledBackAt` terminal state-
  idir; activated release FK-si `RESTRICT`-dir. Ətraflı contract
  [SCHEMA-CHANGE-WORKFLOW.md](SCHEMA-CHANGE-WORKFLOW.md)-dədir.
- `preview_tokens`: id/application/draft/token_hash/status/expires/createdBy/usage limits.

## System features

- `notifications`: id/scope_type/scope_id/application_id?/user_id/type/title_key/body/data JSON/deep_link/status/created/read/expires. Index user+status+created.
- `audit_logs`: id/scope_type/scope_id/workspace/application/actor/subject/action/resource/resource_id/result/reason/request/session/domain/IP/client/before JSON/after JSON/error_code/created. Append-only, partition/retention-ready.
- `outbox_events`: id/aggregate_type/id/event_type/version/payload JSON/status/attempts/available/published/error/created. Index status+available.
- `idempotency_keys`: id/scope/actor/route/key/request_hash/status/response JSON/expires; unique scope+actor+route+key.
- `background_jobs`: id/type/scope/status/payload_ref/progress/attempt/error/timestamps.

### Platform integrations və transactional e-poçt

- `PlatformIntegration`: `id`, unique `kind`, nullable unique `activeSlot`,
  display/status/public config, AES-GCM credential ciphertext/IV/auth tag,
  credential fingerprint/mask/version, material `configurationVersion`,
  optimistic `version`, validation/error və actor/timestamp sahələri. Yalnız bir
  integration `MAIL_DELIVERY` slot-una sahib ola bilər; master key DB-də
  saxlanmır.
- `EmailDelivery`: provider/status, unique logical `idempotencyKey`, versioned
  HMAC `payloadHash` və `recipientHash`, message type, pinned
  `configurationVersion`, provider message ID, attempt/DB-time lease,
  dispatch/idempotency-window/uncertainty/block və lifecycle timestamp-ləri,
  safe error code/redacted metadata. Raw recipient, subject, body, auth token və
  provider secret bu ledger-də saxlanmır.
- `EmailDeliveryEvent`: optional delivery FK, provider event/message ID,
  normalized event/status, versioni metadata-da göstərilən HMAC payload hash,
  occurred/received/processed timestamp-ləri və redacted metadata. Provider event
  ID unikaldır; delivery silinəndə event relation-u `SET NULL` olur ki, müstəqil
  retention pəncərəsi qorunsun.

Status, constraint, hash rotation, dispatch uncertainty və webhook
reconciliation kontraktı [EMAIL-DELIVERY.md](EMAIL-DELIVERY.md)-dədir.

## Silinmə və retention

- Identity/workspace/application/model/page/record/file soft-delete.
- Join assignment-ləri aggregate lifecycle-a uyğun silinə bilər, audit qalır.
- Published version immutable və retention planına tabedir.
- Audit/outbox normal user CRUD ilə silinmir.
- Expired token/challenge/idempotency/preview background cleanup ilə purge olunur.
- E-poçt delivery ledger-i və provider event-ləri ayrıca, environment ilə idarə
  olunan retention pəncərələrindən sonra silinir; raw mail məzmunu ümumiyyətlə
  persist edilmir.
- Application purge scope üzrə record, relation, page, version, file və cache cleanup job-ları yaradır.
