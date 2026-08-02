# Landing page səthi

## Qərar

Landing ayrıca `Application` deyil. Hər canonical dashboard application-ın eyni
schema, domain, theme, draft və publish lifecycle-ını paylaşan maksimum bir
landing səthi ola bilər.

```text
Workspace
└── canonical Application (DASHBOARD)
    ├── dashboard panels (1..n)
    ├── shared models, relations, theme, domain and published versions
    └── LandingSite (0..1)
        └── internal LANDING panel (exactly 1)
            └── public pages and presentational components
```

Bu model iki ayrı publish əməliyyatı arasında uyğunsuzluq, iki domain
rezervasiyası və landing-dən dashboard schema-sının təsadüfən sızması riskini
aradan qaldırır. Daxili landing panel ID-si builder API kontraktında göstərilmir.

## Persistensiya və invariantlar

- `ApplicationPanel.surfaceType`: `DASHBOARD | LANDING`; mövcud və yeni dashboard
  panelləri üçün default `DASHBOARD`-dır.
- `LandingSite.applicationId` və `LandingSite.panelId` unique-dir.
- `LandingSite(applicationId,panelId)` composite foreign key-i panelin məhz
  həmin application-a aid olmasını database səviyyəsində məcbur edir; read
  path-ləri də legacy/corrupt cross-application sətrini fail-closed gizlədir.
- Bir application-da maksimum bir aktiv `LANDING` paneli partial unique index
  ilə də qorunur.
- Landing panel `isDefault=false`, `isActive=true`, `isSystem=true` olur.
- Landing panelə audience role və dashboard access policy verilmir.
- Landing görünürlüğü `LandingSite.visibility` (`PUBLIC | PRIVATE`) ilə idarə
  olunur; application dashboard görünürlüğündən asılı deyil.
- Landing-in tam bir home səhifəsi olmalıdır. Home səhifə silinə və başqa home
  seçilmədən home statusundan çıxarıla bilməz.
- Landing və dashboard eyni `ApplicationDraft` revision-u və eyni atomik
  `PublishedVersion.snapshot`-ı paylaşır.
- Dashboard panel sayı, SINGLE/MULTIPLE qaydası, default panel və audience role
  hesablamaları yalnız `surfaceType=DASHBOARD` panellərini nəzərə alır.

## Builder API

Prefix: `/api/{lang}/applications/{applicationId}`.

| Method | Path | Davranış |
|---|---|---|
| `GET` | `/landing` | Landing metadata və səhifələri qaytarır; yoxdursa `landing:null` |
| `GET` | `/landing/templates` | Backend-in dəstəklədiyi template və component xülasəsini qaytarır |
| `POST` | `/landing` | Landing panel + home + seçilmiş template-i bir transaction-da yaradır |
| `PATCH` | `/landing` | Metadata, SEO, settings, visibility və enabled; optimistic `version` |
| `GET` | `/landing/pages` | Landing səhifələrini komponentləri ilə sıralı qaytarır |
| `POST` | `/landing/pages` | Yeni landing səhifəsi yaradır |
| `PATCH` | `/landing/pages/{pageId}` | Səhifəni optimistic `version` ilə yeniləyir |
| `DELETE` | `/landing/pages/{pageId}?version=n` | Home olmayan səhifəni soft-delete edir |

Komponent CRUD mövcud, panel ID tələb etməyən kontraktdan istifadə edir:

- `GET/POST /applications/{id}/pages/{pageId}/components`
- `GET/PATCH/DELETE /applications/{id}/pages/{pageId}/components/{componentId}`
- `PUT /applications/{id}/pages/{pageId}/components/layout`

Landing komponentində `binding={}` məcburidir və component-level dashboard
`accessPolicy` qəbul edilmir.

`surface_landing`, `surface-landing` və `landing_*` daxili identifikatorları
generic panel/page create path-lərində rezervdir. Beləliklə adi dashboard
resursu sonradan landing materialization-u bloklaya bilməz.

`seo.ogImageAssetId` yalnız həmin application-a aid, silinməmiş, `READY`
statuslu və `image/*` MIME tipli asset-ə işarə edə bilər.

## Template-lər

### `blank`

Yalnız təhlükəsiz 12-column home səhifəsi yaradır. İstifadəçi komponentləri
sıfırdan əlavə edir.

### `saas`

İlk istifadədə işlək başlanğıc materialı yaradır:

1. Navbar
2. Hero
3. Features
4. Testimonials
5. CTA
6. FAQ
7. Contact form definition
8. Footer

