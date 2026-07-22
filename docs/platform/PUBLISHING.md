# Draft, publish və domain

## Version modeli

```text
Application
├── Draft (mutable)
└── PublishedVersion (immutable snapshot)
```

Snapshot bunları əhatə edir:

- application presentation/settings;
- panels/navigation;
- pages/layout/components;
- data schema və relation metadata versiyası;
- access configuration reference;
- localization resources.

Runtime record data snapshot-a kopyalanmır.

## Publish pipeline

```text
Acquire publish lock
→ validate draft
→ calculate schema/data impact
→ check entitlements
→ compile normalized snapshot
→ run required data migration/backfill
→ persist immutable version
→ atomically switch active version
→ invalidate cache
→ emit outbox event
→ audit result
```

Publish uğursuz olduqda əvvəlki published version işləməyə davam edir.

## Preview

Preview draft configuration-u isolated URL/token ilə göstərir. Preview link müddətli, revoke edilə bilən və production search indexing-dən bağlıdır. Preview mutation-lar üçün ayrıca sandbox data və ya açıq xəbərdarlıqlı seçilə bilən data mode istifadə olunur.

Studio header-də `Preview` action-u `Yayımla` action-unun yanında yerləşir və runtime-ı yeni tabda açır. Preview
Studio/Admin shell-i deyil, live saytla eyni application renderer-i istifadə edir. Üstdə yalnız preview-yə aid
sabit banner görünür: draft revision, Studio-ya qayıt və publish action-u.

MVP `SCHEMA_ONLY` preview-dir: navigation/layout/schema görünür, production record mutation disabled olur.
Preview banner-dən publish uğurlu olduqda WebSocket event-i eyni tabı published manifestə keçirir, banner itir və
istifadəçi başqa səhifəyə atılmır. Uğursuzluqda banner qalır və validation/conflict göstərilir. Ətraflı contract
[BUILDER-STUDIO-UX.md](BUILDER-STUDIO-UX.md)-dədir.

## Rollback

Rollback köhnə configuration snapshot-ı yenidən aktiv edir. Əgər arada breaking data migration olubsa compatibility check və reverse/forward adapter tələb olunur. “Versiyanı dəyiş” əməliyyatı record-ları səssiz silmir.

## Domain mapping

Domain, branded authentication, cookie/session və OAuth-un tam kontraktı [DOMAINS-AUTH.md](DOMAINS-AUTH.md)-dədir. Bu bölmə publishing ilə domain activation arasındakı əlaqəni xülasə edir.

MVP:

```text
{applicationSlug}.smartweb.app
```

Sonra:

```text
dashboard.company.com
```

Custom domain axını:

1. domain əlavə edilir;
2. DNS ownership token verilir;
3. verification edilir;
4. TLS provision olunur;
5. mapping aktiv edilir;
6. periodic ownership check aparılır.

OAuth callback, CORS və redirect allow-list verified mapping-dən yaradılır. Open redirect və subdomain takeover testləri məcburidir.

## Maintenance və suspend

- Maintenance application sahibinin planlı rejimidir və xüsusi səhifə göstərir.
- Suspend platform/billing/security əməliyyatıdır və builder tərəfindən bypass edilmir.
- Published snapshot saxlanılır, amma runtime access siyasətə görə bloklanır.
