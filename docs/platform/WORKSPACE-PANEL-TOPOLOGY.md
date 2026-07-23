# Workspace və panel topologiyası

## Məqsəd

SmartWeb-də bir istifadəçinin qurduğu məhsul parçalanmış, bir-birindən xəbərsiz
dashboard-lar toplusu deyil. Workspace daxilində yaradılan sistem eyni auth,
istifadəçi, rol, məlumat modeli, real məlumat, domain və publish lifecycle-ını
paylaşan əlaqəli səthlərdən ibarətdir.

Bu sənəd `Workspace`, `Application`, `ApplicationPanel` və `Landing` anlayışlarının
sərhədini sabitləyir.

## Terminlər

### Workspace

İstifadəçinin layihə və sahiblik konteyneridir.

- `type=PERSONAL|COMPANY` yalnız sahiblik modelini bildirir.
- `panelMode=SINGLE|MULTIPLE` workspace-də qurulacaq dashboard sisteminin
  dəyişməz topologiyasını bildirir.
- Workspace panel rejimi yaradılarkən bir dəfə seçilir və sonrakı application
  wizard-da təkrar soruşulmur.

### Application

Workspace-in yayımlanan əsas sistemidir. Bir application aşağıdakı resursların
ortaq sahibidir:

- authentication və qeydiyyat qaydaları;
- application membership-ləri;
- rollar, icazələr və record scope-ları;
- məlumat modelləri, sahələr, əlaqələr və qeydlər;
- səhifələr və komponentlər;
- domain, draft, preview və publish versiyaları;
- dashboard panelləri.

Yeni workspace axınında bir canonical dashboard application yaradılır. İkinci
müstəqil dashboard application yaratmaq normal məhsul axını deyil.

### ApplicationPanel

Eyni application daxilində müəyyən auditoriya üçün dashboard görünüşüdür.

Nümunə:

```text
SmartLife workspace (MULTIPLE)
└── SmartLife application
    ├── Admin panel
    ├── Resident panel
    └── Operator panel
```

Bu panellər eyni məlumat bazasını və auth sistemini paylaşır. Onların fərqi
naviqasiya, səhifələr, komponentlər və giriş rollarıdır.

### Landing (future surface)

Landing dashboard paneli deyil. Gələcək mərhələdə application-a bağlı ayrıca
public surface kimi eyni domain/auth/schema kontekstindən istifadə edəcək.
Hazırkı topology dəyişiklikləri landing builder və runtime-ını implement etmir.
Gələcək landing-in mövcudluğu `SINGLE|MULTIPLE` dashboard sayını dəyişməyəcək.

## Dəyişməz qaydalar

1. `Workspace.type` və `Workspace.panelMode` ayrı anlayışlardır.
2. `panelMode` workspace yaradılarkən seçilir və application tərəfindən override
   edilmir.
3. Workspace-in yeni məhsul axınında yalnız bir aktiv canonical dashboard
   application-u olur.
4. `SINGLE` workspace-də application daxilində tam bir aktiv dashboard paneli
   olur.
5. `MULTIPLE` workspace-də application `RBAC` istifadə edir və istənilən sayda
   əlaqəli dashboard paneli yaradıla bilər.
6. Hər `MULTIPLE` panel üçün ən az bir audience role mövcud olmalıdır.
7. Eyni istifadəçiyə bir neçə panel role-u verilə bilər; bu halda istifadəçi həmin
   panellər arasında keçə bilər.
8. Application Owner bütün panellərə çıxış saxlayır.
9. Panel silinməsi ortaq schema və datanı silmir; yalnız panelə aid UI səthləri və
   audience binding-ləri təsirlənir.
10. Model, relation və record heç vaxt bir panelin şəxsi resursu sayılmır.
11. Page konkret panelə aiddir; page yaradılarkən panel seçimi UI-də açıq görünür.
12. Preview və publish bütün application snapshot-unu, yəni əlaqəli panelləri
    birlikdə versiyalayır.

## Yaradılma axını

### Workspace wizard

İstifadəçidən aşağıdakılar alınır:

- ad;
- optional slug;
- sahiblik: `Şəxsi` və ya `Şirkət`;
- sistem quruluşu: `Tək panel` və ya `Çox panel`.

Texniki rol və audience terminləri bu mərhələdə göstərilmir.

### Tək panel