Template materialization landing və draft yaradılması ilə eyni transaction-dadır;
yarımçıq template saxlanmır. Bütün desktop/tablet/mobile grid placement-ləri
hazır və overlap-sizdir.

## Komponent sərhədi

Dashboard data komponentləri:

- `TABLE`, `FORM`, `DETAIL`, `STATISTIC`
- `dataSource=MODEL`
- yalnız `DASHBOARD` səhifəsində işləyir

Landing komponentləri:

- `HERO`, `TEXT`, `IMAGE`, `CTA`, `FEATURES`, `FAQ`, `TESTIMONIALS`,
  `CONTACT_FORM`, `NAVBAR`, `FOOTER`
- `dataSource=NONE`
- yalnız `LANDING` səhifəsində işləyir

Registry version, minimum grid ölçüsü, strict config allow-list, bounded arrays,
safe HTTP(S)/absolute path URL-ləri və typed navigation action-ları yoxlayır.
Publish compiler cross-surface komponenti, model binding-i, access policy-ni,
itmiş action target-i və grid overlap-i bloklayır.

`CONTACT_FORM` komponentinin sahə sxemi publish snapshot-da saxlanır. Public
runtime həmin sxemə uyğun submission qəbul edir; persistensiya, spam qoruması
və Studio inbox müqaviləsi aşağıdakı tamamlanmış builder bölməsində verilib.

## Preview və yayımlanmış runtime

Landing runtime dashboard runtime-dan ayrıdır:

- published direct: `/applications/{id}/runtime/landing/bootstrap`
- published page: `/applications/{id}/runtime/landing/pages/{pageSlug}`
- preview: `/preview/{token}/landing/bootstrap`
- preview page: `/preview/{token}/landing/pages/{pageSlug}`
- hosted: `/runtime/landing/bootstrap`
- hosted page: `/runtime/landing/pages/{pageSlug}`

Hosted root routing first reads `/runtime/context`. Its published-snapshot
contract is `data.landing = null` when no landing exists, otherwise
`data.landing = { enabled, visibility }`. A PRIVATE landing can therefore show
an authentication gate without exposing its page content. Landing NAVIGATE
actions return `targetPageSlug` instead of internal `targetPageId`; this also
supports direct links to HIDDEN pages while keeping them out of navigation.
Page slugs `auth`, `portal` and `privacy-policy` are reserved by the hosted
shell and are rejected on both create and update.

Preview draft revision token-inə bağlıdır, `no-store` və `noindex` qaytarır.
Published endpoint yalnız aktiv application-ın immutable published snapshot-ını
oxuyur. `LandingSite.enabled=false` olduqda public runtime mövcud deyil.

`enabled` və `visibility` builder-də draft konfiqurasiyadır: PATCH cavabında
dərhal görünür, lakin public/hosted runtime yalnız növbəti uğurlu publish-dən
sonra dəyişir. Frontend bu fərqi “Draft dəyişiklik” kimi göstərməli və live
status kimi təqdim etməməlidir.

Publish snapshot yaradarkən yalnız `DRAFT` səhifələr `ACTIVE` olur; `HIDDEN`
status qorunur. HIDDEN səhifə navigation-da göstərilmir, amma dəqiq slug ilə
birbaşa route edilə bilər. HIDDEN home publish validation-dan keçmir. Preview
editor isə DRAFT və HIDDEN səhifələri göstərir.

PUBLIC landing anonimdir. PRIVATE landing yalnız root və ya həmin application-da
aktiv membership olan istifadəçiyə açılır. Runtime cavabı yalnız aşağıdakı safe
materialı qaytarır:

PRIVATE landing üçün anonim direct/hosted sorğu mövcudluğu gizlətmək məqsədilə
stabil `404 LANDING_RUNTIME_NOT_FOUND` qaytarır; active member və platform Root
eyni route-da `200` alır.

- application adı, slug, dil və theme;
- landing title, description, SEO və presentation settings;
- səhifə navigation metadata-sı;
- seçilmiş səhifənin presentation komponentləri.

Models, fields, relations, access roles, permission codes, memberships, dashboard
panelləri və daxili landing panel ID-si landing runtime-a daxil edilmir.

## Publish yoxlamaları

Eyni publish əməliyyatı dashboard və enabled/disabled landing state-ni bir
snapshot-a salır. Compiler aşağıdakı hallarda publish-i dayandırır:

- orphan və ya birdən çox landing panel;
- inactive/default landing panel;
- landing audience role və ya dashboard access policy;
- home səhifənin olmaması və ya birdən çox olması;
- yanlış page layout;
- landing səhifəsində data komponenti;
- dashboard səhifəsində landing komponenti;
- landing komponentində model binding;
- component grid overlap və ya itmiş action target.

