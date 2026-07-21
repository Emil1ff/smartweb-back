# Application və panel sistemi

## Application anlayışı

Application istifadəçinin yaratdığı tam dashboard sistemidir. “Dashboard” statistik ana səhifənin adı ola bilər; məhsul aggregate-i `Application` adlanır.

## Yaratma wizard-ı

```text
1. Application type: Dashboard
2. Name, slug və default language
3. Template/theme
4. Visibility: PUBLIC | PRIVATE
5. Access mode: SIMPLE | RBAC
6. Panel start: SINGLE | MULTIPLE
7. Registration: CLOSED | INVITE_ONLY | PUBLIC
8. Default panel və ilkin owner
```

Landing Page ayrıca application type olacaq, amma Dashboard MVP tamamlanmadan aktiv edilməyəcək.

## Application state

```text
DRAFT_ONLY
ACTIVE
MAINTENANCE
SUSPENDED
ARCHIVED
SOFT_DELETED
PURGE_SCHEDULED
```

Application status ilə version status qarışdırılmır. `ACTIVE` application-ın ayrıca draft və published version-u ola bilər.

## Panel

Panel fərqli auditoriya üçün navigation və layout sərhədidir:

```text
Application
├── Admin Panel
├── Vendor Panel
└── Customer Panel
```

Panel sahələri:

```text
id, applicationId, key, name, slug,
layoutType, themeOverride, defaultPageId,
accessPolicy, order, isActive, isSystem
```

Təkpanelli seçim yalnız bir default panel yaradır. Daxili model həmişə sonradan əlavə panel yaratmağa imkan verir.

## Panel qaydaları

- Application-da ən azı bir aktiv panel olur.
- Default panel silinməzdən əvvəl başqa default seçilir.
- Panel slug application daxilində unique-dir.
- Panel access page/component permission-dan əvvəl yoxlanılır.
- Eyni data model müxtəlif panellərdə fərqli səhifələrlə göstərilə bilər.
- Panel silinməsi səhifə və published link-lərə impact preview göstərir.

## Template və theme

Template aşağıdakı başlanğıc configuration-u verir:

- sidebar/topbar layout;
- typography, color token və spacing;
- table/form/card style;
- default panel/navigation;
- ilkin dashboard page blokları.

Template data modelinə sahib deyil və sonradan theme dəyişməsi record/page identity-ni silmir. Design token-lər tətbiq səviyyəsində, panel/page override isə məhdud şəkildə saxlanılır.

## Application deletion

```text
ACTIVE → SOFT_DELETED → 30 günlük grace period
       → RESTORED
       → PURGE_SCHEDULED → PERMANENTLY_DELETED
```

Purge record, relation, version, file, cache və domain mapping-ləri background workflow ilə təmizləyir. Audit və hüquqi retention ayrıca siyasətə tabedir.

