# Frontend üçün backend handoff

Bu sənəd root/admin paneli və Studio frontend-inin backend ilə inteqrasiyası üçün başlanğıc kontraktdır.

Builder Studio, Preview Runtime və Published Runtime UX/route sərhədinin source of truth-u
[BUILDER-STUDIO-UX.md](../platform/BUILDER-STUDIO-UX.md)-dir.

## Source of truth

- Swagger UI: `/docs`
- OpenAPI JSON: `/docs-json`
- API prefix: `/api`
- Lokal backend: `http://127.0.0.1:3000`
- Dəstəklənən dillər: `az`, `en`, `ru`
- Lokalizasiya olunan endpoint forması: `/api/{lang}/...`

Cari kontrakt `312 operation` və `147 schema` ehtiva edir. `npm run audit:openapi`
bu sayları, operation ID/tag əhatəsini və auth metadata-sını yoxlayır.

## Authentication

- Protected request: `Authorization: Bearer <accessToken>`.
- Refresh token rotation yalnız `POST /api/{lang}/auth/refresh` vasitəsilə aparılır; köhnə token təkrar istifadə edilməməlidir.
- `401` alındıqda frontend bir dəfə refresh cəhdi edib orijinal sorğunu təkrarlaya bilər; refresh də uğursuzdursa local auth state tam təmizlənməlidir.
- OpenAPI security kontraktı üç rejim göstərir: bearer tələb olunan, public (`security: []`) və optional bearer (`security: [{}, { bearer: [] }]`).
- Hosted runtime optional bearer-dir: public application anonim işləyir, private application member token-i tələb edir.
- Hosted `/api/{lang}/runtime/context` published snapshot-dan `landing: null | { enabled, visibility }` qaytarır; yalnız `null` portal fallback deməkdir, PRIVATE isə login gate göstərməlidir.
- Landing NAVIGATE action-larında daxili `targetPageId` əvəzinə təhlükəsiz `targetPageSlug` istifadə olunur; HIDDEN səhifə navigation-da görünmür, slug ilə birbaşa açıla bilər.
- Landing page slug-larında hosted shell route-ları `auth`, `portal` və `privacy-policy` rezervdir; backend create/update zamanı `LANDING_PAGE_SLUG_RESERVED` qaytarır.
- Signed file content endpoint-i URL token ilə public-dir; digər file endpoint-ləri bearer tələb edir.

## Request və xəta qaydaları

- JSON request-lərdə `Content-Type: application/json` istifadə edilir.
- Fayl upload-u `multipart/form-data`-dır.
- Client istəsə `x-request-id` göndərə bilər; backend hər cavabda `x-request-id` qaytarır.
- DTO-da olmayan field göndərildikdə request `400` ilə rədd olunur.
- Xəta envelope-u sabitdir:

```json
{
  "success": false,
  "statusCode": 409,
  "code": "DOMAIN_ERROR_CODE",
  "message": "Localized message",
  "errors": [],
  "path": "/api/az/...",
  "requestId": "uuid",
  "timestamp": "ISO-8601"
}
```

Frontend qərarları yalnız `message` mətninə görə verməməlidir; status və stabil `code` istifadə olunmalıdır.

## Multi-tenant scope

- Platform IAM endpoint-ləri root/admin panelinə aiddir.
- Workspace və application endpoint-lərində URL-dəki `workspaceId`/`applicationId` scope-un mənbəyidir.
- Request body-də göndərilən ID authorization sübutu deyil.
- Eyni user bir neçə platform roluna və bir neçə workspace/application membership-ə malik ola bilər.
- Application `SIMPLE` və `RBAC` access mode-ları frontend-də fərqli idarə olunur; effektiv hüquqlar `/applications/{id}/access/me` ilə alınır.

## Route və layout sərhədi

```text
/admin/*  → platform admin state/layout
/studio/* → workspace/application builder state/layout
preview   → draft runtime state + preview banner
runtime   → published application state/layout
```

- Runtime layout Admin/Studio sidebar və header komponentlərini import etmir.
- Preview və live eyni runtime page/component renderer-i istifadə edir.
- Builder Redux state runtime page render etmək üçün source of truth ola bilməz.
- Studio application navigation-da record data, application users/RBAC, notifications və audit səhifələri olmur;
  bunlar runtime system/page səthləridir.
- Field/relation modalı context cədvəlin `modelId`-sini caller-dan alır və istifadəçidən yenidən seçmə tələb etmir.
- Panel daxilində page creation eyni qayda ilə `panelId` context-i daşıyır.

## Live connection

