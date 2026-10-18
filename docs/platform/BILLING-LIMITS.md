# Billing, entitlement və usage

## Ayrılıq

```text
Entitlement → paket hansı imkanı verir?
Usage       → nə qədər istifadə olunub?
Limit       → maksimum nə qədər istifadə edilə bilər?
```

Plan yoxlamaları kodda səpələnmiş `if plan === ...` olmur. Mərkəzi entitlement service feature key ilə qərar verir.

## Feature/limit key-ləri

```text
workspaces.max
applications.max
application_panels.max
multi_panel.enabled
landing.enabled
landing.max
custom_domain.enabled
custom_domain.max
team_members.max
storage_mb.max
audit_retention_days
```

Aşağıdakı açarlar roadmap contract-ıdır, lakin hazırkı enforcement/seed hələ
tamamlanmayıb; aktiv sayılmır:

```text
models.max
fields_per_model.max
records.max
application_users.max
versions.retention.max
custom_sender_domain.enabled
domain_purchase.enabled
rbac.enabled
automation.enabled
api_access.enabled
dedicated_database.enabled
```

## Usage qaydaları

- Counter mutation ilə atomik/etibarlı yenilənir və periodik reconciliation edilir.
- Limit aşılarkən mövcud data silinmir; yeni resource/mutation bloklanır.
- Read-only access mümkün qədər qorunur.
- Plan downgrade üçün impact preview və grace period verilir.
- Storage/record sayında gecikmiş counter təhlükəsiz oversubscription həddi ilə idarə olunur.
- Billing provider webhook-ları signature-validated və idempotentdir.

## Scope

Platform subscription default olaraq `PlatformBillingAccount`-a aiddir və hər
workspace explicit `billingAccountId` saxlayır. PERSONAL hesab hazırda əsas
axındır; ORGANIZATION tipi gələcək çoxistifadəçili commercial authority üçün
schema sərhədini dəyişmədən genişlənə bilər. Application-customer commerce ayrıca
payment domain olaraq qalır. Enterprise application-a ayrıca entitlement
override verilə bilər. Platform Root-un texniki bypass-ı auditli support
əməliyyatı olmalıdır, normal istifadəçi plan davranışını dəyişməməlidir.
