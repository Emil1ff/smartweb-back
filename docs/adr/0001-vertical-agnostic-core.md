# ADR-0001: Vertical-agnostic SmartWeb core

- Status: Accepted
- Date: 2026-10-18

## Context

SmartWeb multi-tenant no-code application builder-dir. Workspace, application,
IAM, data/schema engine, page builder, immutable publish/runtime, audit, outbox,
files və generic capability-lər fərqli biznes sahələrində istifadə olunan
platform primitivləridir. Hospital, klinika, məktəb, CRM və ya başqa sahə
SmartWeb-in məhsul kimliyi deyil.

Əvvəlki SmartCare prototipi domain davranışını generic appointment capability-si
və core modul graph-ı ilə birbaşa bağlamışdı. Bu, platformanın genişlənmə
istiqamətinə uyğun deyil.

## Decision

- Core yalnız vertical-agnostic primitive və capability-lər təqdim edir.
- Vertical/domain paketi core-un public contract və extension port-larından asılı
  ola bilər.
- Core heç vaxt vertical paketdən import, runtime injection, route, schema və ya
  biznes termini səviyyəsində asılı ola bilməz.
- Hər vertical ayrıca key, version, manifest, dependency, permission, migration,
  install/upgrade/retire və data export contract-ı daşımalıdır.
- Vertical yoxdursa core build, boot, migration və bütün generic workflow-lar tam
  işləməlidir.
- `scheduling.appointments` generic provider/customer/participant scheduling
  capability-sidir; heç bir sabit biznes sahəsinin modeli deyil.

Dependency istiqaməti dəyişməzdir:

```text
Vertical package -> documented core extension ports -> SmartWeb core
SmartWeb core -X-> vertical package
```

## Consequences

- SmartCare current runtime məhsulu deyil; onun controller, service, config və UI
  səthləri core-dan çıxarılır.
- SmartCare-a aid tarixi migration, cədvəl və nullable reference sütunları
  phase 1-də yalnız dağıdıcı data itkisini önləmək üçün inert saxlanılır. Runtime
  onları biznes authority-si kimi istifadə etmir, yeni sətir/link yazmır,
  mutation etmir və response-a çıxarmır; yalnız fail-closed migration guard üçün
  minimal legacy config/reference metadata-sını oxuya bilər.
- Fiziki DB silinməsi yalnız export, backup/restore yoxlaması və ayrıca təsdiqdən
  sonra yeni forward-only migration ilə ediləcək. Tətbiq olunmuş migration
  tarixçəsi yenidən yazılmayacaq.
- Yeni vertical yalnız Vertical/Plugin SDK və domain-package contract-ı
  tamamlandıqdan sonra core repository-yə inteqrasiya edilə bilər.