1. Workspace `panelMode=SINGLE` ilə yaradılır.
2. Backend həmin workspace üçün canonical application yaradır.
3. Application daxilində `Admin panel` yaradılır.
4. Landing ayrıca gələcək surface kimi planlanır; bu mərhələdə yaradılmır.
5. İkinci dashboard paneli backend tərəfindən bloklanır.

Nəticə:

```text
Workspace
└── Application
    ├── Admin panel
    └── Landing surface (future)
```

### Çox panel

1. Workspace `panelMode=MULTIPLE` ilə yaradılır.
2. Canonical application avtomatik `RBAC` ilə yaradılır.
3. İlk `Admin panel` və onun audience role-u atomik yaranır.
4. Owner sonradan eyni application daxilində `Resident`, `Operator` və başqa
   panellər əlavə edir.
5. Hər yeni panel üçün default audience role atomik yaranır.
6. İstifadəçiyə verilən rollar onun görə biləcəyi panelləri müəyyən edir.

Nəticə:

```text
Workspace
└── Application (shared auth/schema/data/domain)
    ├── Admin panel       -> Admin audience role
    ├── Resident panel    -> Resident audience role
    ├── Operator panel    -> Operator audience role
    └── Landing surface (future)
```

## Frontend qaydaları

- Workspace kartından açılan sistem səhifəsi bir application-u və onun
  panellərini vahid məhsul kimi göstərir.
- Application mövcuddursa `Yeni dashboard` ayrıca application yaratmır.
- `Panellər` bölməsində bütün əlaqəli panellər, audience rolları və səhifə sayı
  görünür.
- `MULTIPLE` workspace-də `Panel əlavə et` həmin application-a
  `ApplicationPanel` əlavə edir.
- Səhifə yaradılarkən hansı panelə aid olduğu açıq seçilir.
- Runtime sidebar istifadəçinin icazəli panellərini qruplaşdırır.
- Eyni sistemdə iki role-u olan istifadəçi panellər arasında çıxış etmədən keçir.
- Legacy workspace-də bir neçə müstəqil application aşkar edilərsə UI onları
  səssiz şəkildə “əlaqəli panel” kimi göstərmir; migration tələb edən xəbərdarlıq
  verir.

## Backend qaydaları

- Application yaradılarkən `panelMode` workspace-dən miras alınır.
- Legacy client fərqli `application.panelMode` göndərərsə request rədd edilir.
- `MULTIPLE` üçün `accessMode=RBAC` server tərəfindən məcburi seçilir.
- Paralel canonical application create request-lərində yalnız bir request uğurlu
  olmalıdır.
- Publish compiler `SINGLE` application-da aktiv panel sayının tam bir olduğunu
  yoxlayır.
- Bütün panel audience dəyişiklikləri audit və outbox event yaradır.

## Legacy məlumatların keçidi

Köhnə versiyada Admin və Resident ayrıca application kimi yaradıla bilərdi. Onları
yalnız eyni workspace-də olduqları üçün avtomatik birləşdirmək təhlükəlidir:

- model və field key konfliktləri;
- membership və role fərqləri;
- page slug konfliktləri;
- domain və publish versiyası fərqləri;
- real record və file ownership fərqləri.

Ona görə migration iki mərhələlidir:

1. Yeni yaradılma axını dərhal düzgün canonical modelə keçir.
2. Legacy split sistem üçün əvvəlcə preview hazırlanır; konflikt yoxdursa əsas
   application saxlanılır, digər application-un paneli əsas application daxilində
   yaradılır və köhnə application arxivlənir.

Raw delete və səssiz data merge qadağandır.

## Qəbul meyarları

- SINGLE workspace ikinci application və ikinci dashboard panel yarada bilmir.
- MULTIPLE workspace-də Admin və Resident eyni `applicationId` daşıyır.
- Admin panelində yaradılmış model Resident panelində icazə verilmiş component
  vasitəsilə istifadə oluna bilir.
- Admin role-u olmayan Resident admin panelini bootstrap cavabında almır.
- Admin və Resident rolları birlikdə verilmiş istifadəçi hər iki paneli görür.
- Domain, auth, membership və publish version bütün panellər üçün ortaqdır.
- Workspace wizard panel rejimini yalnız bir dəfə soruşur.
- Application/Panel wizard workspace-də artıq verilmiş topologiya qərarını təkrar
  soruşmur.
