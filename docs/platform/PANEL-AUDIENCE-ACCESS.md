# Workspace panel topologiyası və audience access

## Məqsəd

SmartLife kimi bir sistemdə `Admin`, `Resident`, `Operator` və digər dashboard-lar
ayrı saytlar deyil. Onlar eyni sistemin əlaqəli panelləridir və aşağıdakı
resursları ortaq istifadə edirlər:

- bir `Application` identity-si;
- bir məlumat modeli və relation qrafı;
- bir auth, membership və session sərhədi;
- bir domain/publish lifecycle;
- application-a məxsus rol və permission kataloqu.

İstifadəçinin aktiv application membership-i bütün panelləri görməsi demək
deyil. Runtime yalnız istifadəçinin audience rolları ilə kəsişən panelləri
qaytarır.

## Scope sərhədləri

```text
Workspace
├── panelMode: SINGLE | MULTIPLE       # qərarın source-of-truth-u
├── canonical DASHBOARD Application   # hazırkı builder aggregate-i
│   ├── shared models + relations + records
│   ├── shared auth + roles + permissions
│   ├── shared domain + versions
│   └── ApplicationPanel[]
│       ├── Admin
│       ├── Resident
│       └── Operator
└── LANDING_PAGE surface              # ayrıca gələcək mərhələ
```

- `Workspace.panelMode` workspace yaradılarkən seçilir və sonrakı application
  wizard-larında yenidən soruşulmur.
- `Application.panelMode` runtime/published snapshot üçün saxlanılan
  compatibility sahəsidir; create zamanı həmişə workspace-dən inherit olunur.
- Bir workspace/type üçün yalnız bir aktiv canonical application ola bilər.
  Hazırda create API yalnız canonical `DASHBOARD` yaradır.
- `Landing` dashboard paneli deyil. `LANDING_PAGE` enum-u gələcək surface üçün
  saxlanılır; hazırkı dəyişiklik landing builder-i implement etmir.
- Köhnə database-də bir workspace daxilində birdən çox dashboard varsa migration
  birini canonical seçir, digərlərini data itirmədən legacy saxlayır. Generic
  auto-merge edilmir.

## SINGLE

1. Workspace `panelMode=SINGLE` ilə yaradılır.
2. Canonical dashboard application yaradılarkən bir default Admin panel yaranır.
3. Application `SIMPLE` və ya tələb olunarsa `RBAC` access mode istifadə edə bilər.
4. İkinci panel yaratmaq API səviyyəsində bloklanır.
5. Publish compiler aktiv panel sayının dəqiq bir olduğunu yoxlayır.
6. Landing ayrıca surface-dir; dashboard daxilində ikinci panel sayılmır.

## MULTIPLE

1. Workspace `panelMode=MULTIPLE` ilə yaradılır.
2. Canonical dashboard avtomatik `RBAC` olur.
3. İlk Admin panel və onun audience role-u eyni transaction-da yaranır.
4. `Resident`, `Operator` kimi sonrakı panellər həmin application daxilində
   yaradılır; ayrıca Application yaratmır.
5. Hər panel üçün dedicated audience role atomik yaradılır.
6. Bir member bir neçə role daşıya və uyğun bir neçə panelə keçə bilər.

## Dəyişməz təhlükəsizlik qaydaları

1. Application Owner bütün panelləri görür.
2. `MULTIPLE` həmişə `RBAC` tələb edir.
3. Hər aktiv multi-panelin ən az bir audience role-u olmalıdır.
4. Adi member yalnız aktiv role assignment-larından biri panel audience
   role-ları ilə kəsişəndə paneli görür.
5. Panel, audience role, system pages, audit və outbox mutation-ları eyni
   transaction sərhədindədir.
6. Owner-only system pages audience role-dan asılı olmayaraq yalnız Owner-a
   görünür.
7. Model permission API capability-dir; ayrıca table page-in mövcudluğu ilə
   qarışdırılmır.
8. Permission-u olmayan component runtime payload-dan fail-closed çıxarılır.

## Concurrency və canonical invariant

Application create transaction-ı əvvəlcə Workspace sətrini `FOR UPDATE` ilə
kilidləyir. Sonra:

1. workspace topology-sini yenidən oxuyur;
2. aktiv canonical dashboard olub-olmadığını yoxlayır;
3. application, initial panel, membership, domain, draft, roles, system pages,
   audit və outbox-u atomik yaradır.

PostgreSQL partial unique index əlavə qoruma verir:

```sql
UNIQUE ("workspaceId", "type")
WHERE "isCanonical" = true AND "deletedAt" IS NULL
```

Paralel iki create request-dən yalnız biri qalib gəlir; digəri
`WORKSPACE_DASHBOARD_EXISTS` conflict-i alır. Canonical application soft-delete
ediləndən sonra workspace üçün yeni canonical dashboard yaradıla bilər.

## Legacy migration qaydası

Migration mövcud application-ları avtomatik birləşdirmir, çünki iki ayrı
aggregate-də model key-ləri, record-lar, domain-lər, memberships, publish
version-ları və role identity-ləri konflikt yarada bilər.

Migration:

- workspace mode-u aktiv application-lardan infer edir;
- multi-panel application varsa workspace-i `MULTIPLE` seçir;
- hər workspace/type üçün bir mövcud application-ı canonical işarələyir;
- qalan application-ları legacy/non-canonical saxlayır;
- heç bir model, record, user və ya domain silmir.

Legacy split-in real birləşdirilməsi ayrıca dry-run impact hesabatı və explicit
operator confirmation tələb edən gələcək əməliyyatdır.

## Acceptance halları

- Workspace mode-u application body-si ilə override edilmir.
- MULTIPLE workspace app-i body boş olsa belə `RBAC/MULTIPLE` yaranır.
- Admin və Resident eyni `applicationId`, model, auth və domain scope-dadır.
- İkinci dashboard application create `409 WORKSPACE_DASHBOARD_EXISTS` qaytarır.
- Paralel create yalnız bir canonical row yaradır.
- SINGLE workspace-də ikinci panel bloklanır və compiler rogue topology-ni
  publish etmir.
- Resident role Admin paneli bootstrap response-da almır.
- Admin + Resident rolları verilən member hər iki paneli alır.
