# Draft, publish və domain

## Version modeli

```text
Application
├── Draft (mutable)
└── PublishedVersion (immutable snapshot)
```

Snapshot bunları əhatə edir:

- application presentation metadata-sı (`name`, `slug`, `defaultLanguage`, `theme`);
- panels/navigation;
- pages/layout/components;
- data schema və relation metadata versiyası;
- access configuration reference;
- localization resources.

Runtime record data snapshot-a kopyalanmır.

Hosted context, public site discovery və public-registration branding canlı
`Application` presentation sütunlarına geri qayıtmır; aktiv release-in UI
snapshot-ını oxuyur. Visibility/access/registration mode kimi revocation və
təhlükəsizlik state-ləri canlı qalır. Bootstrap bir request üçün seçdiyi release
version-unu UI və capability manifest boyunca pinləyir.
`/sites/{slug}` route identity-si də yalnız active release-də publish olunmuş
slug-a baxır: draft slug növbəti publish-ə qədər route yaratmır, əvvəlki published
slug isə işləməyə davam edir. Ambiguous legacy published slug fail-closed `404` olur.

Release sətri update edilmir və parent application mövcud ikən birbaşa silinmir.
Application purge isə parent FK cascade-i ilə bütün release tarixçəsini silə bilər;
beləliklə aktiv version pointer-i direct delete ilə dangling qala bilməz.

## Publish pipeline

```text
Acquire publish lock
→ validate draft
→ reject unresolved PROPOSED/VALIDATED/BACKFILLING/FAILED schema plans
→ verify READY plan source/target version bindings
→ check entitlements
→ compile normalized snapshot
→ persist immutable version
→ activate READY schema plans
→ re-read locked application version/deletion/suspension authority
→ atomically switch active version
→ invalidate cache
→ emit outbox event
→ audit result
```

Publish uğursuz olduqda əvvəlki published version işləməyə davam edir. Final
activation `deletedAt != null` və ya `status=SUSPENDED` olduqda fail-closed
dayanır. Application row/advisory lock və optimistic version check paralel Root
suspension-un publish tərəfindən `ACTIVE` ilə overwrite edilməsinə imkan vermir;
rollback activation da eyni fence-i keçir.

Release-safe field backfill publish transaction-ında başlamır: operator onu
əvvəlcədən 1–500 record-luq resumable batch-lərlə `READY` vəziyyətinə çatdırır.
`READY` publish blocker deyil, lakin source published version, target draft
minimum provenance-i, model/field version və target constraint snapshot-ları
publish zamanı yenidən yoxlanır. Unrelated builder dəyişiklikləri planı stale
etmir: publish-in `expectedRevision` dəyəri planın `targetDraftRevision` dəyərindən
kiçik ola bilməz; affected model/field version və constraint-lər isə exact
qalmalıdır. Immutable release insert-i, planın `ACTIVE` olması və
application active version switch-i eyni transaction-da commit edir.

Plan siyahısını yeniləmək mümkün deyilsə frontend “plan yoxdur” fərz etməməli
və publish-i fail-closed saxlamalıdır. Tam kontrakt
[SCHEMA-CHANGE-WORKFLOW.md](../technical/SCHEMA-CHANGE-WORKFLOW.md)-dədir.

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

Bu release rollback-u schema plan rollback-u ilə eyni deyil. Non-ACTIVE schema
plan rollback-u target constraint/projection və activation niyyətini geri
çevirir, amma default-la doldurulmuş və canonicalized record dəyərlərinin əvvəlki
JSON preimage-ını bərpa etmir. `ACTIVE` plan immutable-dır; onun üçün köhnə
release-ə keçid ayrıca compatibility qərarı tələb edir.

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
- Suspend yalnız Root platform/billing/security əməliyyatıdır və tenant Owner,
  builder, publish, restore və domain mutation-u tərəfindən bypass edilmir.
- Root suspend prior status + source/reason/actor/time saxlayır; Root reactivation
  yalnız platform-origin səbəbi buraxıb exact prior statusu qaytarır.
- Published snapshot saxlanılır, amma runtime access siyasətə görə bloklanır.
- Soft delete domain statusunu dəyişmir; application authority fence-i bütün
  hosted/ID runtime və file content surface-lərini bağlayır.
