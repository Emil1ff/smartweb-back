# SmartWeb Platform — sənəd xəritəsi

Bu qovluq SmartWeb no-code application builder platformasının məhsul və texniki kontraktıdır. Platformanın kök identity sistemi ayrıca [Auth/IAM sənədində](../AUTH-IAM.md) təsvir edilir.

## Məhsul təsviri

SmartWeb istifadəçiyə kod yazmadan dashboard application yaratmağa imkan verir. İstifadəçi template seçir, panel və səhifələr yaradır, məlumat modelləri və relation-lar qurur, table/form/chart komponentləri yerləşdirir, preview edir və immutable versiya kimi publish edir.

SmartWeb vertical-agnostic multi-tenant application builder-dir. Hospital,
klinika, məktəb, CRM və digər biznes sahələri core məhsul deyil; onlar gələcəkdə
ayrıca domain package kimi qurula bilər. Core yalnız generic primitive və
capability-lər saxlayır və heç bir vertical package-dan asılı ola bilməz. Bu
sərhəd [ADR-0001](../adr/0001-vertical-agnostic-core.md)-də normativdir.

```text
Platform
└── Workspace
    └── Application
        ├── Panels
        ├── Data Models & Records
        ├── Pages & Components
        ├── End Users
        ├── Optional RBAC
        ├── System Pages
        └── Versions
```

## Sənədlər

| Mövzu | Sənəd |
|---|---|
| Builder Studio UX, müstəqil runtime, contextual schema və preview axını | [BUILDER-STUDIO-UX.md](BUILDER-STUDIO-UX.md) |
| Ümumi məhsul və domain arxitekturası | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Workspace və builder komandası | [WORKSPACES.md](WORKSPACES.md) |
| Workspace sahiblik modeli, vahid canonical sistem və SINGLE/MULTIPLE panel topologiyası | [WORKSPACE-PANEL-TOPOLOGY.md](WORKSPACE-PANEL-TOPOLOGY.md) |
| Application, panel və lifecycle | [APPLICATIONS.md](APPLICATIONS.md) |
| Data model, field, record və relation | [DATA-ENGINE.md](DATA-ENGINE.md) |
| Page builder, layout və komponentlər | [PAGE-BUILDER.md](PAGE-BUILDER.md) |
| Dashboard application-a bağlı public landing səthi | [LANDING-PAGE.md](LANDING-PAGE.md) |
| End-user access, SIMPLE/RBAC və record scope | [APPLICATION-ACCESS.md](APPLICATION-ACCESS.md) |
| Profile, Notifications, Audit və Settings | [SYSTEM-PAGES.md](SYSTEM-PAGES.md) |
| Draft, preview, publish, rollback və domain | [PUBLISHING.md](PUBLISHING.md) |
| Custom domain, branded login/register və OAuth routing | [DOMAINS-AUTH.md](DOMAINS-AUTH.md) |
| Paket, entitlement, usage və limitlər | [BILLING-LIMITS.md](BILLING-LIMITS.md) |
| Mərhələli implementasiya planı | [ROADMAP.md](ROADMAP.md) |
| Vertical-agnostic core dependency qərarı | [ADR-0001](../adr/0001-vertical-agnostic-core.md) |

## Məcburi sərhədlər

- Platform IAM ilə yaradılmış application-ın IAM sistemi eyni scope deyil.
- Workspace və Application hər məlumat sorğusunda sərt tenant sərhədidir.
- Application data modeli ilə səhifə/UI komponenti eyni obyekt deyil.
- Səhifələr arası deyil, məlumat modelləri arası relation qurulur.
- Builder draft dəyişiklikləri canlı versiyanı dərhal dəyişmir.
- Builder Studio ilə yaradılmış application runtime eyni layout/navigation səthi deyil.
- Field və relation creation cədvəl context-indən başlayır; istifadəçi eyni cədvəli modalda yenidən seçmir.
- Eyni iki cədvəl arasında maksimum bir aktiv relation olur, amma cədvəl istənilən qədər fərqli cədvəllə əlaqələnə bilər.
- Application RBAC opsionaldır; platform və builder təhlükəsizliyi opsional deyil.
- Audit yazılması söndürülmür.
- Application data üçün istifadəçi modelinə görə runtime Prisma migration yaradılmır.
- Core vertical package-dan import, route, schema və ya biznes terminologiyası
  səviyyəsində asılı ola bilməz.