- Socket.IO namespace: `/live`
- Socket.IO path: `/api/socket.io`
- Access token handshake auth-da göndərilir.
- Uğurlu bağlantıda `live:ready`, auth problemi zamanı `live:error` gəlir.
- Domain event-lərin deduplication açarı event `id`-dir; çatdırılma modeli `at-least-once`-dır.
- Session revoke olduqda həmin sessiyanın socket-i server tərəfindən disconnect edilir.

## Application capability center

- Kataloq `GET /api/{lang}/capabilities/catalog` endpoint-indən alınır.
- Frontend capability kartını yalnız `installable: true` olduqda quraşdırıla
  bilən əməl kimi göstərməlidir.
- `CORE` maddələr mövcud application nüvəsidir və installation button-u
  göstərməməlidir.
- `PLANNED` maddələr roadmap kimi görünə bilər, lakin aktiv button və ya
  “işləkdir” mətni göstərməməlidir.
- Quraşdırma wizard-ı əvvəl
  `POST /applications/{applicationId}/capabilities/eligibility` çağırmalı,
  provider/config/panel/rol problemlərini ayrı göstərməlidir.
- Installation həmişə `DRAFT` başlayır. Frontend activation-u ayrıca, açıq
  əməl kimi təqdim etməli və hər mutation-da cari `version` göndərməlidir.
- Panel və rol binding-ləri birlikdə
  `PUT /applications/{applicationId}/capabilities/{capabilityId}/bindings`
  vasitəsilə tam əvəzlənir.
- Uninstall iki addımlıdır: əvvəl `uninstall-preview`, sonra qaytarılan
  `impactToken`, cari `version` və `confirmation: "UNINSTALL"` ilə `DELETE`.
- Authenticated published bootstrap cari istifadəçiyə uyğun aktiv
  `capabilities` manifest-i qaytarır. Anonymous bootstrap hazırda boş
  capability siyahısı alır.
- Runtime manifest provider config-i və credential məzmununu frontend-ə
  qaytarmır.

Ətraflı kontrakt:
[APPLICATION-CAPABILITIES.md](APPLICATION-CAPABILITIES.md).

## SmartCare identity və klinik appointment axını

- Klinik şəxsiyyət generic member metadata-sından çıxarılmamalıdır. Bütün yollar
  `/api/{lang}` altındadır: cari member üçün
  `GET /applications/{applicationId}/smartcare/me`, Owner/Root idarəsi üçün
  `directory`, `patients`, `practitioners` və `care-team` endpoint-ləri istifadə
  olunur.
- SmartCare command-ləri optimistic `version` tələb edir. `409` cavabında client
  local form-u kor-koranə təkrar göndərməməli, server state-ni yenidən oxumalıdır.
- Appointment installation config-də yalnız boolean
  `requireCareRelationship: true` strict klinik rejimi aktiv edir. Bu rejimdə
  provider/slot/booking/reschedule və lifecycle command-ləri aktiv native
  profillər və appointment vaxtındakı care-team relationship olmadan fail-closed
  davranır.
- Lifecycle `PENDING -> CONFIRMED -> CHECKED_IN -> COMPLETED` ardıcıllığıdır.
  `NO_SHOW` yalnız başlamış `CONFIRMED` appointment üçün, reschedule isə yalnız
  `PENDING`/`CONFIRMED`, gələcək server-generated slot və cari `version` ilə
  mümkündür; reschedule statusu yenidən `PENDING` edir.
- Generic appointment response MRN, practitioner/licence nömrəsi kimi klinik
  identifikatorları qaytarmır. UI göstərmək üçün yalnız endpoint-in verdiyi
  minimum display sahələrindən istifadə etməlidir.

Tam authority və error kontraktı
[SMARTCARE-IDENTITY.md](SMARTCARE-IDENTITY.md)-dədir.

## Frontend implementasiya sırası

1. OpenAPI-dən typed API client yaratmaq.
2. Access/refresh lifecycle və tək-flight refresh mexanizmi qurmaq.
3. `/auth/me` nəticəsindən root/admin/customer panel seçimlərini çıxarmaq.
4. Workspace və application context store-larını ID scope ilə qurmaq.
5. Live socket-i yalnız valid access token-dən sonra qoşmaq.
6. Builder draft, optimistic `revision` və `409` conflict axınını tətbiq etmək.
7. Published/hosted runtime-ı draft builder state-dən ayrı saxlamaq.
8. Contextual Data Model Designer və PK/FK field-anchor diagramını qurmaq.
9. Preview token ilə müstəqil runtime shell-i açmaq və preview banner publish axınını qoşmaq.
10. Runtime navigation-u published bootstrap-dakı panel/page/system-page access nəticəsindən qurmaq.
11. Capability Center kataloqunu status-aware şəkildə göstərmək və yalnız real
    provider-backed `AVAILABLE/BETA` maddələr üçün installation wizard qurmaq.