## 2026-08-02 tamamlanmış builder müqaviləsi

Bu bölmə yuxarıdakı köhnə mərhələ qeydlərini funksional baxımdan tamamlayır.

### Tək və çox səhifəli quruluş

- `LandingSite.structureMode` yalnız `SINGLE_PAGE` və ya `MULTI_PAGE` ola bilər.
- `SINGLE_PAGE` rejimində yalnız home səhifəsi mövcuddur. Navbar və CTA
  hərəkətləri `SCROLL_SECTION` ilə həmin səhifədəki `sectionKey`-ə sürüşür.
- `MULTI_PAGE` rejimində əlavə səhifələr yaradıla bilər. Navbar və CTA
  hərəkətləri `NAVIGATE` ilə hədəf `pageId`-yə, runtime-da isə təhlükəsiz
  `targetPageSlug`-a çevrilir.
- Birdən çox aktiv səhifəsi olan landing `SINGLE_PAGE` rejiminə keçirilmir;
  əvvəlcə artıq səhifələr silinməlidir.
- Tək səhifəli landing-də ikinci səhifə yaratmaq backend invariantı ilə
  bloklanır; bu yalnız UI məhdudiyyəti deyil.

### Bölmələr və hərəkətlər

- Hər presentational komponentin `sectionName` və unikal `sectionKey` dəyəri
  var. Builder yeni komponent əlavə ediləndə bölmə adını istifadəçidən alır,
  açarı avtomatik yaradır və komponentin sırasını landing sırası kimi saxlayır.
- Dəstəklənən hərəkətlər: `SCROLL_SECTION`, `NAVIGATE`, `AUTH_LOGIN`,
  `AUTH_REGISTER`, `OPEN_URL`.
- `AUTH_LOGIN` və `AUTH_REGISTER` hosted shell-in uyğun auth route-larına
  aparır. `OPEN_URL` yalnız təhlükəsiz HTTP(S) ünvanını qəbul edir və istəyə
  görə yeni tabda açıla bilər.
- Server action hədəfinin cari application-a və uyğun landing rejiminə aid
  olduğunu yoxlayır. Client-dən gələn kor və ya itmiş hədəf saxlanmır.

### Kontakt formu və mesaj inbox-u

`CONTACT_FORM` artıq yalnız vizual sxem deyil. Yayımlanmış landing-də form:

- yalnız komponentdə elan edilmiş sahələri qəbul edir;
- required, email, tip və ölçü yoxlamalarını serverdə təkrar edir;
- honeypot və `8 sorğu/dəqiqə` limiti ilə qorunur;
- nəticəni `LandingSubmission` kimi `NEW` statusunda saxlayır.

Public submit route-u:

`POST /api/{lang}/applications/{applicationId}/runtime/landing/pages/{pageSlug}/submissions`

### Privacy-aware analitika

Canlı landing səhifəsi yalnız yayımlanmış immutable snapshot-da mövcud olan
hadisələri qəbul edir:

- `POST /api/{lang}/applications/{applicationId}/runtime/landing/pages/{pageSlug}/events`
  yalnız `PAGE_VIEW` və real component/action-a uyğun `CTA_CLICK` qəbul edir;
- `FORM_SUBMISSION` brauzerdən qəbul edilmir, yalnız etibarlı form müraciəti eyni
  database transaction-da saxlanıldıqda artırılır;
- raw IP, user-agent, email və başqa ziyarətçi identifikatoru analytics cədvəlində
  saxlanılmır; məlumat UTC gün üzrə aggregate edilir;
- Studio sahibi və administratoru son 30 günü və ya maksimum 366 günlük intervalı
  `GET /api/{lang}/applications/{applicationId}/landing/analytics` ilə görə bilir.

Hesabat ümumi baxış/CTA/form saylarını, günlük dinamikanı, səhifə bölgüsünü və
ən çox istifadə olunan yayımlanmış action-ları qaytarır.

Studio owner/admin inbox route-ları:

- `GET /api/{lang}/applications/{applicationId}/landing/submissions`
- `PATCH /api/{lang}/applications/{applicationId}/landing/submissions/{submissionId}`

Mesaj statusları `NEW`, `READ`, `ARCHIVED`-dir. Status dəyişməsi optimistic
`version` və audit izi ilə qorunur.

### Yayımlama

Landing dashboard ilə eyni draft revision və atomik publish snapshot-dan
istifadə edir. Studio preview draft tokenini, canlı sayt isə immutable published
snapshot-u oxuyur. Buna görə preview publish etmədən işləyir, public domain isə
yalnız son uğurlu publish-i göstərir.
