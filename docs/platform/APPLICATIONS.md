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
Owner lifecycle:
DRAFT_ONLY → ARCHIVED
ACTIVE ↔ MAINTENANCE
ACTIVE | MAINTENANCE → ARCHIVED
ARCHIVED → ACTIVE       (publishedVersion > 0)
ARCHIVED → DRAFT_ONLY   (publishedVersion = 0)

Platform enforcement:
any non-deleted owner state → SUSPENDED → exact previous state

Deletion overlay:
DRAFT_ONLY | ACTIVE | MAINTENANCE | ARCHIVED
  → SOFT_DELETED → exact previous state | PURGE_SCHEDULED
```

Application status ilə version status qarışdırılmır. `ACTIVE` application-ın
ayrıca draft və published version-u ola bilər. `DRAFT_ONLY → ACTIVE` yalnız
publish operation-ıdır; generic lifecycle update bunu edə bilməz.

Tenant Owner explicit owner lifecycle edge-lərini `{version,status}` ilə idarə
edir, amma `SUSPENDED`-ə daxil ola və ya ondan çıxa bilməz. Root suspend
`statusBeforeSuspension`, `suspensionSource`, `suspensionReasonCode`,
`suspendedAt` və `suspendedBy` saxlayır; Root reactivation exact previous statusu
qaytarır. Eyni state və qanunsuz edge fail-closed conflict-dir.

Application API hər authorized projection-da nested `lifecycle` və
`allowedActions` qaytarır. Deleted application üçün `lifecycle.restorableUntil`
server tərəfindən exact `deletedAt + 30 gün` kimi hesablanan UTC timestamp-dır;
deleted deyilsə `null`-dır. Frontend grace müddətini və icazəli action-ları
lokal status fərziyyəsi ilə yaratmır.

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
DRAFT_ONLY | ACTIVE | MAINTENANCE | ARCHIVED
  → deletedAt + deletedBy + statusBeforeDeletion
  → 30 günlük grace daxilində exact statusBeforeDeletion restore
  → PURGE_SCHEDULED → PERMANENTLY_DELETED
```

Delete və restore Owner + recent auth və optimistic application `version` tələb
edir. Delete preview tokenləri revoke edir və bütün publish/runtime/file
surface-lərini canlı authority fence-i ilə bağlayır. Domain mapping statusları
dəyişmir; restore də ayrıca suspend edilmiş domain-i aktivləşdirmir və revoke
edilmiş preview tokenləri geri qaytarmır. `SUSPENDED` application delete edilə
bilməz: əvvəlcə suspension-u yaradan platform authority hold-u araşdırıb uyğun
Root remediation/reactivation endpoint-i ilə buraxmalıdır.

Purge record, relation, version, file, cache və domain mapping-ləri background
workflow ilə təmizləyir. Audit və hüquqi retention ayrıca siyasətə tabedir.

