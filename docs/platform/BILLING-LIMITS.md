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
applications.max
panels.max
models.max
fields_per_model.max
records.max
storage.bytes
workspace_members.max
application_users.max
audit.retention_days
versions.retention.max
custom_domain.enabled
custom_domains.max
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

Subscription default olaraq workspace-ə aiddir. Enterprise application-a ayrıca entitlement override verilə bilər. Platform Root-un texniki bypass-ı auditli support əməliyyatı olmalıdır, normal istifadəçi plan davranışını dəyişməməlidir.
