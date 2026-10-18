# Smart Back iş jurnalı

## 2026-10-18 — Vertical-agnostic core və SmartCare prototipinin retirement-i

- Məhsul sərhədi normativləşdirildi: SmartWeb hospital, klinika və ya başqa
  sabit biznes sisteminə yönəlmir. O, müxtəlif istiqamətlər üçün kod yazmadan
  tətbiq yaratmağa imkan verən vertical-agnostic, multi-tenant platformadır;
  core yalnız generic builder, data, IAM, publish/runtime və capability
  primitive-ləri daşıyır.
- SmartCare controller, service, policy, DTO, module və API audit səthləri
  core-dan çıxarıldı. Frontend də klinik profile/care-team UI və client-lərini
  çağırmır. `scheduling.appointments` provider/customer modeli ilə generic
  scheduling capability-si olaraq saxlanıldı və vertical profil/config
  authority-sindən ayrıldı.
- Dependency istiqaməti [ADR-0001](adr/0001-vertical-agnostic-core.md)-də
  sabitləndi: gələcək vertical package sənədləşdirilmiş core extension
  port-larından asılı ola bilər; core vertical package-dan asılı ola bilməz.
- Tətbiq olunmuş migration tarixçəsi dəyişdirilmədi. `PatientProfile`,
  `PractitionerProfile`, `CareTeamAssignment`, əlaqəli enum-lar və appointment
  profil reference-ləri phase 1-də yalnız data itkisini önləyən inert storage
  kimi saxlanılır. Current runtime onları biznes authority-si etmir, yeni
  sətir/link yazmır, mutation etmir və response-a çıxarmır; yalnız fail-closed
  migration guard üçün minimal legacy config/reference metadata-sını oxuyur.
  Fiziki silinmə yalnız tenant-scoped export, təsdiqlənmiş backup/restore drill
  və ayrıca forward-only migration ilə edilə bilər.
- Retired SmartCare kontraktı tarixi sübut kimi
  [arxivə](archive/verticals/smartcare/SMARTCARE-IDENTITY.md) daşındı. Əvvəlki
  Worklog release qeydlərindəki SmartCare nəticələri tarixidir və cari məhsul
  və ya runtime dəstəyi iddiası deyil.
- SmartCare audit fazası çıxarıldığı üçün current `audit:mvp` runner-i `27`
  mərhələ saxlayır. Cari OpenAPI baseline-ı `313 operation / 147 schema`-dır və
  `/smartcare/*` yolu daşımır; aşağıdakı current release gate-i bunu runtime
  auditi ilə yenidən təsdiqlədi.
- Transition safety explicit fail-closed-dur: retired published config açarı
  `true`/malformed olduqda `APPOINTMENT_LEGACY_CONFIG_MIGRATION_REQUIRED`, tarixi
  profil link-i olan appointment reschedule ediləndə isə
  `APPOINTMENT_LEGACY_LINK_MIGRATION_REQUIRED` qaytarılır. Config remediation
  versioned API ilə suspend → safe config replacement → activate → republish-dir;
  bu iş üçün UI və direct SQL shortcut yoxdur.
- Production-a qarşı read-only phase-1 preflight `0|0|0|0|0|0` qaytardı:
  legacy config açarı olan appointment installation `0`, strict `true` `0`,
  `PatientProfile` `0`, `PractitionerProfile` `0`, `CareTeamAssignment` `0` və
  legacy profil link-i olan appointment `0`. Bu ölçü həmin production snapshot-
  ına aiddir; gələcək deploy hər dəfə fresh count çıxarmalıdır.

Yoxlama:

- `npm run check` — Prisma generate/validate, ESLint, `93/93` suite daxilində
  `586/586` test və fresh production build uğurlu oldu. Rebuilt `dist`-də retired
  modul/route yoxdur; yalnız persisted legacy config-i fail-closed saxlayan bir
  `requireCareRelationship` guard-ı qalır.
- Generic appointment HTTP auditi authorization, slot/off-slot, concurrency,
  provider-change reschedule, optimistic conflict, transition vaxt pəncərələri
  və capability revocation üzrə `47` request-i uğurla yoxladı. OpenAPI auditi
  `313 operation / 147 schema` qaytardı və retired altı yolun olmadığını təsdiqlədi.
- Legacy upgrade gate-i təmiz test DB-də `50` legacy + `13` upgrade migration-ını
  tətbiq etdi. Backend AZ/EN/RU locale pariteti hər dildə `330` açar, production
  dependency audit-i `0` vulnerability və `git diff --check` təmiz nəticə verdi.

Deployment statusu:

- Code commit-i `11a53138c458e3d93ac7eb69e713fc5f46025ee4` backend
  `main` branch-inə push edildi. Azure VM-dəki təmiz `deploy-production`
  branch-i doğrulanmış Git bundle ilə exact həmin SHA-ya fast-forward olundu;
  server worktree-si deploy-dan sonra da təmiz qaldı.
- Pre-deploy və app/Nginx dayandırıldıqdan sonrakı final PostgreSQL dump-ları
  `/home/azureuser/backups/smart-back-20261018T185558Z-1871e43-to-11a5313`
  altında saxlanıldı. Hər ikisi `1,484,530` byte-dır və `sha256sum -c` ilə
  doğrulandı: ilkin dump
  `768674621c40310292d9d75f46386f4909dcea7b4d8797e907a45cd02349fc98`,
  final dump isə
  `c565f0d960d0c3f4006b9eb0ab9d53717820c9365ffd4e0ba8aaa67304ca330f`
  hash-ına malikdir. Backup qovluğu mode `700`, bütün iç artefaktlar mode `600`
  saxlanılır.
- Əvvəlki app image-i rollback üçün
  `sha256:45e57f52a4e062ea33cb85baa9a3c0080338dc3374f190e5bb8fd4afe63d49b9`,
  yeni production app image-i isə
  `sha256:4a4b05f6023aea0c8807fa5045e557a9014ba1d62c32f2925cbe28bbb24d953d`
  kimi doğrulandı. Release yeni migration daşımır; production `63` finished,
  `0` unresolved və ayrıca `1` tarixi rolled-back migration row-u ilə aktualdır.
- App, PostgreSQL və Redis healthy, Nginx running, app/PostgreSQL/Redis restart
  count-ları `0` qaldı. Origin və Netlify edge-də ready/OpenAPI probe-ları `200`,
  canlı OpenAPI `313 operation / 147 schema`, SmartCare yolu `0` və generic
  appointment provider yolu mövcud nəticə verdi. Dummy application üçün generic
  route auth-sız `401`, retired SmartCare route-u isə həm origin, həm edge-də
  `404` qaytardı.
- İlk post-deploy shell yoxlaması yanlış `/api/docs-json` origin yolunu çağırdığı
  üçün rollout artıq healthy olduqdan sonra non-zero bitdi; doğru origin yolu
  `/docs-json` ilə təkrar probe `200` qaytardı. Bu, deploy rollback-i və ya ikinci
  migration run-u tələb etmədi.
- GitHub Actions run `39156317669` account-level startup/billing blokuna görə heç
  bir job başlamadan `startup_failure` ilə bitdi. Remote CI yaşıl sayılmır;
  release sübutu lokal tam gate, exact-SHA rollout, doğrulanmış backup və canlı
  probe-lardır. SMTP/Resend activation və origin `443` TLS əvvəlki kimi ayrıca
  operator işidir və bu deploy ilə tamamlanmış sayılmır.

## 2026-10-18 — Generic workspace komanda UX-i və dəvət məktubu

- SmartWeb generic multi-tenant application builder olaraq saxlanıldı; bu iş
  heç bir vertical/domain paketinə yox, platformanın Workspace tenant/team
  authority qatına aiddir.
- Mövcud member/invitation/ownership endpoint-ləri frontend-də tam lifecycle-a
  qoşuldu: list, dəvət, revoke, optimistic rol dəyişikliyi, member removal və
  yalnız `COMPANY` Owner üçün recent-auth tələb edən ownership transfer.
- Workspace list/detail xülasəsi sorğunu edən şəxsə aid təhlükəsiz
  `currentMembership { id, role, version }` metadata-sını qaytarır. Bununla
  MEMBER self-leave real UI əməli oldu və platform Root-un faktiki Owner
  membership-i effektiv `ROOT` authority-si ilə qarışdırılmadan transfer üçün
  istifadə edildi; başqa üzv metadata-sı bu xülasədə açılmır.
- Workspace invitation yaradıldıqdan sonra raw token audit/outbox/log-a
  yazılmadan `WORKSPACE_INVITATION` auth-mail job-u ilə dəvət olunan ünvana
  göndərilir. Link yalnız validated `APP_FRONTEND_URL` üzərindəki
  `/auth/workspace-invitation?token=...` route-una qurulur; workspace adı və
  expiry AZ/EN/RU məktub mətnində göstərilir.
- Queue worker payload-u email, dil, header-safe workspace adı, HTTP(S) URL və
  canonical ISO expiry üzrə fail-closed runtime validate edir. Delivery mövcud
  provider-independent ledger/idempotency, bounded retry və Resend lifecycle
  qaydalarından keçir.
- Mail yalnız invitation transaction-u uğurla bitdikdən sonra enqueue edilir;
  quota və başqa durable-state xətasında job yaranmır. Raw token yalnız one-time
  API response/queue delivery payload-unda olur və reducer, audit snapshot-u və
  domain outbox-a daşınmır.

Yoxlama:

- `npm run check` — Prisma generate/validate, ESLint, 95 suite daxilində 620/620
  unit test və production build uğurlu oldu.
- Auth mail parser/producer/processor və workspace invitation service üçün 4
  fokuslu suite-də 50/50 test ayrıca keçdi; AppModule DI və workspace service
  yoxlamaları da uğurludur.
- Legacy migration upgrade gate-i 50 köhnə + 13 yeni migration zəncirini təmiz
  test DB-də tətbiq etdi və data invariant-larını təsdiqlədi; bu release yeni
  migration daşımır.
- AZ/EN/RU backend locale pariteti hər dildə 336 açardır. Production dependency
  audit-i 0 vulnerability, `git diff --check` təmiz nəticə verdi.
- DB commit-dən queue enqueue-yə qədər olan qeyri-atomik crash window-u cari
  release üçün non-blocking məlum riskdir; encrypted transactional delivery
  outbox və operator resend/status işi roadmap-də açıq saxlanıldı.

Deployment statusu:

- Generic Workspace/team buraxılışının code commit-i
  `1871e434eec647b1be39fc9eb42ca729f3ce8118` backend `main` branch-inə
  push edildi və Azure VM-dəki təmiz `deploy-production` branch-i
  doğrulanmış Git bundle ilə exact həmin SHA-ya fast-forward olundu. Bu
  buraxılış SmartWeb-in generic platform qatına aiddir. SmartCare həmin release
  zamanı ayrıca optional capability kimi təqdim edilmişdi; cari source-da
  prototip retired edilib və runtime deyil.
- Dəyişiklik Prisma schema/migration, production env contract-ı,
  `Dockerfile` və production Compose manifest-inə toxunmadı. Pre-deploy
  backup-u
  `/home/azureuser/backups/smart-back-20261018T175022Z-889df07-to-1871e43`
  yolunda saxlanıldı; custom-format database dump-u `1,484,549` byte-dır və
  SHA-256 hash-ı
  `56aef809e8e054bbad3650af951eae89554e4c28b03da26ed23a91e574891429`-dur.
  Env backup-u mode `600` ilə saxlanıldı, rollback image-i
  `smart-back-rollback:889df07-before-1871e43` kimi tag olundu.
- Yeni app image-i
  `sha256:45e57f52a4e062ea33cb85baa9a3c0080338dc3374f190e5bb8fd4afe63d49b9`
  olaraq build edildi. Image-local Prisma statusu database-i aktual göstərdi;
  production sorğusu `63` finished, `0` unresolved migration və ayrıca `1`
  tarixi rolled-back migration row-u qaytardı.
- App, PostgreSQL və Redis healthy, Nginx running, bütün container restart
  count-ları `0` oldu. Origin-də `/api/health/live`,
  `/api/health/ready`, `/docs-json`; Netlify HTTPS edge-də isə uyğun
  live/ready/docs-json probe-ları `200` qaytardı. Token-siz
  `POST /api/az/workspace-invitations/accept` origin-də gözlənildiyi kimi
  `401` ilə fail-closed oldu və compiled container-də
  `WORKSPACE_INVITATION` kod yolu ayrıca təsdiqləndi.
- Bu deploy yalnız kod/queue route rollout-unu təsdiqləyir. Production metadata
  auditində SMTP/RESEND integration row-u, `MAIL_DELIVERY` active slot-u və
  `EmailDelivery` ledger qeydi yoxdur; env fallback-da `SMTP_ENABLED=false`,
  SMTP host/user/password da konfiqurasiya edilməyib. Buna görə hazırda real
  invitation məktubu göndərilə bilməz və faktiki çatdırılma, signed webhook
  lifecycle-ı və ya Resend activation tamamlanmış kimi qeyd edilmir.
- GitHub Actions bu release commit-ində account billing lock səbəbilə
  startup-dan əvvəl dayandı. Remote CI yaşıl kimi təqdim edilmir; release sübutu
  lokal tam gate, exact-SHA VM rollout-u və production probe-larıdır.
- Netlify edge HTTPS olsa da edge-to-origin hop hələ HTTP-dir. Standart
  `443` origin TLS və ya ekvivalent private/authenticated managed TLS yolu
  qurulmayana qədər transport-hardening blocker-i açıq qalır.

## 2026-10-18 — Generic release-safe schema-change workflow-u

- SmartWeb-in generic multi-tenant application builder-i üçün field constraint/
  index dəyişiklikləri versiyaya bağlı plan axınına keçirildi:
  `PROPOSED → VALIDATED → BACKFILLING → READY → ACTIVE`, failure zamanı explicit
  retry və ya non-destructive rollback. SmartCare həmin release zamanı ayrıca
  optional capability/domain paketi kimi təqdim edilmişdi; sonrakı
  vertical-agnostic qərarla prototip core runtime-dan retired edildi.
- Plan source published version, draft revision, model version və field version-
  ını immutable snapshot kimi saxlayır. PostgreSQL composite tenant foreign key-
  ləri, bir model üçün bir unresolved plan partial unique index-i, status/
  timestamp check-ləri və transition/immutability trigger-i əlavə olunub.
  Propose request cari draft-a exact bağlı olsa da lifecycle və publish zamanı
  draft revision minimum provenance-dir; unrelated builder edit-i planı brick
  etmir, affected model/field version və constraint-lər exact qalır.
- V1 yalnız monoton `required/unique/indexed/searchable/sortable` strengthening və
  boş validation-a yeni qayda əlavə etməyi dəstəkləyir. Weakening, type change və
  published/populated relation `required/onDelete` dəyişikliyi gələcək dual-
  schema/relation migration işi kimi fail-closed bloklanır.
- Plan eligibility application-un ümumi published version-u ilə deyil, affected
  model-in active release snapshot-da olması və ya record daşıması ilə müəyyən
  edilir; recordsuz yeni draft-only model normal builder axını ilə konfiqurasiya
  olunur. Birbaşa proposal endpoint-i də bu model üçün
  `SCHEMA_CHANGE_PLAN_NOT_REQUIRED` qaytararaq lazımsız freeze/publish lifecycle-ı
  yaratmır. System, `RELATION`, `FILE`, `IMAGE` və `MULTIPLE_FILES` plan hədəfi
  deyil; asset field-lər ayrıca asset-aware migration tələb edir.
- Validation 500-lük page-lərlə maksimum 5,000 record scan edən bounded
  preflight-dır. `validationComplete` və scanned/total impact-ı bu sərhədi
  göstərir; dataset-wide authority runtime ilə eyni codec və DB unique registry
  istifadə edən 1–500-lük resumable backfill-dir.
- `BACKFILLING`, `READY` və unresolved `FAILED` affected model write-larını
  dondurur; cascade delete application-wide fence istifadə edir. Runtime read
  immutable active release-də qalır. READY publish blocker deyil və immutable
  release insert-i ilə eyni transaction-da ACTIVE olur; digər unresolved planlar
  publish-i bloklayır.
- Builder schema mutation fence-i runtime write fence-dən ayrıca saxlanılır:
  affected model-in field/model/relation dəyişiklikləri bütün unresolved
  statuslarda bloklanır, unrelated modellər və Studio bölmələri işləməyə davam
  edir.
- Rollback schema/projection/release activation-u geri çevirir, record preimage-
  ını yox. Default-filled data, email/URL/datetime/numeric canonicalization və
  `MULTI_SELECT` dedupe nəticələri source schema altında saxlanılır. Asset-backed
  array field-lər V1 planında qəbul edilmir. Relation soft-delete də edge-ləri
  publish zamanı purge etmir; inactive retained edge record silinəndə cleanup
  olunur.
- Runtime record DELETE body-si `{ expectedVersion }` tələb edir və stale
  əməliyyat `RECORD_VERSION_CONFLICT` qaytarır; PATCH geriyə uyğun `{ version }`
  contract-ını saxlayır.
- Authoritative operator/developer sənədi
  [SCHEMA-CHANGE-WORKFLOW.md](technical/SCHEMA-CHANGE-WORKFLOW.md) əlavə olundu;
  data engine, publishing, database, transaction/event, frontend handoff,
  traceability, roadmap və Azure runbook-u cari source contract-ına bağlandı.
- Backend CI repository-də quality, database-contracts və release-audit job-
  larını müəyyən edir; schema API happy path-i MVP record-engine fazasına
  daxildir. Focused raw schema-plan DB auditi də isolated database prepare-dan
  sonra `database-contracts` job-unda ayrıca step kimi wire olunub.
  Frontend CI lint/test/locale parity/build/dependency auditini müəyyən edir.

Deployment statusu:

- Release code commit-i `889df070feb789fc8b104805c78071f7da399329`
  backend `main` branch-inə push edildi və Azure VM-dəki təmiz
  `deploy-production` branch-i doğrulanmış Git bundle ilə həmin SHA-ya
  fast-forward olundu. Serverdə Git credential saxlanılmadı.
- Migration-dan əvvəl
  `/home/azureuser/backups/smart-back-20261018T163657Z-889df07` altında əvvəlki
  release SHA-sı, mode-u `600` saxlanılmış env backup-u və iki custom-format
  PostgreSQL dump yaradıldı. Hər iki dump `pg_restore --list` və SHA-256 ilə
  yoxlanıldı: live preflight dump
  `339a00274384063495dfe1cc5fb77b30e0e91c4ea90359b1bc694500424644d4`,
  app/Nginx dayandırıldıqdan sonrakı final dump isə
  `60c04c6e2831940836063d4383bb3fce459ed5b0d85681d3c1a0b0bc42cedca2`
  hash-ına malikdir.
- Yeni image köhnə app işləyərkən build edildi. Sonra yalnız app və Nginx
  dayandırıldı, PostgreSQL/Redis və volume-lar saxlanıldı,
  `20261018230000_release_safe_schema_change_plans` tətbiq olundu və production
  `62`-dən `63/63` migration-a çatdı. `SchemaChangePlan` cədvəli, unresolved-plan
  partial unique index-i və update guard trigger-i database-dən ayrıca
  təsdiqləndi.
- App/PostgreSQL/Redis healthy, Nginx running və bütün container restart count-
  ları `0` qaldı. Origin və Netlify HTTPS edge üzərindən live/ready/docs-json
  probe-ları `200`, canlı OpenAPI `319 operation / 151 schema` və `7` schema-
  change yolu qaytardı. Schema-plan list endpoint-i token-siz həm origin, həm
  edge-də gözlənildiyi kimi `401` ilə fail-closed oldu.
- Production env bootstrap Root credential daşımadığı üçün yanlış credential və
  account lockout riski yaradılmadan authenticated read-only smoke dayandırıldı;
  production data üzərində READY-to-ACTIVE sınaq planı yaradılmadı. Buna görə
  migration/API rollout-u təsdiqlənsə də real operator lifecycle smoke-u ayrıca
  açıq yoxlama kimi qalır.
- İlk GitHub Actions backend run-u `39145711233` job başlamazdan əvvəl job-level
  `${{ runner.temp }}` context istifadəsinə görə workflow validation xətası verdi;
  workflow cari source-da sabit `/tmp/smart-back-mvp-files` yolu ilə düzəldildi.
  GitHub hesabının billing-i hazırda locked olduğuna görə remote CI job-ları yenə
  başlaya bilmir; bu buraxılışın icra sübutu lokal/isolated gate-lər və canlı
  probe-lardır.
- Netlify edge HTTPS olsa da edge-to-origin hop hələ `http://20.204.252.231`
  üzərindən gedir. Standart `443` origin TLS və ya ekvivalent private/managed TLS
  yolu qurulmayana qədər sistem transport-hardened və tam production-ready kimi
  təqdim edilmir.

## 2026-10-18 — Tarixi SmartCare prototip buraxılış hazırlığı

> Aşağıdakı məlumat həmin release-in dəyişməz tarixi sübutudur, current runtime
> contract deyil. SmartCare sonradan core-dan retired edilib; tətbiq olunmuş
> migration-lar yenidən yazılmadan cədvəllər phase 1 inert storage kimi saxlanılır.

- Application-scoped `PatientProfile`, `PractitionerProfile` və tarixçəsi
  silinməyən `CareTeamAssignment` aggregate-ləri əlavə edildi. Composite/triple
  foreign key-lər klinik identifikatorları tenant və membership sərhədində
  bağlayır; mutation-lar optimistic version, audit və outbox ilə işləyir.
- Appointment provider-i opt-in `requireCareRelationship=true` rejimində aktiv
  native profili və appointment vaxtındakı care-team assignment-ı booking,
  reschedule və lifecycle transition zamanı yenidən yoxlayır. Generic scheduling
  geriyə uyğun saxlanıldı və generic cavabdan klinik identifikatorlar çıxarıldı.
- Appointment state machine `PENDING -> CONFIRMED -> CHECKED_IN -> COMPLETED`
  ardıcıllığına sərtləşdirildi; `NO_SHOW`, cancellation, check-in pəncərəsi,
  terminal statuslar və reschedule səlahiyyəti backend policy-si ilə qorunur.
- Altı SmartCare endpoint-i və reusable relationship policy-si əlavə olundu.
  SmartCare HTTP auditi owner authorization, tenant isolation, optimistic
  version, care-team history/concurrency, privacy və hard tenant cleanup üzrə
  `66/66` yoxlamada keçdi.
- Tamamilə yeni əsas və retention audit bazalarında `62/62` migration tətbiq
  edildi. Yekun backend matrisi `28/28` suite-ni `124` saniyədə, OpenAPI auditi
  `312 operation / 147 schema` ilə, tam Jest isə `91/91 suite / 567/567 test`
  nəticəsi ilə keçdi; lint, build, Prisma validate/generate və production-only
  dependency auditi də təmizdir.
- Legacy upgrade gate-i `50` köhnə + `12` yeni migration-u tətbiq etdi, schema
  statusu aktual və Prisma diff-i boş qaldı. Account-billing və immutable-release
  auditləri də ayrıca uğurludur.
- Buraxılış sənədləri SmartCare authority-si, database invariant-ləri, frontend
  handoff-u, traceability və autentifikasiya olmayan VM üçün doğrulanmış Git
  bundle deployment/backup proseduru ilə yeniləndi.
- Release code commit-i `e85446a` backend `main` branch-inə push edildi və Azure
  VM-dəki təmiz `deploy-production` branch-i doğrulanmış Git bundle ilə həmin
  SHA-ya fast-forward olundu. Serverdə şəxsi Git credential saxlanılmadı.
- Migration-dan əvvəl
  `/home/azureuser/backups/smart-back-20261018T141207Z-e85446a` altında env
  permission-ları və əvvəlki release SHA-sı ilə birlikdə həm live preflight, həm
  də app/Nginx dayandırıldıqdan sonrakı final custom-format PostgreSQL dump-u
  saxlanıldı. Hər iki dump `pg_restore --list` ilə oxundu; preflight SHA-256
  `f19948c65beb53bd1b22c8541353db85e9b8fbbeb6daf8c1302d60f8073e8344`, final
  SHA-256 isə
  `dc3d264b29e366a80a1c86cfb21feca58acd00ded600e72e4c7ea5ec088f4212` oldu.
- Yeni image köhnə app işləyərkən build edildi, sonra no-old-binary pəncərəsində
  SmartCare və forward-only drift reconciliation migration-ları tətbiq olundu.
  Production `62/62` migration-a və üç SmartCare cədvəlinə çatdı; PostgreSQL,
  Redis və file volume-ları qorundu.
- App/PostgreSQL/Redis healthy, Nginx running və bütün container restart count-ları
  `0` qaldı. Public origin və Netlify HTTPS proxy üzərindən live/ready/docs-json
  `200`, OpenAPI `312 operation / 147 schema` və altı SmartCare yolu qaytardı;
  token-siz SmartCare probe-u gözlənildiyi kimi `401` ilə fail-closed oldu.

## 2026-10-18 — Resend transactional e-poçt buraxılışının hazırlanması

- Production transactional e-poçtunun əsas provider-i Resend Email API oldu;
  SMTP yalnız legacy və kontrollu lokal development yolu kimi saxlanıldı. Eyni
  anda yalnız bir provider `MAIL_DELIVERY` slot-una sahibdir və mövcud logical
  delivery retry zamanı başqa provider-ə səssiz keçirilmir.
- Root inteqrasiya idarəsinə şifrəli Resend API key/webhook secret, `From`,
  `Reply-To`, real test recipient-i və material dəyişikliklər üçün ayrıca
  `configurationVersion` lifecycle-i əlavə edildi. Aktivləşdirmə son material
  konfiqurasiya ilə uğurlu real test və webhook secret tələb edir.
- Privacy-minimized `EmailDelivery` və `EmailDeliveryEvent` ledger-i, DB-time
  lease/CAS dispatch sərhədi, provider pinning, `BLOCKED`/`UNCERTAIN` halları,
  HMAC key rotation və retention əlavə edildi. SMTP ambiguous nəticəni avtomatik
  təkrar göndərmir; Resend eyni provider idempotency key-i ilə yalnız konservativ
  23 saatlıq pəncərədə retry edir.
- `/api/webhooks/email/resend` exact raw body üzərindən signature yoxlayır,
  lifecycle event-lərini idempotent tətbiq edir, erkən webhook-u delivery-yə
  sonradan bağlayır və köhnə/future/conflicting event-lərdə fail-closed davranır.
- Auth mail queue payload-u worker sərhədində runtime validate olunur. Hər logical
  mail bir dəfə yaradılmış UUID v4 `jobId` daşıyır; queue `8` attempt, `5s`
  exponential backoff və bounded completed/failed retention istifadə edir.
- Release gate kimi Prisma format/validate/generate, backend lint/build, `88`
  Jest suite-də `526` test, bütün `60` migration üzrə legacy-upgrade testi və real
  PostgreSQL delivery smoke testi keçdi. Tamamilə yeni əsas/retention bazalarında
  `60/60` migration və dependency yeniləməsindən sonrakı final `27/27` MVP suite
  `167` saniyədə tamamlandı; OpenAPI
  baseline-ı `306 operation / 143 schema` oldu. Account-billing və immutable
  release DB auditləri də ayrıca keçdi. Quraşdırma və əməliyyat kontraktı
  [EMAIL-DELIVERY.md](technical/EMAIL-DELIVERY.md)-də sənədləşdirildi.
- Runtime dependency-ləri təhlükəsiz versiyalara qaldırıldı: Nest Express
  adapteri `11.2.7`, Prisma CLI/client/PostgreSQL adapteri `7.10.1`, Multer
  `2.4.0` və Nodemailer `10.1.4` səviyyəsində dəqiq pin edildi. Production-only
  `npm audit` `381` dependency üzrə `0` zəiflik qaytardı. Docker runtime image-i
  yalnız production dependency-lərini, lokal Prisma CLI-ni və compiled seed-i
  saxlayır; Jest, ESLint, Nest CLI və `ts-node` image-ə daşınmır. TypeScript yalnız
  Prisma `7.10.1` CLI/client-in production transitive dependency-si kimi qalır.
- Release `8ef9e8f` backend `main` branch-inə push edildi və Azure VM-də
  `deploy-production` branch-i həmin commit-ə fast-forward olundu. Migration-dan
  əvvəl `/home/azureuser/backups/smart-back-20261018T123938Z` altında həm işlək
  sistemdən preflight dump, həm də app dayandırıldıqdan sonra final custom-format
  PostgreSQL dump, əvvəlki release SHA-sı və permission-preserving env backup-u
  saxlanıldı. Final dump SHA-256 dəyəri
  `226ac57704f28c0dca950611603f47348a425127f5cfda4b73f6a2060586a073` oldu.
- Köhnə app/Nginx dayandırılaraq `20261018130000`–`20261018194000` migration
  zənciri bir no-old-binary pəncərəsində tətbiq edildi. Production `60/60`
  migration-a çatdı; workspace, subscription və payment billing-account
  backfill-lərində `0` null qaldı. PostgreSQL/Redis/file volume-ları qorundu.
- Yeni app, PostgreSQL və Redis healthy, Nginx running vəziyyətdədir. Origin və
  Netlify HTTPS proxy live/ready endpoint-ləri `200`, production OpenAPI isə
  `306 operation / 143 schema` qaytardı. HTTPS proxy üzərindən imzasız Resend
  webhook probe-u gözlənildiyi kimi fail-closed
  `400 RESEND_WEBHOOK_HEADERS_INVALID` oldu.
- Resend account/API key, verified sending domain, webhook signing secret, real
  inbox testi və provider activation bu deployun tərkibində edilmədi. Buna görə
  `SMTP_ENABLED=false` saxlanılıb və provider aktivləşənə qədər gözləyən mail
  job-larında `SMTP_NOT_CONFIGURED` müşahidəsi gözləniləndir.

## 2026-08-08 — Global, professional public site slugs

- Application slug is now globally unique, so published sites can be addressed without exposing UUID values.
- Existing generated suffixes are cleaned by a migration; collisions receive a short deterministic suffix only when necessary.
- Added public `GET /api/{lang}/sites/{siteSlug}` resolution with active/published checks and a canonical path.
- Production fallback URLs now use `/sites/{siteSlug}` while verified custom domains continue to take precedence.
- Backend build, migration status and focused tests (13/13) completed successfully.
- Legacy UUID links resolve their canonical slug through a dedicated public endpoint, avoiding stale runtime-cache redirects.

## 2026-08-08 — Platform landing backend production deployment

- Root tərəfindən idarə olunan AZ/EN/RU SmartWeb marketing məzmunu və public
  marketing endpoint-i backend `main` branch-inə birləşdirildi və Azure VM-ə
  `047e9a2` release commit-i kimi yerləşdirildi.
- Deploydan əvvəl production PostgreSQL bazasının sıxılmış ehtiyat nüsxəsi
  yaradıldı; PostgreSQL, Redis və fayl volume-ları qorundu, volume silən əməliyyat
  işlədilmədi.
- Production image yenidən build edildi və Prisma `49/49` migration üçün schema-nın
  aktual olduğunu təsdiqlədi.
- App, PostgreSQL və Redis container-ləri healthy vəziyyətdədir. Public live/ready
  health endpoint-ləri, Swagger JSON və `/api/az/platform/marketing` həm Azure,
  həm də Netlify `/api` proxy-si üzərindən HTTP 200 qaytarır.

## 2026-08-05 — Təqdimat MVP buraxılış qapısının yekunlaşdırılması

- Backend MVP matrisi landing lifecycle və appointment capability mərhələləri ilə
  `26` sistem suite-inə çatdırıldı. Audit runner bütün child script-lərə eyni
  izolə database, Redis, file storage və runtime URL kontekstini ötürür.
- Builder component və landing template registry yoxlamaları gələcək kataloq
  əlavələrinə açıq saxlanaraq tələb olunan əsas tipləri və şablonları ayrıca
  təsdiqləyir; OpenAPI və presentation baseline-ları `243 operation / 119 schema`
  səviyyəsinə yeniləndi.
- Landing service test fixture-ləri məcburi `structureMode` kontraktına uyğunlaşdırıldı.
- Prisma CLI, client və PostgreSQL adapter `7.9.1` versiyasına eyniləşdirildi;
  backend dependency auditində zəiflik sayı `0` oldu.
- Frontend React Router `7.18.2` versiyasına dəqiq pinləndi. Landing FORM
  komponentində köhnə “public endpoint əlçatan deyil” xəbərdarlığı real davranışla
  əvəzləndi: müraciətlər təhlükəsiz saxlanılır və Studio-nun “Mesajlar” bölməsindən
  idarə olunur.

Yekun yoxlama:

- İzolə PostgreSQL bazası — `38/38` migration, schema aktualdır.
- Backend sistem auditi — `26/26` suite, 91 saniyə; auth `28/28`, platform API
  `105/105`, builder `53/53`, components `40/40`, landing `93/93`, appointment
  `28` HTTP yoxlaması və production foundation `36/36` uğurludur.
- OpenAPI — `243 operation / 119 schema`.
- Backend — Jest `49/49 suite`, `173/173 test`, ESLint, TypeScript no-emit,
  production build və dependency audit uğurludur.
- Frontend — ESLint və production build uğurludur. Vite yalnız iki böyük bundle
  üçün qeyri-bloklayıcı code-splitting xəbərdarlığı verir.
- Frontend dependency auditində qalan iki yüksək xəbərdarlıq yalnız React Server
  Components rejiminə aiddir; layihə Vite `BrowserRouter` SPA olduğuna və RSC/server
  router istifadə etmədiyinə görə bu buraxılış üçün tətbiq olunmayan risk kimi
  sənədləşdirildi.
- Production deploy, TLS və server compose işi əvvəlki qərara əsasən bu lokal
  təqdimat buraxılışının xaricində saxlanıldı.

## 2026-08-02 — Landing UX, brend mövzusu və landing-first giriş

- Landing şablon seçimi ad siyahısından vizual qalereyaya çevrildi; boş səhifə,
  məhsul təqdimatı və korporativ biznes şablonları Azərbaycan dilində istifadə
  məqsədi, bölmə sayı və real mini önizləmə ilə göstərilir.
- Landing mövzusuna əsas, vurğu, fon və səth rəngləri ilə şrift xarakteri əlavə
  edildi. Frontend üç hazır palitra və ayrıca rəng seçiciləri təqdim edir, backend
  isə yalnız düzgün HEX rəng və icazəli şrift dəyərlərini qəbul edir.
- TexnoLand statistikası, xidmətləri, komanda və tərəfdaş hissələri mobil-first
  responsive kartlara ayrıldı; şəkil seçilməyən media hissələri artıq boş yox,
  aydın media placeholder-i göstərir.
- Platform application giriş URL-i landing-first edildi: `/app/{id}` əvvəlcə
  `/app/{id}/site` tanıtım saytını açır; auth keçidləri `?auth=login|register`
  ilə mövcud application auth gate-ə, girişdən sonra isə uyğun panelə davam edir.
  Custom domain ana yolu da landing, `/portal` isə qorunan dashboard olaraq qalır.
- Studio preview və canlı sayt düymələri landing-i açır; sistem kartında canlı
  tanıtım saytı və Studio redaktəsi ayrı, aydın əməliyyatlar kimi göstərilir.

Yoxlama:

- Backend lint/build və landing/binding unit testləri — `23/23` uğurlu.
- Frontend lint və production build — uğurlu.
- Chrome smoke testi — vizual şablon qalereyası, 390px mobil modal, rəng/şrift
  ayarları və `/app/{id}` → `/site` landing-first keçidi uğurlu; console xətası yoxdur.

## 2026-08-02 — TexnoLand hazır landing şablonu

- ASP.NET MVC TexnoLand layihəsinin 13 məzmun hissəsi SmartWeb landing
  komponentlərinə bölündü; köhnə layihəyə runtime asılılığı yaradılmadı.
- `texnoland` şablonu navbar, hero, haqqımızda, media, statistika, xidmətlər,
  imkanlar, portfolio, rəylər, komanda, tərəfdaşlar, əlaqə və footer yaradır.
- Versiya yoxlamalı template-apply endpoint-i `REPLACE` və `APPEND` rejimləri,
  transaction, audit, outbox və draft revision yenilənməsi ilə əlavə edildi.
- Landing Studio-ya hazır şablon modalı və TexnoLand vizual preset-i qoşuldu;
  hər yaranmış bölmə ayrıca redaktə, sıralama və silinmə üçün açıqdır.

Bu fayl layihənin daimi texniki yaddaşıdır. Kodda edilən hər material dəyişiklik,
qəbul edilən qərar və yoxlama nəticəsi burada qeyd edilir. Yeni qeydlər yuxarıda
saxlanılır; əvvəlki qeydlər silinmir.

# 2026-07-23 — Hosted application context və subdomain frontend V1

Git inteqrasiyası:

- Backend `feature/domain-auth-v1` (`00eb387`) `main`-ə `8f6f5fc` merge commit-i ilə birləşdirilib origin-ə push edildi.
- Frontend `feature/domain-auth-v1` (`a91fd2c`) `main`-ə `0746b0e` merge commit-i ilə birləşdirilib origin-ə push edildi;
  istifadəçinin local `.env` dəyişiklikləri merge/commit xaricində qorundu.

- `GET /api/{lang}/runtime/context` əlavə edildi. Endpoint yalnız aktiv `DomainMapping`, aktiv application və yayımlanmış
  version olduqda hosta aid təhlükəsiz public tətbiq kimliyini, auth rejimini, dili, theme məlumatını və canonical domain-i
  qaytarır; client application ID göndərmir.
- Frontend platform hostlarını published application hostlarından ayırır. Tətbiq subdomain-də açıldıqda URL-də application
  ID olmadan branded login/register gate, hosted bootstrap, page runtime və mövcud access policy axını işləyir.
- Vite same-origin `/api` proxy-si `Host` başlığını qoruyur; local mühitdə `{slug}.localhost:3001` backend DomainMapping ilə
  həll olunur. Platform host siyahısı `VITE_PLATFORM_HOSTS` ilə idarə edilir. Hosted host aşkar edildikdə frontend yanlış
  absolute `VITE_API_URL` verilsə belə məcburi same-origin `/api` seçir və tenant `Host` context-i itmir.
- Application invitation e-poçt linki request `Host` dəyərindən deyil, bazadakı aktiv primary domain mapping-dən yaradılır;
  protocol/port yalnız etibarlı `APP_FRONTEND_URL` bazasından götürülür. Hosted invitation qəbulundan sonra istifadəçi ID-li
  platform route-a deyil, həmin domenin `/` runtime-ına yönəlir.

Yoxlama:

- Backend lint və build — uğurlu.
- Frontend lint və production build — uğurlu.
- Hosted runtime real HTTP/PostgreSQL auditi — `24/24` uğurlu; yeni context, publish lifecycle, PUBLIC/PRIVATE access,
  poisoned/unknown host, invalid token, hostname collision və suspend davranışı daxildir.
- Application access real HTTP/PostgreSQL auditi — `51/51` uğurlu; trusted-domain invitation URL inteqrasiyası daxil
  olmaqla invitation/member/RBAC lifecycle regression vermədi.
- In-app brauzer bu sessiyada əlçatan olmadığı üçün vizual smoke test avtomatlaşdırılmadı; frontend compile və API contract
  yoxlamaları tamamlandı.

# 2026-07-22 — Platform subdomain və hosted runtime routing

- Application yaradılması ilə eyni transaction-da `{slug}.{PLATFORM_BASE_DOMAIN}` platform mapping-i global unique,
  ACTIVE və primary olaraq rezerv edilir. Domain registry üçün owner/admin read endpoint-i əlavə edildi.
- `Host → DomainMapping → ACTIVE Application → PublishedVersion` resolution-u quruldu. Runtime application ID-ni
  header/body-dən qəbul etmir; unknown, poisoned, suspended və publish edilməmiş Host default tenant-a düşmür.
- Optional-auth guard davranışı əlavə edildi: PUBLIC hosted runtime anonim və ya etibarlı session ilə açılır; PRIVATE
  runtime aktiv application membership olmadan eyni təhlükəsiz `404` qaytarır, invalid token isə `401` qalır.
- Application soft-delete zamanı mapping-lər suspend edilir. Platform base domain production env contract-ına və
  startup validation-a daxil edildi.

Yoxlama:

- Hosted runtime real HTTP/PostgreSQL auditi — `23/23` uğurlu; global hostname collision, Host port normalization,
  comma/poison rejection, PUBLIC/PRIVATE access, invalid token, suspend və canonical domain response daxildir.

# 2026-07-21 — Workspace membership və ownership lifecycle

- PERSONAL workspace `personalOwnerId` unique invariant-i ilə idempotent edildi; eyni user və paralel sorğular ikinci
  şəxsi workspace yarada bilmir. COMPANY workspace ayrıca komanda/billing sərhədi olaraq qalır.
- Workspace invite list/create/accept/revoke, member list/role update/self-leave/remove və ownership transfer endpoint-ləri
  əlavə edildi. Invite token DB-də yalnız SHA-256 hash kimi saxlanılır, email identity/expiry/single-use yoxlanılır.
- Owner/Admin/Member iyerarxiyası, optimistic membership version-u, PERSONAL ownership immutability və COMPANY transfer
  üçün workspace/member row lock tətbiq edildi. Owner rolunun adi update/remove ilə dəyişdirilməsi bloklanır.
- Hər membership, invitation və ownership mutation-u audit log və transactional outbox hadisəsi yaradır; AZ/EN/RU uğur
  cavabları və Swagger contract-ları əlavə edildi.

Yoxlama:

- Workspace lifecycle real HTTP/PostgreSQL auditi — `30/30` uğurlu; idempotent PERSONAL create, tenant isolation,
  invite replay/email mismatch, hierarchy, self-leave, stale version, last-owner qoruması və paralel transfer daxildir.

# 2026-07-21 — Application file asset integration

- `feature/file-asset-integration` branch-ində `FileAsset` və `FileAssetReference` persistence modelləri,
  `FileAssetStatus`/`FileAssetAccess` enum-ları və local object-storage adapter-i quruldu. Binary DB-yə deyil,
  server-generated tenant path-də saxlanılır; metadata SHA-256 checksum və scan nəticəsini daşıyır.
- Multipart upload üçün ölçü və MIME allow-list, image/PDF/Office magic-byte, JSON/text integrity və EICAR marker
  yoxlamaları tətbiq edildi. Application storage quota-sı application row lock altında hesablanır və paralel
  upload-la limit aşılması bloklanır.
- HMAC-SHA256 signed access URL asset/application/expiry-yə bağlandı. Token başqa application-da və ya müddəti
  bitdikdən sonra işləmir. PRIVATE asset metadata-sı yalnız uploader və application Owner-a görünür;
  `APPLICATION_PUBLIC` application üzvlərinə açıla bilər.
- `IMAGE`, `FILE`, `MULTIPLE_FILES` record sahələri artıq sərbəst URL/string deyil, yalnız eyni application-un
  active `READY` asset UUID-lərini qəbul edir. Reference-lər record create/update transaction-ında lock altında
  sinxronlaşdırılır; active reference olan asset silinə bilmir. IMAGE sahəsində qeyri-image MIME bloklanır.
- Asset create/delete audit və transactional outbox hadisələri, optimistic delete version-u, AZ/EN/RU response,
  Swagger multipart contract, production env validation və `.storage` git ignore əlavə edildi.

Endpoint-lər:

- `POST/GET /applications/{id}/assets`
- `GET/DELETE /applications/{id}/assets/{assetId}`
- `POST /applications/{id}/assets/{assetId}/access-url`
- `GET /applications/{id}/assets/content?token=...`

### 2026-08-02 — Landing media kitabxanası və tətbiq auth keçidləri

- Landing loqo, hero, image və testimonial avatarı URL mətni kimi deyil,
  application fayl kitabxanasındakı `FileAsset` ID-si kimi saxlanılır.
- Studio yalnız həmin application-a aid public şəkilləri seçir və yeni şəkli
  `APPLICATION_PUBLIC` girişi ilə birbaşa media kitabxanasına yükləyir.
- Backend media faylının UUID, application ownership, `READY`, public və
  `image/*` şərtlərini komponent yazılarkən yoxlayır.
- Public landing mediası üçün
  `GET /api/{lang}/applications/{applicationId}/assets/{assetId}/public-content`
  əlavə edildi; private və başqa application faylları açılmır.
- Landing/SEO tərəfindən istifadə edilən asset silinməyə qarşı qorunur.
- `AUTH_LOGIN` və `AUTH_REGISTER` CTA-ları platform hostunda
  `/app/{applicationId}`, custom domaində `/portal` application auth gate-inə
  keçir, login/register rejimini qoruyur və girişdən sonra həmin application
  runtime-nı açır.
- ComponentBinding testi `11/11`, backend/frontend ESLint və production build
  uğurludur. Production/Azure deployment edilmədi.

Yoxlama:

- File asset real HTTP/PostgreSQL/filesystem auditi — `32/32` uğurlu; multipart, signature/malware rejection,
  quota rejection, signed content, cross-tenant token, PRIVATE visibility, record reference və safe deletion daxildir.
- Record engine regression auditi — `54/54` uğurlu.
- Backend build, files/records/config ESLint və migration status — uğurlu (`22` migration).

# 2026-07-21 — Dynamic schema impact analysis

- `feature/schema-impact-analysis` branch-ində model, field və relation deletion üçün ayrıca impact-preview
  contract quruldu. Preview active record/relation/edge, record index/unique projection, RBAC permission,
  draft page/component binding və cari immutable published snapshot reference-lərini say və path ilə qaytarır.
- Destructive schema DELETE artıq preview-dən gələn optimistic resource `version`, SHA-256 `impactToken` və
  resource-a uyğun `DELETE_MODEL`/`DELETE_FIELD`/`DELETE_RELATION` confirmation tələb edir. Mutation row lock
  altında dependency-ləri yenidən hesablayır; stale version/token, yanlış confirmation və blocker `409` qaytarır.
- Blocker və warning semantikası ayrıldı: active model record/relation və draft binding əməliyyatı dayandırır;
  published snapshot immutable olduğuna görə yalnız xəbərdarlıq edir. Field deprecated edilərkən mövcud record
  JSON dəyəri qorunur. Relation soft-delete zamanı əvvəl orphan qalan runtime `RecordRelation` edge-ləri artıq
  eyni transaction daxilində açıq şəkildə silinir.
- Preview və mutation policy-si application tenant scope + Owner/Admin write səlahiyyətini qoruyur; deletion
  audit/outbox payload-na təsirin tam snapshot-ı əlavə olunur. AZ/EN/RU response localization və Swagger DTO
  contract yeniləndi.

Endpoint-lər:

- `POST /applications/{id}/models/{modelId}/deletion-impact`
- `POST /applications/{id}/models/{modelId}/fields/{fieldId}/deletion-impact`
- `POST /applications/{id}/relations/{relationId}/deletion-impact`
- uyğun `DELETE` endpoint-ləri — `version + impactToken + confirmation`

Yoxlama:

- Schema impact real HTTP/PostgreSQL auditi — `25/25` uğurlu; tenant isolation, stale token/version,
  model blocker, field value retention və relation edge deletion daxildir.
- Dashboard builder regression auditi — `48/48` uğurlu.
- Builder components regression auditi — `40/40` uğurlu.
- Backend build və data-schema scope ESLint — uğurlu.

# 2026-07-21 — Application template/theme registry

- `feature/application-template-theme-registry` branch-ində application create wizard üçün real,
  version-lı template və theme registry quruldu. Əvvəlki `templateKey` yalnız saxlanılan sərbəst mətn idi;
  artıq aktiv catalog item tapılmadan application yaradıla bilmir.
- `ApplicationTemplate` və `ApplicationTheme` modelləri, optimistic version, active/system metadata-sı,
  root-only create/update endpoint-ləri və authenticated read catalog endpoint-i əlavə edildi. Built-in
  registry item-ləri immutable saxlanır.
- Template definition contract model/field/page blueprint-lərini strict allow-list ilə doğrulayır;
  unknown property, reserved system field/page, duplicate identity, unsupported enum/version və model-siz
  data page fail-fast bloklanır.
- Theme contract rəng, typography və shape design token-lərindən ibarətdir. Rənglər yalnız `#RRGGBB`,
  ölçülər limitli, unknown token-lər qadağandır. Application theme override registry snapshot-ı üzərinə
  deep merge olunur və yekun nəticə yenidən tam contract-la yoxlanır.
- Migration `blank`/`operations-dashboard` template-lərini və `smart-light`/`midnight` theme-lərini seed
  edir. `operations-dashboard` Customer/Task modellərini, altı system field-i, CRUD/analytics səhifə və
  komponentlərini eyni application-create transaction-ında materialize edir.
- RBAC application template model-ləri üçün `View/Create/Update/Delete/Export` permission-ları atomik
  yaradılır. Application seçilən template/theme key və version-u, həmçinin resolved theme snapshot-ını
  saxlayır; catalog sonradan dəyişsə mövcud application səssiz dəyişmir.
- İlk publish auditində CRUD formunun tablet/mobile grid-i cədvəllə bir sətir overlap etdiyi aşkarlandı;
  stacked başlanğıc 6-cı sətrə düzəldildi və materialized built-in template publish pipeline-dan keçirildi.
- Catalog mutation-ları audit/outbox ilə yazılır; AZ/EN/RU localization və Swagger contract əlavə edildi.

Endpoint-lər:

- `GET /application-catalog`
- `POST/PATCH /application-catalog/templates[/{key}]` — Root
- `POST/PATCH /application-catalog/themes[/{key}]` — Root

Yoxlama:

- Application catalog real HTTP/PostgreSQL auditi — `26/26` uğurlu; materialized template publish də daxildir.
- Dashboard builder regression auditi — `43/43` uğurlu.
- Application access regression auditi — `51/51` uğurlu.
- Application system regression auditi — `30/30` uğurlu.
- Prisma migration apply/status — uğurlu (`21` migration, schema aktualdır).
- Backend build və dəyişən scope üzrə ESLint — uğurlu.

# 2026-07-21 — Application system pages runtime

- `feature/application-system-pages` branch-ində platform profil/settings/notification qatından ayrı
  application-scoped system-page runtime quruldu.
- `ApplicationMemberProfile`, `ApplicationMemberPreference` və `ApplicationSystemSetting` modelləri əlavə
  edildi. Profile və preferences membership-ə, settings isə application-a məxsusdur; bütün update-lər
  optimistic version ilə qorunur.
- Application Owner üçün settings idarəsi və application üzvlərinə `ALL`/`SELECTED` bildiriş göndərilməsi
  əlavə edildi. Recipient seçimi global user ID ilə deyil, həmin application-un aktiv membership ID-si ilə
  aparılır; bildirişi deaktiv etmiş üzv recipient siyahısına daxil edilmir.
- Platform və application inbox-ları persistence səviyyəsində `Notification.applicationId` ilə ayrıldı.
  Platform list/read/read-all/sent endpoint-ləri application bildirişini görə və dəyişə bilmir.
- `AuditLog.applicationId` birbaşa tenant scope kimi əlavə edildi. SIMPLE member yalnız öz hadisələrini,
  Owner hamısını görür; RBAC-da `system.audit.View` system permission-u digər üzvlərin auditini açır.
  Audit endpoint-i yalnız read contract verir və `appendOnly: true` qaytarır.
- Profile, Notifications, Audit və Settings system səhifələrinə konkret runtime API binding metadata-sı
  yazılır; migration mövcud system səhifələri, settings row-ları, audit permission-u və birbaşa application
  audit qeydlərini backfill edir.
- AZ/EN/RU localization, Swagger contract və ayrıca `application-system` modulu əlavə edildi.

Endpoint-lər:

- `GET/PATCH /applications/{id}/system/profile`
- `GET/PATCH /applications/{id}/system/preferences`
- `GET/PATCH /applications/{id}/system/settings`
- `GET /applications/{id}/system/notifications`
- `PATCH /applications/{id}/system/notifications/{recipientId}/read`
- `POST /applications/{id}/system/notifications/read-all`
- `POST /applications/{id}/system/notifications/send`
- `GET /applications/{id}/system/audit`

Yoxlama:

- Application system real HTTP/PostgreSQL auditi — `30/30` uğurlu; SIMPLE və RBAC audit visibility-si də daxildir.
- Application access regression auditi — `51/51` uğurlu.
- Access-mode regression auditi — `29/29` uğurlu.
- Prisma format/validate, migration apply/status — uğurlu (`20` migration, schema aktualdır).
- Backend build və dəyişən scope üzrə ESLint — uğurlu.

# 2026-07-21 — Application public self-registration

- `feature/application-public-registration` branch-ində application-scoped açıq qeydiyyat axını quruldu.
- `GET/POST /applications/{id}/registration` yalnız publish olunmuş, `ACTIVE` və `PUBLIC` registration
  mode-da olan application üçün public işləyir; `CLOSED`, `INVITE_ONLY`, unpublished və silinmiş tətbiqlər
  resurs mövcudluğunu sızdırmayan `404` qaytarır.
- Yeni account və application membership eyni transaction-da yaradılır. Membership e-poçt təsdiqlənənə
  qədər `PENDING_VERIFICATION` qalır və runtime-a buraxılmır; email verification confirm onu atomik `ACTIVE`
  edir. RBAC application-da default role pending mərhələdə idempotent təyin olunur.
- Təsdiqlənmiş mövcud SmartWeb istifadəçisi `POST /applications/{id}/registration/join` ilə PUBLIC
  application-a qoşula bilir. Admin tərəfindən suspend/remove edilmiş membership öz-özünə reaktivasiya
  edilmir; owner müdaxiləsi tələb olunur.
- Registration mode ümumi application PATCH-dən çıxarıldı. Yalnız application Owner/root üçün optimistic
  version, draft revision, audit və outbox ilə qorunan `PATCH /applications/{id}/registration` endpoint-i
  yaradıldı.
- Platform və application qeydiyyatının user creation qaydaları `UserRegistrationService` daxilində
  birləşdirildi; iki fərqli password/profile/role bootstrap implementasiyası saxlanılmır.
- Public endpoint-lərə ayrıca rate limit, AZ/EN/RU cavabları, Swagger contract və
  `20260721160823_application_public_registration` migration-u əlavə edildi.

Yoxlama:

- Application public-registration real HTTP auditi — `17/17` uğurlu.
- Application access regression auditi — `51/51` uğurlu.
- Access-mode regression auditi — `29/29` uğurlu.
- Prisma format/validate/generate və migration apply — uğurlu.
- Backend build və dəyişən scope üzrə ESLint — uğurlu.

# 2026-07-21 — SIMPLE/RBAC access-mode migration

- `feature/application-access-mode-migration` branch-i açıldı; dəyişikliklər yalnız lokal backend-də
  hazırlanıb yoxlanıldı.
- Ümumi application update endpoint-indən `accessMode` dəyişmək qadağan edildi. Rejim dəyişikliyi artıq
  migration təhlükəsizlik qaydalarını bypass edə bilmir.
- `POST /applications/{id}/access-mode/preview` endpoint-i model, permission, system role, aktiv member
  assignment, saxlanılan RBAC konfiqurasiyası və UI policy blocker-ləri üzrə deterministik impact qaytarır.
- Preview nəticəsinə application version və opaque impact token bağlandı. Migration zamanı impact row lock
  daxilində yenidən hesablanır; stale version/token, yanlış confirmation və eyni mode təkrarı `409` ilə
  bloklanır. Impact hesablanması mutation orchestration-dan ayrıca service-ə ayrılıb.
- `POST /applications/{id}/access-mode` yalnız application Owner/root və son 10 dəqiqədə autentifikasiya
  olunmuş sessiya üçün işləyir. Application `FOR UPDATE` lock, optimistic version, draft revision, audit və
  outbox eyni transaction-dadır.
- SIMPLE → RBAC keçidi bütün aktiv modellər üçün `View/Create/Update/Delete/Export` permission-larını,
  virtual Owner/default User system rollarını və rolsuz aktiv USER member-lər üçün default assignment-ları
  idempotent yaradır. Əvvəlki inactive system permission/role-lar təhlükəsiz reaktivasiya olunur.
- RBAC → SIMPLE keçidi permission, role və assignment məlumatlarını silmir; rollback üçün saxlayır. Draft və
  son published snapshot-da permission əsaslı panel/page/component/action policy qalırsa keçid bloklanır.
  İstifadəçi policy-ni təmizləyib clean version publish etdikdən sonra SIMPLE-a keçə bilir.
- Published runtime application metadata-sı snapshot-dakı köhnə mode əvəzinə cari təhlükəsizlik mode-unu
  qaytarır; content yenə immutable published snapshot-dan oxunur.
- Yeni `npm run audit:access-mode` canlı audit ssenarisi bypass, outsider, stale token, confirmation,
  bootstrap, default assignment, published blocker, retention, reverse migration, idempotent re-enable və
  audit/outbox invariant-lərini real HTTP/PostgreSQL ilə yoxlayır.

Yoxlama:

- Application access-mode API audit — `29/29` uğurlu.
- Application access regression audit — `51/51` uğurlu.
- Application UI runtime regression audit — `30/30` uğurlu.
- Record engine regression audit — `54/54` uğurlu.
- Backend build — uğurlu.

## 2026-07-22 — Builder Studio və müstəqil runtime frontend

- Builder Studio platform dashboard shell-indən ayrıldı və ayrıca tam ekran layout-a keçirildi.
- Studio informasiya arxitekturası yalnız builder məsuliyyətlərinə endirildi: İcmal, Dizayn, Məlumat modeli,
  Səhifələr, Fayllar, Önizləmə və yayım, Layihə tənzimləmələri.
- İlk vizual şablon `Smart Dashboard 01` Dizayn səhifəsinə əlavə edildi və mövcud theme update API-sinə bağlandı.
- Cədvəl üzrə “Sütun əlavə et” və “Əlaqələndir” əməliyyatları kontekstli edildi; istifadəçi mənbə cədvəli
  ikinci dəfə seçmir. PK/FK işarələri və təhlükəsiz model/relation deletion-impact təsdiqi əlavə edildi.
- Preview token yaratma, ayrıca runtime layout, revision banneri və preview ekranından publish axını frontend-ə bağlandı.
- Published runtime ayrıca `/app/{applicationId}` route-u ilə yaradıldı; Studio/admin header və sidebar-ı daşımır.
- Runtime naviqasiyası serverin permission-filtered bootstrap cavabından qurulur. Table/Form/Statistic komponentləri
  real record API ilə işləyir; preview rejimi production məlumatlarını oxumur və dəyişmir.
- Runtime Profile, Notifications, Audit, Settings, Users və Roles səhifələri application-system/application-access
  endpoint-lərinə bağlandı; server icazəsi UI görünüşündən asılı deyil.
- Redux-da builder state və runtime/preview state ayrıldı.

Yoxlama:

- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.

- Dashboard builder API audit — `50/50` uğurlu.
- Page templates + preview API audit — `29/29` uğurlu.
- Schema impact API audit — `25/25` uğurlu.
- Application UI runtime API audit — `30/30` uğurlu.
- Interaktiv browser runtime bu sessiyada mövcud olmadığı üçün avtomatik vizual klik testi icra edilmədi.

## 2026-07-22 — Application RBAC sistem naviqasiyası

- Application sistem səhifələri vahid katalogda toplandı; ilkin application və sonradan yaradılan panellər eyni müqavilədən materializasiya olunur.
- RBAC application üçün `Users` və `Roles and permissions` səhifələri avtomatik yaradılır; SIMPLE application bu səhifələri almır.
- UI access policy müqaviləsinə `ownerOnly` əlavə edildi. Settings, Users və Roles səhifələri adi üzvün runtime bootstrap cavabına daxil edilmir.
- SIMPLE → RBAC keçidində idarəetmə səhifələri yaradılır/bərpa olunur, RBAC → SIMPLE keçidində soft-delete edilir; təkrar keçid idempotentdir.
- Mövcud RBAC application-ları və Settings siyasəti üçün production-safe data migration əlavə edildi.
- Runtime naviqasiyasının owner və adi member üçün həqiqətən fərqli olduğu API audit ilə təsdiqləndi.

Yoxlama:

- Backend build — uğurlu.
- Prisma migration deploy — uğurlu.
- Application system API audit — `34/34` uğurlu.
- Application access-mode API audit — `29/29` uğurlu.
- Application UI runtime API audit — `30/30` uğurlu.
- Application access API audit — `51/51` uğurlu.

## 2026-07-22 — Published runtime sistem idarəetmə ekranları

- Runtime `Users` səhifəsi real application membership və invitation endpoint-ləri ilə tam idarəetmə ekranına çevrildi.
- Site Root yeni üzv dəvət edə, dəvəti ləğv edə, üzvü dayandıra/aktivləşdirə, silə və bir üzvə çoxlu application rolu verə bilir.
- Runtime `Roles and permissions` səhifəsində rol yaratma/silmə və permission assignment bağlandı; immutable system/default/owner rolları UI-dan dəyişdirilmir.
- Profil səhifəsi application-local profil məlumatlarını version-aware formada redaktə edir.
- Bildiriş səhifəsi oxunmuş statusunu, `read-all` əməliyyatını və Site Root üçün bütün üzvlərə bildiriş göndərməni dəstəkləyir.
- Settings səhifəsi application system settings endpoint-inə bağlandı və optimistic version ilə saxlanılır.
- Model tələb edən page template üçün cədvəl yoxdursa frontend sorğunu göndərmədən aydın xəbərdarlıq göstərir.
- Studio preview event listener-i stabil callback/dependency lifecycle-a keçirildi.
- Studio `ResourceSections` faylından artıq route-u olmayan Data, Access və application notification/audit ekranları çıxarıldı;
  Files və Studio Settings yalnız builder məsuliyyətləri ilə yenidən quruldu.
- Studio Settings request-i DTO allow-list ilə məhdudlaşdırıldı; database-dən gələn `id`, timestamp və digər artıq sahələr
  artıq PATCH sorğusuna göndərilmir.

Yoxlama:

- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.
- Backend system/access endpoint müqavilələri əvvəlki `34/34` və `51/51` auditləri ilə təsdiqlənib.

## 2026-07-22 — Data relation pair invariant and schema diagram

- Eyni application daxilində eyni iki cədvəl arasında yalnız bir aktiv əlaqə qaydası backend-də tətbiq edildi.
- Cədvəl cütünün istiqaməti tərsinə çevrilərək ikinci əlaqə yaradılması da `RELATION_PAIR_TAKEN` (`409`) ilə bloklanır.
- Paralel sorğuların qaydanı keçməməsi üçün sıralanmış model cütü əsasında PostgreSQL transaction advisory lock əlavə edildi.
- Bir cədvəlin özü ilə əlaqəsi `RELATION_SELF_REFERENCE_NOT_ALLOWED` (`400`) ilə bloklandı.
- Builder API audit-inə tərs istiqamətli təkrar cədvəl cütü ssenarisi əlavə edildi.
- Frontend relation formu backend kontraktına tam uyğunlaşdırıldı: mənbə/hədəf açarları, cardinality, silinmə davranışı,
  məcburilik və explicit CASCADE təsdiqi daxil edildi.
- Frontend mövcud əlaqəsi olan cədvəl cütlərini seçimdən çıxarır və ikinci əlaqəni sorğu göndərmədən əvvəl aydın xəta ilə bloklayır.
- Studio schema bölməsinə SQL diagram üslublu qraf əlavə edildi: cədvəl kartları, istiqamətli oxlar, relation açar etiketləri,
  cardinality rəngləri və seçilmiş əlaqənin texniki detalları göstərilir.
- Frontend publish axını stale local revision-dan ayrıldı: hər publish-dən dərhal əvvəl serverdən son draft revision alınır.
- Həqiqi paralel dəyişiklik zamanı `DRAFT_REVISION_CONFLICT` latest draft-ı Redux state-ə yükləyir və istifadəçiyə yenidən baxıb
  publish etməsi üçün aydın konflikt mesajı göstərir; uğurlu publish-dən sonra application və builder state yenilənir.

Yoxlama:

- Dashboard builder API audit — `50/50` uğurlu; self-reference `400`, təkrar cədvəl cütü isə `409 RELATION_PAIR_TAKEN` qaytardı.
- Backend build və dəyişən service scope-u üzrə ESLint — uğurlu.
- Frontend ESLint və production build — uğurlu.
- Latest-revision publish frontend regression yoxlaması — ESLint və production build uğurlu.

## 2026-07-22 — Builder Studio və runtime UX contract freeze

- Bu mərhələdə istifadəçi göstərişinə uyğun olaraq kod dəyişdirilmədi; əvvəlcə məhsul, frontend və backend
  qərarları sənədləşdirildi.
- Builder Studio, Preview Runtime və Published Runtime sərhədi ayrıca normativ sənəddə müəyyən edildi.
- Studio application navigation-dan runtime-a aid Data, Users, Roles/Permissions, Notifications və Audit
  səhifələrinin çıxarılması qərara alındı.
- Dizayn katalogu, ilk `Smart Dashboard 01` template-i, contextual table/field/relation action-ları, immutable
  UUID primary key, virtual FK presentation və delete-impact UX-i dəqiqləşdirildi.
- Panel page-lərinin runtime sidebar-a materialization-u, SIMPLE/RBAC navigation filtering-i və record CRUD-un
  runtime Table/Form/Detail səhifələrində aparılması müəyyən edildi.
- Preview-nin Studio chrome-dan ayrı açılması, fixed preview banner, banner daxilindən authenticated publish və
  eyni tabda published manifestə keçid axını müəyyən edildi.
- Application creator üçün runtime-da `Site Root` təqdimatı və application Settings-in yalnız owner membership
  üçün görünməsi/security qaydası donduruldu.
- İcra planı `UX0–UX7` mərhələlərinə və 12 maddəlik MVP acceptance criteria-ya bölündü.

Sənədlər:

- `docs/platform/BUILDER-STUDIO-UX.md`
- `docs/platform/{README,DATA-ENGINE,PAGE-BUILDER,PUBLISHING,SYSTEM-PAGES,APPLICATION-ACCESS,ROADMAP}.md`
- `docs/technical/{README,FRONTEND-HANDOFF,API-BUILDER-RUNTIME}.md`

## 2026-07-22 — Frontend/backend tam Studio inteqrasiyası

- Frontend işi `feature/full-backend-integration` branch-ində davam etdirildi; mövcud istifadəçi dəyişiklikləri qorundu.
- HTTP client multipart `FormData` upload-u dəstəkləyəcək şəkildə düzəldildi; token refresh single-flight davranışı saxlanıldı.
- Application, builder, data schema, records, files, application access/RBAC, publishing və application system endpoint-ləri üçün ayrıca API qatları əlavə edildi.
- Workspace kartından yeni tabda application siyahısına, oradan isə ayrıca Application Studio-ya keçid quruldu.
- Real application yaratma formunda panel rejimi, layout, SIMPLE/RBAC, qeydiyyat rejimi və ilk panel seçimi backend DTO-su ilə uyğunlaşdırıldı.
- Redux-a application, builder və application resource state-ləri əlavə edildi.
- Studio daxilində overview, data schema, relation, səhifə, responsive component canvas, record data, üzv/dəvət, application RBAC, file asset, notification, audit, publish və settings bölmələri backendə qoşuldu.
- Draft application-da record yaradılmasının bloklanması frontend axınında nəzərə alındı; Data bölməsi publish-dən sonra açılır.
- Application domain event-ləri Studio-nun backend state-ni debounce ilə yenidən yükləyir.
- Pozulmuş route Azərbaycan mətnləri UTF-8 mətnlərlə yenidən quruldu.
- Studio create form-larında DTO allow-list tətbiq edildi; model request-indən qadağan `slug`, relation request-indən isə artıq `key/slug` sahələri çıxarıldı.
- Application access response mapper-i backend-in `memberships` kontraktına uyğunlaşdırıldı, kolleksiyalar defensive array fallback ilə qorundu və route-level Error Boundary əlavə edildi.

Yoxlama:

- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.
- Real lokal API contract ssenarisi — login, workspace, application, panel, page, model, field, component, publish validation, publish, record create/query, access, members, roles və assets uğurlu.
- Dəyişən backend scope-u üzrə ESLint — uğurlu.

## 2026-07-21 — Application runtime authorization və record permission enforcement

- `feature/application-runtime-authorization` branch-ində ortaq `ApplicationRuntimePolicyService` yaradıldı; runtime application identity, aktiv membership, virtual owner access, effektiv rollar və permission code-lar üçün vahid source-of-truth oldu.
- Workspace membership artıq yaradılmış application-un runtime login/access hüququ kimi qəbul edilmir. Root istisna olmaqla hər runtime istifadəçisi həmin application-da aktiv membership daşımalıdır; suspended və başqa tenant istifadəçisi resurs mövcudluğunu sızdırmayan `404` alır.
- SIMPLE application-da aktiv USER membership mövcud record ownership scope-u ilə işləyir. RBAC application-da model üzrə `View`, `Create`, `Update`, `Delete` permission-ları hər query və mutation-da server-side yoxlanır.
- Application OWNER virtual tam giriş saxlayır; bu giriş role assignment və wildcard permission sətri ilə təmsil edilmir və başqa application-a keçmir.
- Relation read həm mənbə, həm də hədəf model üçün `View` permission tələb edir. Owner/assignee principal-ları artıq workspace deyil, aktiv application membership sərhədində doğrulanır.
- `GET /api/{lang}/applications/{applicationId}/access/me` endpoint-i frontend/runtime üçün təhlükəsiz application metadata-sı, membership, rollar, effektiv permission code-lar və owner statusu qaytarır.
- AZ/EN/RU response mətni və Swagger route-u əlavə edildi.

Yoxlama:

- Dynamic record engine + runtime authorization real HTTP auditi — 54/54 uğurlu.
- SIMPLE member ownership, outsider isolation, RBAC permission deny/allow, effektiv access projection, permission dəyişikliklərinin dərhal tətbiqi və membership suspension ssenariləri uğurlu.
- Application access regressiya auditi — 51/51 uğurlu.
- Dashboard builder regressiya auditi — 43/43 uğurlu.
- Backend production build və əlaqəli ESLint — uğurlu.

## 2026-07-21 — Application-scoped RBAC idarəetməsi

- `feature/application-rbac-management` branch-ində application permission catalog, role CRUD, role-permission replacement və membership üçün çoxlu rol assignment endpoint-ləri quruldu.
- RBAC route-ları yalnız application OWNER və ya platform root üçün açıqdır; SIMPLE application-a RBAC əməliyyatı `409`, başqa tenant/member üçün resurs mövcudluğunu sızdırmayan `404` qaytarır.
- System owner və default rollar immutable saxlanır; `APPLICATION_*` ad sahəsi custom rollar üçün rezervdir.
- Custom rol adı application daxilində normalize olunmuş unique identity-dir; update, permission replacement və member-role replacement optimistic version ilə qorunur.
- Permission və role ID-lərinin həmin application-a aid, aktiv və uyğun tipdə olması server-side yoxlanır. OWNER access virtualdır və custom role assignment ilə dəyişdirilə bilmir.
- İstifadədə olan custom rol silinmir; assignment-lar çıxarıldıqdan sonra soft-delete edilir.
- Bütün RBAC mutation-ları audit log və outbox event-i ilə transaction daxilində yazılır; AZ/EN/RU response mətnləri və Swagger route-ları əlavə edildi.

Yoxlama:

- Application access + RBAC real HTTP auditi — 51/51 uğurlu.
- SIMPLE/RBAC mode sərhədi, tenant isolation, system-role immutability, normalized duplicate, permission replacement, stale version, multi-role assignment və in-use delete guard ssenariləri uğurlu.
- Backend production build və əlaqəli ESLint — uğurlu.

## 2026-07-21 — Application membership və invitation foundation

- `feature/application-access-foundation` branch-ində platform workspace üzvlüyündən ayrı application istifadəçi sərhədi quruldu.
- `ApplicationMembership`, `ApplicationInvitation`, application-scoped role/permission/assignment modelləri və onların təhlükəsiz unique/index əlaqələri Prisma sxeminə əlavə edildi.
- `20260721140312_application_access_foundation` migration-u yaradıldı və lokal PostgreSQL-ə tətbiq edildi; mövcud application creator-ları OWNER membership kimi backfill olunur.
- Application yaradılması OWNER membership-i atomik yaradır; RBAC application üçün dəyişdirilməz owner və default user rolları da bootstrap edilir.
- Member list, suspend/reactivate, soft remove, invitation create/list/revoke və invitation accept endpoint-ləri əlavə edildi.
- Invitation üçün yalnız SHA-256 hash bazada saxlanır; raw 256-bit token yalnız create response-da bir dəfə qaytarılır. Replay, expiry, email mismatch və superseded invitation halları bloklanır; membership reaktivasiya ediləndə köhnə role assignment-ları təmizlənir.
- Son aktiv owner invariantı application row lock ilə qorunur; paralel owner suspend sorğuları application-u ownersiz qoya bilmir.
- Model yaradıldıqda RBAC application daxilində `View`, `Create`, `Update`, `Delete`, `Export` permission-ları avtomatik yaradılır; model silindikdə deaktiv edilir.
- Access mutation-ları audit log və outbox event-i ilə eyni transaction-da yazılır. Raw invitation token təhlükəsizlik səbəbilə durable outbox-a yazılmır; mail delivery adapteri növbəti mərhələdə one-time secret ötürmə sərhədi ilə bağlanacaq.
- AZ/EN/RU response mətnləri və Swagger route-ları əlavə edildi.

Yoxlama:

- Application access real HTTP auditi — 38/38 uğurlu.
- Tenant isolation, owner bootstrap, hash-only persistence, email binding, replay, revoke, expiry, stale version, reinvite/reactivation, RBAC default role/permission və paralel last-owner ssenariləri uğurlu.
- Dashboard builder regressiya auditi — 43/43 uğurlu.
- Builder components regressiya auditi — 37/37 uğurlu.
- Dynamic record engine regressiya auditi — 35/35 uğurlu.
- Page templates/preview regressiya auditi — 29/29 uğurlu.
- Backend production build, əlaqəli ESLint və audit script syntax yoxlaması — uğurlu.

## 2026-07-21 — Backend feature branch-lərinin main inteqrasiyası

- `feature/dynamic-record-engine-backend`, `feature/builder-components-backend` və
  `feature/page-templates-preview-runtime` branch-ləri ayrıca GitHub remote-a push edildi.
- Branch-lər asılılıq ardıcıllığı ilə `main`-ə ayrıca merge commit-lər vasitəsilə birləşdirildi:
  Dynamic Record Engine → Builder Components → Page Templates/Preview Runtime.
- Merge conflicts yaranmadı; production/Azure deploy bu əməliyyatın scope-una daxil edilmədi.

## 2026-07-21 — Page templates və təhlükəsiz draft preview runtime

- Builder Components mərhələsi `a0142bc` (`feat(builder): add versioned components and typed bindings`)
  lokal commit-i ilə bağlandı; yeni iş `feature/page-templates-preview-runtime` branch-ində aparıldı.
  Remote-a push və production/Azure dəyişikliyi edilmədi.
- Version 1 page template registry-si `blank`, `data-table`, `crud-management` və `analytics-overview`
  şablonları üçün quruldu. Hər şablon tələb etdiyi model və yaradacağı component tiplərini açıq contract kimi qaytarır.
- Template apply əməliyyatı real `BuilderPage` və `BuilderComponent` sətirlərini bir transaction-da materializasiya edir;
  template key/version provenance məlumatı page presentation metadata-sında saxlanır.
- Data-aware template-lər seçilmiş modelin aktiv field-lərindən typed Table/Form/Statistic binding-ləri yaradır və
  mövcud component registry, minimum ölçü, responsive grid, overlap və binding validator-larından keçir.
- Template apply draft row lock, başlanğıc revision yoxlaması, 100-page limiti və unique page key/slug constraint-i ilə
  qorunur. Paralel eyni slug apply request-lərindən yalnız biri qalib gəlir.
- Publish snapshot və validation məntiqi ayrıca `PublishingCompilerService`-ə çıxarıldı; publish və preview eyni
  compiler/source-of-truth istifadə edir.
- `PreviewToken` modeli əlavə edildi. Raw 256-bit token yalnız create response-da bir dəfə qaytarılır; database-də
  yalnız SHA-256 hash, application, draft revision, creator, expiry, revoke və last-access metadata-sı saxlanır.
- `20260721134959_page_templates_preview_runtime` migration-u lokal PostgreSQL-ə tətbiq edildi.
- Preview token müddəti 60–900 saniyədir, hər application üçün maksimum 10 aktiv token yaradılır və list response-u
  heç vaxt raw token və ya token hash qaytarmır.
- Public preview bootstrap və panel/page resolution endpoint-ləri əlavə edildi. Response `no-store` və `noindex`
  header-ləri ilə verilir, yalnız aktiv draft strukturunu və page üçün tələb olunan model schema-sını qaytarır.
- Preview data mode hazırda qəsdən `SCHEMA_ONLY`-dir; public capability URL tətbiqin real record-larını sızdırmır.
- Token draft revision-a bağlıdır: draft dəyişdikdə köhnə token başqa məzmunu səssiz göstərmir və `409` qaytarır;
  revoke və expiry `410`, saxta token və route `404` qaytarır.
- Template apply, preview token create və revoke əməliyyatları audit log + outbox event-i ilə eyni transaction-da yazılır.
- AZ/EN/RU response mətnləri və Swagger controller-ləri əlavə edildi.
- Təkrar istifadə olunan `npm run audit:preview` real HTTP audit skripti yaradıldı və audit datasını sonda təmizləyir.

Yoxlama:

- Page templates + preview API auditi — 29/29 uğurlu.
- Dashboard builder regressiya auditi — 43/43 uğurlu.
- Builder components regressiya auditi — 37/37 uğurlu.
- Dynamic record engine regressiya auditi — 35/35 uğurlu.
- Raw token persistence/list leakage, tenant isolation, public bootstrap/page, security header-ləri, stale revision,
  revoke, expiry, yanlış route və outbox persistence ssenariləri uğurlu.
- Backend production build və əlaqəli ESLint — uğurlu.
- Prisma validate/generate və 17 migration status — uğurlu.

## 2026-07-21 — Versioned builder components və typed data binding

- Əvvəlki dynamic record engine işi `ff93fc6` (`feat(records): implement dynamic record engine`)
  lokal commit-i ilə bağlandı; yeni iş `feature/builder-components-backend` branch-ində aparıldı.
  Remote-a push və production/Azure dəyişiklik edilmədi.
- `BuilderComponent` ayrıca source-of-truth aggregate kimi Prisma sxeminə əlavə edildi. Component-lər
  artıq `BuilderPage.layout.components` daxilində adsız JSON obyektləri kimi saxlanmır.
- `20260721131357_builder_components` migration-u yaradılıb lokal PostgreSQL-ə tətbiq edildi;
  page-scoped key unique constraint-i, tenant/page/type indeksləri, optimistic version və soft-delete
  metadata-sı əlavə olundu.
- Version 1 component registry-si real implementasiya olunan `TABLE`, `FORM`, `DETAIL`, `STATISTIC`
  tipləri üçün quruldu; registry minimum grid ölçüsü, data source və icazəli typed action-ları qaytarır.
- Component list/get/create/update/delete və full-set responsive layout endpoint-ləri yaradıldı.
  Page detail response-u aktiv component-ləri order ilə birlikdə qaytarır.
- Desktop/tablet/mobile 12-column grid normalize edilir; bounds, minimum ölçü və rectangle overlap
  server-side yoxlanılır. Eyni page-də create/update/layout page row lock altında yenidən yoxlanılır.
- Full layout save bütün aktiv component-ləri dəqiq bir dəfə tələb edir; component version-ları ilə
  optimistic conflict tətbiq edilir. Paralel iki layout write-dan yalnız biri qalib gəlir.
- Binding validator model/field tenant sərhədini, Table columns/filter/sort-u, CREATE Form required
  field coverage-i, UPDATE/Detail record route parametrini və Statistic numeric aggregation field-ini yoxlayır.
- Config whitelist və typed action validator arbitrary config/action qəbul etmir; action target page eyni
  application daxilində olmalıdır. Filter operator və value tipi runtime query contract-ı ilə eyniləşdirildi.
- `COUNT`, `SUM`, `AVG`, `MIN`, `MAX` üçün ownership-aware record aggregate endpoint-i əlavə edildi;
  Statistic component artıq yalnız metadata deyil, real runtime məlumat mənbəyinə malikdir.
- Model/field silinməsi aktiv component binding-i olduqda `409` ilə bloklanır. Aktiv record-u olan model də
  silinə bilmir. Page soft-delete zamanı ona bağlı component-lər eyni transaction-da soft-delete olunur.
- Hər component mutation draft revision-u dəyişir və audit log + outbox event-i eyni transaction-da yazır.
- Publish snapshot component-ləri daxil edir və registry version, responsive grid, overlap, model/field binding
  və typed action page target-larını yenidən yoxlayır; mutation qatından yan keçmiş köhnə binding publish olunmur.
- Component və aggregate response-ları AZ/EN/RU lokalizasiya fayllarına, route-lar Swagger-a əlavə edildi.
- Təkrar istifadə olunan `npm run audit:components` real HTTP audit skripti yaradıldı; yaratdığı tenant datasını
  sonda lokal bazadan təmizləyir.

Yoxlama:

- Component API və integration auditi — 37/37 uğurlu.
- Dynamic record engine regressiya auditi — 35/35 uğurlu.
- Dashboard builder regressiya auditi — 43/43 uğurlu.
- Paralel layout write — dəqiq bir HTTP 200 və bir HTTP 409.
- Stale/deprecated field binding publish compiler-də bloklandı.
- Statistic SUM və OWNER-scoped COUNT real record-lar üzərində yoxlandı.
- Backend production build və əlaqəli ESLint — uğurlu.
- Prisma validate/generate, 16 migration status və permission seed — uğurlu.

## 2026-07-21 — Dynamic record engine backend

- İş ayrıca `feature/dynamic-record-engine-backend` branch-ində aparıldı; production/Azure serverinə toxunulmadı.
- Published və `ACTIVE` dashboard application-ları üçün metadata-driven runtime record API-si yaradıldı:
  list, typed query, create, get, update, delete və relation traversal.
- Prisma sxeminə tenant sərhədli `ApplicationRecord`, `RecordRelation`, `RecordIndexValue` və
  `RecordUniqueValue` modelləri əlavə edildi; JSONB payload, schema version, owner/assignee,
  optimistic version və soft-delete metadata-sı saxlanılır.
- `20260721121256_dynamic_record_engine` migration-u yaradılıb lokal PostgreSQL-ə tətbiq edildi və
  Prisma Client yenidən generasiya olundu.
- Bütün field tipləri üçün server-side normalize/validation, required/default, enum options,
  min/max/pattern və unknown-field qoruması qoşuldu. Field `defaultValue` builder DTO və persistence
  qatında real işlək vəziyyətə gətirildi.
- Unique dəyərlər SHA-256 registry ilə DB səviyyəsində qorunur; soft-delete zamanı registry təmizlənir
  və dəyər təhlükəsiz şəkildə yenidən istifadə oluna bilir.
- Search/filter/sort raw SQL qəbul etmir: yalnız metadata-da icazə verilən searchable/indexed/sortable
  field-lər və typed operator whitelist-i işləyir; pagination maksimum 100-dür.
- Record access `SHARED`, `OWNER`, `ASSIGNED` ownership mode-larına görə məhdudlaşdırılır. Workspace
  OWNER/ADMIN manager scope alır; member yalnız öz owner/assignee qeydlərini görür və relation vasitəsilə
  scope sərhədini keçə bilmir.
- `ownerId` və `assignedTo` yalnız aktiv workspace membership-i olan istifadəçilərə verilə bilər.
- One-to-one, one-to-many və many-to-many runtime edge-ləri atomik saxlanılır; cardinality DB unique
  constraint-lərlə qorunur, required relation yoxlanılır, RESTRICT/SET_NULL/CASCADE delete davranışları
  və 100-record synchronous cascade limiti tətbiq edilir.
- Record mutation-ları audit log və outbox event-i eyni transaction daxilində yazır.
- Records permission kataloqu, Swagger controller-i və AZ/EN/RU response mətnləri əlavə edildi.
- Təkrar istifadə olunan `npm run audit:records` real HTTP audit skripti yaradıldı və audit datası sonda
  lokal bazadan təmizlənir.

Yoxlama:

- Prisma format/validate/generate və migration apply — uğurlu.
- Backend production build — uğurlu.
- Records və data-schema modullarında ESLint — uğurlu.
- Real API audit — 33/33 uğurlu.
- Mövcud dashboard-builder regressiya auditi — 43/43 uğurlu.
- Audit tenant isolation, OWNER scope, invalid principal, typed validation/query, relation read/write,
  `IN` filter, null-last custom sort, field default, DB unique, optimistic conflict, RESTRICT və SET_NULL
  davranışı, soft-delete-dən sonra unique reuse-u əhatə edir.

## 2026-07-21 — Dashboard builder backend foundation

- İş ayrıca `feature/dashboard-builder-backend` branch-ində aparıldı; production serverə toxunulmadı.
- Prisma sxeminə `Application`, `ApplicationPanel`, `BuilderPage`, `DataModel`, `DataField`,
  `DataRelation`, `ApplicationDraft` və `PublishedVersion` aggregate-ləri, status/type enum-ları,
  tenant indeksləri, optimistic version sahələri və cascade sərhədləri əlavə edildi.
- `20260721114209_dashboard_builder_foundation` migration-u yaradıldı, lokal PostgreSQL-ə tətbiq edildi
  və Prisma Client yenidən generasiya olundu.
- Workspace OWNER/ADMIN üçün dashboard application CRUD-u quruldu. Landing type endpoint-dən qəsdən
  açılmadı; bu mərhələ yalnız Dashboard məhsuludur.
- Application yarananda revision-lı draft, default panel və beş sabit səhifə — Dashboard, Profile,
  Notifications, Audit logs, Settings — eyni transaction daxilində yaradılır.
- Single/multiple panel idarəsi, default/last-active invariant-ləri və yeni panel üçün ayrıca sabit
  səhifə bootstrap-u əlavə edildi.
- Page builder üçün list/get/create/update/delete/reorder API-ləri, 12-column structured layout,
  data binding metadata-sı, system/home page qoruması və optimistic version conflict tətbiq edildi.
- Data schema üçün model, field və relation API-ləri yaradıldı. Hər modelə `id`, `created_at`,
  `updated_at`, `created_by`, `owner_id`, `version` system field-ləri avtomatik əlavə olunur və
  dəyişdirilmədən qorunur.
- Relation-lar yalnız eyni application daxilində qurulur; one-to-one, one-to-many və many-to-many
  dəstəklənir, CASCADE yalnız explicit təsdiqlə qəbul olunur, əlaqəli modelin silinməsi bloklanır.
- Bütün builder mutation-ları application version/draft revision artırır, əvvəlki validation nəticəsini
  etibarsız edir və eyni transaction-da audit log + outbox event yazır.
- Publish validation, revision conflict, paralel publish lock, immutable JSON snapshot və version history
  əlavə edildi. `ACTIVE` statusu adi PATCH ilə verilə bilmir, yalnız uğurlu publish təyin edir.
- Applications və Builder permission kataloqları seed registry-yə, AZ/EN/RU response mətnləri lokalizasiya
  JSON-larına əlavə edildi.
- Təkrar istifadə olunan `npm run audit:builder` real API audit skripti yaradıldı; audit sonunda yaratdığı
  workspace, istifadəçilər və əlaqəli məlumatlar lokal bazadan təmizlənir.

Yoxlama:

- Prisma schema validate/generate — uğurlu.
- Migration status — 14 migration, database schema up to date.
- Permission seed — uğurlu.
- Backend production build — uğurlu.
- Yeni backend modullarında ESLint — uğurlu.
- İki ayrı CUSTOMER ilə tenant isolation — owner üçün 200, kənar customer üçün 404.
- Dashboard application, iki panel, 10 sabit səhifə, custom table səhifəsi, reorder — uğurlu.
- İki model, avtomatik system field-lər, əlavə field CRUD-u və relation lifecycle — uğurlu.
- System səhifəsinin silinmə qoruması — HTTP 400.
- Aktiv relation olan modelin silinmə qoruması — HTTP 409.
- Paralel eyni-revision publish — dəqiq bir HTTP 201 və bir HTTP 409; yalnız bir immutable version.
- Tam real dashboard-builder API audit — 43/43 uğurlu.

## 2026-07-21 — Notification dropdown və ayrıca inbox səhifəsi

- Header konteynerinin `overflow-hidden` davranışı aradan qaldırıldı; notification dropdown artıq navbar sərhədi
  tərəfindən kəsilmir və tam görünür.
- Dropdown yalnız son 5 bildirişi göstərən sürətli preview formasına keçirildi.
- Dropdown footer-inə `Daha çox` action-u əlavə edildi.
- `Daha çox` admin panelində `/admin/notification-center`, Owner Studio-da isə `/studio/notifications`
  ünvanına yönləndirir.
- Hər iki panel üçün sidebar-da görünməyən, amma route sistemində qorunan ortaq notification inbox səhifəsi yaradıldı.
- Inbox səhifəsinə 100 bildirişin yüklənməsi, unread göstəricisi, hamısını oxu, mətn axtarışı, status/type filterləri,
  tək bildirişi oxuma və təhlükəsiz daxili action route-a keçid əlavə edildi.

Yoxlama:

- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.
- In-app vizual yoxlama mühitdə aktiv brauzer olmadığı üçün avtomatlaşdırıla bilmədi.

## İş qaydası

- Hər material kod, schema, config və sənəd dəyişikliyi ayrıca qeyd olunur.
- Qeyddə tarix, sahə, dəyişiklik, səbəb və yoxlama nəticəsi göstərilir.
- Tam tamamlanmayan məsələ `Açıq məsələ` kimi saxlanılır.
- Lokal iş production/Azure mühitinə avtomatik tətbiq edilmir.
- Yeni testlərin yazılması hazırda prioritet deyil; mövcud testlər regressiya
  yoxlaması üçün qorunur.

## 2026-07-17 — Platform IAM və application IAM sərhədi auditi

Sahə: Prisma schema, Users/Roles/Permissions/Auth modulları və platform access
sənədləri

- Hazırkı kodun platformanın kök IAM sistemini idarə etdiyi təsdiqləndi:
  platform user, platform role, platform permission, permission module, session
  və authorization cache.
- `APPLICATION-ACCESS.md` sənədində hər yaradılan sistem üçün `SIMPLE | RBAC`
  modeli nəzərdə tutulub.
- Prisma schema və runtime modullarında application-scoped member, role,
  permission və assignment modellərinin hələ implementasiya edilmədiyi təsdiqləndi.
- Nəticə: platforma-kök IAM əsasları işləkdir, amma hər sistemin öz ayrıca auth/RBAC
  sistemi hələ kod səviyyəsində tamamlanmayıb.
- Kök `Role`/`Permission` cədvəllərinə sadəcə `applicationId` əlavə edib iki IAM
  sərhədini qarışdırmamaq qərarı qorundu; application IAM ayrıca bounded context
  kimi qurulmalıdır.

Yoxlama: read-only schema və sənəd auditi aparıldı; kod və production dəyişmədi.

## 2026-07-17 — Authorization cache Redis-ə keçirildi

Sahə: `AuthzCacheService`, JWT guard, Roles/Users/Permissions invalidation axını

- Proses yaddaşındakı `Map` əsaslı authorization cache Redis əsaslı paylaşılan
  cache ilə əvəz edildi.
- Cache key formatı `iam:authz:user:{userId}` olaraq sabitləndi.
- Permission kodları deduplicate edilərək JSON formasında TTL ilə saxlanılır.
- JWT guard cache əməliyyatlarını async gözləyəcək şəkildə yeniləndi.
- Permission, module, role-permission və user-role dəyişikliklərindən sonrakı
  invalidation əməliyyatları async Redis invalidation-a keçirildi.
- Redis read/write/invalidation xətasında authorization allow edilmir: cache miss
  qaytarılır və JWT guard permission-ları source-of-truth database-dən hesablayır.
- Service shutdown zamanı Redis connection təhlükəsiz bağlanır.
- `AUTHZ_CACHE_TTL_SECONDS` lokal və production environment nümunələrinə əlavə
  edildi; qəbul edilən interval 5–3600 saniyədir, default 60 saniyədir.
- Mövcud cache testi async API-yə uyğunlaşdırıldı; yeni test əlavə edilmədi.

Yoxlama:

- Əlaqəli ESLint yoxlaması uğurlu.
- TypeScript/Nest build uğurlu.
- Production serverə giriş və dəyişiklik edilmədi.

## 2026-07-18 — Smart Front referans arxitekturasına keçirildi

- `smart-front`, `D:\vivex\projects\SmartLife-web` layihəsinin page/layout/config/route/
  service/store/widget bölgüsünə uyğun restrukturizasiya edildi.
- Auth səhifəsi həmin referansın light sign-in/QR kompozisiyasına uyğunlaşdırıldı və
  dark-mode switch çıxarıldı.
- Auth QR paneli saxta şəkil əvəzinə mövcud Smart Back QR create/status/exchange
  endpoint-lərinə bağlandı.
- Workspace UI enum xətası düzəldildi: frontend artıq backend-ə yalnız `PERSONAL` və
  `COMPANY` göndərir.
- Dəyişiklik və yoxlamaların tam siyahısı `smart-front/WORKLOG.md` faylındadır.
- Smart Back source koduna, schema-ya və production serverə dəyişiklik edilmədi.

## 2026-07-17 — Permissions strukturunun real qatlara ayrılması

Sahə: `src/modules/permissions`

- `ModulesController` və `PermissionsController` ayrı saxlanıldı. Səbəb:
  `Module` və `Permission` ayrıca Prisma modeli, biznes resource-u və
  `/api/{lang}/modules`, `/api/{lang}/permissions` route kontraktıdır.
- Boş `repositories/` qovluğu real `ModuleRepository` və
  `PermissionRepository` implementasiyaları ilə dolduruldu.
- Catalog/detail/list read sorğuları service-lərdən repository qatına çıxarıldı.
- Boş `mappers/` qovluğu real `module.mapper.ts` və `permission.mapper.ts` ilə
  dolduruldu; response mapping service-lərdən çıxarıldı.
- Qeyri-müəyyən `CatalogSupportService` adı
  `PermissionCatalogSupportService` olaraq dəyişdirildi. Roles və Users
  modullarındakı dependency import-ları yeni ada keçirildi.
- İstifadə olunmayan boş `events/` qovluğu silindi.
- Repository payload-ları və mapper-lər Prisma tipləri ilə compile-time təhlükəsiz
  edildi.
- Dəyişiklik toxunan Permissions, Roles və Users faylları Prettier qaydasına
  salındı; biznes davranışı və endpoint URL-ləri dəyişdirilmədi.

Yoxlama:

- Permissions ESLint yoxlaması uğurlu.
- TypeScript/Nest build uğurlu.
- Qərara uyğun yeni test yazılmadı.
- Production serverə giriş və dəyişiklik edilmədi.

## 2026-07-17 — Permissions localization və type-safety təmizliyi

Sahə: `src/modules/permissions`, `src/common/i18n/locales`

- Module/Permission not-found, duplicate-code və optimistic version conflict
  xətaları ingiliscə hardcode-dan çıxarıldı.
- Həmin business error mesajları `az`, `en`, `ru` locale kataloqlarına əlavə
  edildi və request-də seçilmiş dilə bağlandı.
- Permission və module response mapper-lərindəki `any` tipləri Prisma payload
  tipləri ilə əvəz edildi.
- Mapper-lər callback kimi təhlükəsiz istifadə üçün arrow member formasına
  keçirildi.
- Module status dəyişiklik response-u natamam permission obyektləri deyil, tam
  catalog module və permission usage məlumatı qaytaracaq şəkildə düzəldildi.
- Catalog `ETag` dəyəri üçün təhlükəsiz string type guard əlavə edildi.
- Permissions qovluğundakı fayllar layihənin Prettier qaydasına salındı.

Yoxlama:

- Permissions ESLint yoxlaması uğurlu.
- TypeScript/Nest build uğurlu.
- Qərara uyğun olaraq yeni test yazılmadı və test suite bu addımda işlədilmədi.
- Production serverə giriş və dəyişiklik edilmədi.

## 2026-07-17 — Layihə yaddaşı yaradıldı

Sahə: `docs`

- `docs/WORKLOG.md` daimi texniki yaddaş kimi yaradıldı.
- Bundan sonrakı dəyişikliklərin burada qeyd edilməsi komanda qaydası oldu.
- Permissions və Roles modullarının mövcud vəziyyəti audit edildi. Əsas CRUD,
  status, assignment, audit, cache invalidation və transactional outbox record
  məntiqinin artıq mövcud olduğu təsdiqləndi.
- Permissions sənədində qalan real boşluğun outbox publisher/retry worker olduğu
  müəyyən edildi. Transport və multi-instance claim modeli seçilmədən saxta
  publisher əlavə edilməməsi qərara alındı.

Yoxlama: yalnız read-only struktur auditi aparıldı; production serverə giriş və
dəyişiklik edilmədi.

## 2026-07-17 — Auth token qatının ayrılması

Sahə: `src/modules/auth/services/tokens`

- Token və session yaradılması `TokenService`-ə çıxarıldı.
- Refresh rotation, atomik claim və token reuse detection
  `RefreshTokenService`-ə çıxarıldı.
- Logout və komprometasiya olunmuş token family revocation
  `TokenRevocationService`-ə çıxarıldı.
- `AuthService` credentials və auth axınlarının orchestrator-u kimi sadələşdirildi.
- Audit və outbox yazıları aid olduqları database transaction daxilində saxlanıldı.
- Endpoint URL-ləri və response kontraktları dəyişdirilmədi.

Yoxlama:

- ESLint uğurlu.
- Build uğurlu.
- Unit testlər: 25/25.
- E2E testlər: 5/5.
- Open handle aşkarlanmadı.

## Açıq məsələlər

- Outbox publisher/retry worker üçün transport seçimi və təhlükəsiz multi-instance
  event claim modeli hazırlanmalıdır.
- Permissions/Modules xəta mesajlarının hamısı `az`, `en`, `ru` kataloqundan
  qaytarılmalıdır; bəzi biznes xətaları hazırda ingiliscə hardcode-dur.
- Mövcud locale fayllarında encoding ayrıca audit edilməlidir.

## 2026-07-17 — Backend sistem API auditi və CORS/cache düzəlişləri

Sahə: `scripts/system-api-audit.mjs`, `src/main.ts`,
`src/modules/permissions/services/authz-cache.service.ts`, `package.json`

- Lokal PostgreSQL və Redis konteynerləri üzərində production-a toxunmadan real
  HTTP sistem auditi aparıldı.
- Təkrar işlədilə bilən `npm run audit:system` audit harness-i əlavə edildi. Harness
  test user/module/permission/role məlumatlarını yaradır, API və database
  semantikasını yoxlayır, sonda yaratdığı məlumatları təmizləyir.
- 96/96 HTTP yoxlaması uğurla keçdi. Əhatə olunan əsas axınlar: register/login/me,
  çoxdilli response, refresh rotation və reuse detection, session revoke,
  logout-all, QR approve/exchange və birdəfəlik exchange, profil/settings,
  notification preferences, Modules/Permissions/Roles/Users CRUD və lifecycle,
  permission assignment, stale version konflikti, Root rolunun dəyişdirilmə və
  silinmə qoruması, authz cache invalidation, user lock/deactivate/delete/restore,
  password change, TOTP 2FA və recovery-code regeneration.
- Yalnız HTTP statusu deyil, permission-ların aktiv modul/permission/role statusuna
  görə dəyişməsi, token və session invalidasiyası, response payload-ları, DB-də 52
  audit qeydi və 31 transactional outbox eventi də təsdiqləndi.
- Browser preflight yoxlamasında `PUT` metodunun CORS siyahısında olmadığı aşkarlandı;
  `PUT` əlavə edildi və preflight auditin daimi hissəsinə çevrildi.
- `AuthzCacheService` ConfigService olmadan yaradıldıqda TTL-in `NaN` olması və Redis
  write əməliyyatının sıradan çıxması aşkarlandı; təhlükəsiz 60 saniyəlik fallback
  düzəldildi.
- Restore təhlükəsizlik kontraktı təsdiqləndi: soft-deleted user restore edildikdən
  sonra inactive qalır və ayrıca activate edilmədən login ola bilmir.
- TOTP replay qoruması təsdiqləndi: eyni zaman pəncərəsinin kodu ikinci dəfə qəbul
  edilmir.

Yoxlama:

- `npm run build` — uğurlu.
- ESLint (`src/main.ts`, `authz-cache.service.ts`) — uğurlu.
- Unit testlər — 25/25 uğurlu.
- E2E testlər — 5/5 uğurlu; `--detectOpenHandles` ilə də açıq handle aşkarlanmadı.
- Prisma — 11 migration, database schema up to date.
- Sistem HTTP/DB auditi — 96/96, audit=52, outbox=31.
- Google OAuth callback və real SMTP email delivery xarici provider credentials və
  inbox təsdiqi tələb etdiyi üçün bu lokal sistem auditinə daxil edilmədi.
- Production serverə giriş və dəyişiklik edilmədi.

## 2026-07-17 — Platform foundation və Workspace CRUD/lifecycle

Sahə: `prisma/schema.prisma`, `src/modules/workspaces`, request context,
localization, `scripts/system-api-audit.mjs`

- IAM nüvəsindən əsas platform işinə keçildi; roadmap üzrə P0 tenant foundation və
  P1 Workspace mərhələsinin ilk tam işlək hissəsi quruldu.
- `Workspace`, `WorkspaceMembership`, `WorkspaceType` və `WorkspaceMemberRole`
  database strukturları əlavə edildi. Eyni user/workspace membership unikaldır.
- Workspace creator və Owner membership eyni transaction daxilində yaradılır.
- Workspace CRUD/lifecycle endpointləri əlavə edildi: list, create, detail, versioned
  update, soft-delete və restore.
- Repository query-ləri normal user üçün həmişə aktiv membership ilə scope edilir;
  başqa user workspace UUID-ni bilsə belə endpoint `404` qaytarır.
- Owner/Admin update, yalnız Owner delete siyasəti və optimistic version conflict
  qoruması tətbiq edildi.
- Workspace silinməsi Root daxil bütün actor-lar üçün son 10 dəqiqə daxilində recent
  authentication tələb edir.
- Request context `workspaceId` və gələcək `applicationId` tenant scope sahələri ilə
  genişləndirildi. Workspace policy uğurlu access yoxlamasından sonra scope-u context-ə
  yazır.
- Workspace create/update/delete/restore əməliyyatları eyni transaction daxilində
  workspace-scoped audit və transactional outbox event yaradır.
- Workspace response və business error-ları `az`, `en`, `ru` dillərində əlavə edildi.
- `20260717195753_workspace_foundation` migration-u yaradılıb lokal database-ə tətbiq
  edildi.
- Sistem audit harness-i Workspace axınları ilə genişləndirildi: create/list/detail,
  update, stale version `409`, delete/includeDeleted/restore və cross-tenant `404`.

Yoxlama:

- Sistem HTTP/DB auditi — 105/105 uğurlu; audit=56, outbox=35.
- Unit testlər — 25/25 uğurlu.
- E2E testlər — 5/5 uğurlu, açıq handle aşkarlanmadı.
- Workspace ESLint — uğurlu.
- TypeScript/Nest build — uğurlu.
- Prisma — 12 migration, database schema up to date.
- Production serverə giriş və dəyişiklik edilmədi.

Növbəti mərhələ:

- Workspace member list, invitation/accept, role change/remove.
- Ownership transfer və paralel last-owner invariant-i.
- Personal workspace bootstrap siyasəti.

## 2026-07-18 — Smart Front işlək nüvəyə keçirildi

- `smart-front` statik panel maketindən Redux + Router əsaslı işlək frontend nüvəsinə
  keçirildi.
- Auth sessiyası və Workspace CRUD/lifecycle mövcud Smart Back API-lərinə qoşuldu.
- Dashboard yalnız real user/workspace məlumatını göstərir; saxta statistika çıxarıldı.
- Dəyişikliklərin detalları `smart-front/WORKLOG.md` faylında qeyd edildi.
- Smart Back koduna, lokal database-ə və production serverə dəyişiklik edilmədi.

## 2026-07-18 — Lokal Root istifadəçi bootstrap-u

- Frontend login yoxlaması üçün lokal `root@smartweb.local` hesabı yaradıldı və dəyişməz
  sistem `ROOT` roluna bağlandı.
- `npm run dev:create-root` komandası əlavə edildi. Komanda idempotentdir: hesab varsa
  şifrəni və təhlükəsizlik vəziyyətini lokal development üçün yeniləyir, yoxdursa profil,
  settings və notification preference ilə birlikdə yaradır.
- Komanda `NODE_ENV=production` olduqda dərhal dayanır və production database-də istifadə
  edilə bilmir.
- Root credential yenilənəndə köhnə session və refresh token-lər revoke edilir,
  `securityStamp` və `tokenVersion` dəyişir, əməliyyat audit log-a yazılır.
- Real `POST /api/az/auth/login` yoxlaması uğurlu oldu: hesab access token aldı və 2FA
  challenge tələb olunmadı.
- Production serverə giriş və dəyişiklik edilmədi.

## 2026-07-18 — QR login TTL 20 saniyə

- QR challenge-in əvvəlki 120 saniyəlik sabit TTL-i çıxarıldı.
- Müddət `AUTH_QR_TTL_SECONDS` konfiqurasiyasına keçirildi və default dəyər 20 saniyə
  təyin edildi.
- Lokal və production `.env` nümunələrinə `AUTH_QR_TTL_SECONDS=20` əlavə edildi.
- Real `POST /api/az/auth/qr/sessions` sorğusunda `expiresAt` müddəti 19.9 saniyə
  ölçülərək təsdiqləndi.
- QR service ayrıca ESLint yoxlamasından və backend production build-dən uğurla keçdi.
- Ümumi backend lint QR dəyişikliklərindən asılı olmayan mövcud `roles/users`
  fayllarında 11 xəta göstərir.

## 2026-07-18 — Tam auth frontend contract və OAuth handoff

- Backend-dəki bütün auth controller/DTO contract-ları frontend implementasiyası üçün
  inventarlaşdırıldı; 23 mövcud auth əməliyyatının UI/API qarşılığı yaradıldı.
- Google callback-in token JSON-u ilə backend səhifəsində qalması aradan qaldırıldı.
- OAuth nəticəsi Redis-də 60 saniyəlik birdəfəlik handoff ticket altında saxlanılır,
  frontend-ə yalnız opaque ticket yönləndirilir və `POST /auth/google/exchange` ilə bir
  dəfə istifadə edilir; access/refresh token URL-ə yazılmır.
- `OAuthExchangeDto`, `GOOGLE_OAUTH_HANDOFF_TTL_SECONDS` və lokal/production env nümunələri
  əlavə edildi.
- Verification və password-reset mail URL-lərindəki səhv `/{lang}/...` frontend yolları
  `/auth/verify-email` və `/auth/reset-password` route-ları ilə uyğunlaşdırıldı, dil query
  parametrində qorundu.
- `scripts/auth-api-audit.mjs` və `npm run test:auth:api` əlavə edildi. Skript register,
  email request/confirm, forgot/reset, login, me, sessions, refresh rotation, QR tam axını,
  logout, 2FA setup/login/recovery/disable, audit, OAuth single-use exchange və logout-all
  ssenarilərini real PostgreSQL/Redis üzərində yoxlayıb test məlumatını təmizləyir.

Yoxlama:

- Mövcud geniş sistem audit skripti — 105/105 HTTP check uğurlu; audit=56, outbox=35.
- Yeni auth audit skripti — 28/28 auth check uğurlu.
- OAuth handoff ilk exchange-də 200, replay zamanı 401 qaytardı.
- Dəyişən backend auth TypeScript faylları ESLint-dən və Nest production build-dən keçdi.
- Audit skripti `node --check` yoxlamasından keçdi.
- Auth daxilində boş qovluq — 0.
- Test istifadəçiləri və aggregate məlumatları cleanup edildi; production serverə
  dəyişiklik edilmədi.

## 2026-07-19 — Google OAuth və SMTP integration readiness

- Google OAuth axını audit edildi: Redis-backed single-use state, nonce, PKCE S256, exact
  backend callback, verified Google ID token, safe provider linking, session creation və
  opaque single-use frontend handoff mövcuddur.
- Local `.env` statusu secret göstərilmədən yoxlanıldı: Google OAuth deaktivdir və
  `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` hələ daxil edilməyib.
- Frontend Google düyməsinin backend hazır olmadan aktivləşməməsi üçün mövcud
  `VITE_GOOGLE_OAUTH_ENABLED` flag contract-ı saxlanıldı və `.env.example`-də izah edildi.
- SMTP üçün `SMTP_ENABLED`, `SMTP_REQUIRE_TLS` və `SMTP_VERIFY_ON_START` contract-ları əlavə
  edildi.
- Environment validation SMTP portunu, boolean flag-ləri, host/user/password/from tamlığını
  və port 587 üçün səhv implicit TLS kombinasiyasını erkən rədd edir.
- Google callback path validation-u və production OAuth üçün HTTPS frontend tələbi əlavə
  edildi.
- `MailDeliveryService` STARTTLS, connection/greeting/socket timeout-ları və istəyə bağlı
  startup `transporter.verify()` dəstəyi ilə sərtləşdirildi.
- `npm run check:integrations` diaqnostika komandası əlavə edildi. `--google`, `--smtp` və
  `--send-to=email` seçimləri secret-ləri göstərmədən config/reachability/authentication və
  real test delivery yoxlaması aparır.
- `docs/technical/GOOGLE-SMTP-SETUP.md` yaradıldı; Google Cloud local/production callback,
  frontend/backend env, Gmail 2FA/App Password və real inbox test addımları sənədləşdirildi.
- Mövcud Mailtrap Sandbox credential-i ilə real SMTP connection və authentication verify
  uğurla keçdi: `sandbox.smtp.mailtrap.io:2525`.
- Mailtrap Sandbox-un Gmail inbox-a delivery etmədiyi qeyd edildi; Gmail üçün istifadəçinin
  real App Password təqdim etməsi tələb olunur.

Yoxlama:

- `npm run check:integrations -- --smtp` — uğurlu connection/authentication.
- Google diaqnostikası gözlənildiyi kimi `GOOGLE_OAUTH_ENABLED must be true` göstərir; external
  credential hələ verilməyib.
- Environment validation — 6/6 test uğurlu.
- Dəyişdirilən backend fayllarında ESLint — uğurlu.
- `npm run build` — uğurlu.
- Ümumi lint-də bu dəyişikliklərdən əvvəl mövcud Roles/Users tip xətaları qalır; integration
  faylları ayrıca təmiz keçdi.
- Production serverə və saxlanılan secret-lərə dəyişiklik edilmədi.

## 2026-07-19 — Google redirect URI mismatch diaqnostikası

- Frontend Google flag-inin aktiv olduğu təsdiqləndi: `VITE_GOOGLE_OAUTH_ENABLED=true`.
- Canlı local backend OAuth başlanğıc endpoint-i 302 cavabı ilə yoxlanıldı.
- Backend-in Google-a real göndərdiyi callback URI təsdiqləndi:
  `http://localhost:3000/api/az/auth/google/callback`.
- `npm run check:integrations -- --google` uğurlu keçdi; backend credential contract-ı və
  Google OpenID endpoint reachability sağlamdır.
- Ekrandakı `redirect_uri_mismatch` xətasının koddan deyil, Google Cloud Client daxilində
  Authorized redirect URI dəyərinin fərqli və ya əskik olmasından yarandığı müəyyən edildi.

## 2026-07-19 — Google callback query contract fix

- Real Google login callback-ında global `forbidNonWhitelisted` validation-un Google-un
  standart `iss`, `scope`, `authuser` və `prompt` query parametrlərini 400 ilə rədd etdiyi
  müəyyən edildi.
- `OAuthCallbackDto` Google-un uğurlu və error callback contract-ına uyğun genişləndirildi:
  `iss`, `scope`, `authuser`, `prompt`, `hd`, `error_description`, `error_uri` optional string
  kimi qəbul edilir.
- Təhlükəsiz whitelist davranışı saxlanıldı; yalnız tanınan Google callback sahələri əlavə
  edildi, global validation yumşaldılmadı.
- Real Google success parametr dəsti və cancellation/error parametr dəsti üçün 2 regression
  test əlavə edildi.
- Canlı local serverə Google parametr forması ilə saxta state sorğusu göndərildi: artıq 400
  validation əvəzinə gözlənilən 401 invalid-state cavabı gəldi və DTO mərhələsinin keçdiyi
  təsdiqləndi.

Yoxlama:

- OAuth callback DTO testləri — 2/2 uğurlu.
- Dəyişdirilən DTO/test fayllarında ESLint — uğurlu.
- `npm run build` — uğurlu.

## 2026-07-19 — Google username və profil keyfiyyəti

- Google-created user üçün əvvəlki `google_<20-char-hash>` texniki username generatoru
  istifadəçi yönümlü oxunaqlı generatorla əvəz edildi.
- Username əvvəlcə Google `given_name + family_name` məlumatından yaradılır; ad məlumatı
  yoxdursa email-in local hissəsi istifadə olunur.
- Azərbaycan hərfləri təhlükəsiz ASCII qarşılığına çevrilir (`ə→e`, `ı→i`, `ş→s`, və s.),
  boşluq/nöqtə/simvollar təmizlənir və nəticə maksimum uzunluğa salınır.
- Username doludursa ardıcıl oxunaqlı suffix tətbiq edilir (`emilhesenov2`,
  `emilhesenov3`); yalnız 100 collision-dan sonra qısa hash fallback işləyir.
- Mövcud legacy `google_<hash>` hesabları növbəti Google login-də avtomatik upgrade edilir.
  Normal və istifadəçi tərəfindən seçilmiş username-lərə toxunulmur.
- Legacy upgrade zamanı boş profil adı, soyadı və avatarı Google profilindən tamamlanır;
  mövcud istifadəçi profil dəyərləri overwrite edilmir.
- Yeni Google istifadəçilərinin profile firstName/lastName/avatar məlumatları ilk yaradılışda
  saxlanılır.
- Legacy username upgrade ayrıca audit hadisəsi kimi yazılır.

Yoxlama:

- Google username utility testləri — 3/3 uğurlu.
- Dəyişdirilən OAuth/utility fayllarında ESLint — uğurlu.
- `npm run build` — uğurlu.

## 2026-07-19 — Gmail delivery diaqnostikası

- Local SMTP env secret göstərilmədən yoxlanıldı.
- `SMTP_ENABLED=true` və SMTP authentication işləkdir.
- Aktiv transport-un hələ `sandbox.smtp.mailtrap.io:587` olduğu müəyyən edildi.
- `npm run check:integrations -- --smtp` connection və authentication yoxlamasından uğurla
  keçdi.
- Gmail inbox-a məktub çatmamasının kod/queue xətası deyil, Mailtrap Sandbox transport-unun
  real recipient-ə delivery etməməsi olduğu təsdiqləndi.
- Gmail delivery üçün `smtp.gmail.com` və Google App Password tələb olunur; secret olmadığı
  üçün local `.env` avtomatik dəyişdirilmədi.

## 2026-07-20 — Platform Admin və Owner Studio ayrımı

- Frontend iki müstəqil tətbiq sahəsinə bölündü:
  - `/admin/*` — `ROOT` və qlobal `ADMIN` rolları üçün Platform Admin Panel;
  - `/studio/*` — `CUSTOMER` istifadəçiləri və workspace owner-ləri üçün Owner Studio.
- Login, register, Google OAuth, 2FA və QR login nəticələrinin hamısı istifadəçinin qlobal
  roluna görə uyğun panelə yönləndirilir.
- Admin və Studio üçün ayrı route guard, menyu, navbar məzmunu, rəng sistemi və layout quruldu.
- Köhnə `/dashboard/*` girişləri təhlükəsiz şəkildə yeni rol əsaslı giriş nöqtəsinə yönləndirilir.
- Admin panelə işlək `Home`, `Audit`, `Rol və icazələr`, `İstifadəçilər` və `Bütün iş
sahələri` səhifələri əlavə edildi.
- Rol və icazələr səhifəsi mövcud Roles/Permissions/Modules API-ləri ilə işləyir; Root rolu
  UI və backend qaydalarına uyğun dəyişdirilməz saxlanılır.
- Yeni `GET /api/{lang}/audit` platform audit endpoint-i və `Audit.View` icazəsi yaradıldı.
  Audit cavabında `oldValue/newValue` qaytarılmır ki, həssas dəyişiklik payload-ları panelə
  sızmasın.
- Qlobal `ADMIN` rolu sistemdəki bütün workspace-ləri read-only reyestr kimi görə bilir;
  workspace owner əməliyyat səlahiyyətləri dəyişdirilmədi.
- Permission seed idempotent şəkildə yenidən işlədildi və `Audit.View` Admin roluna əlavə olundu.

Yoxlama:

- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.

## 2026-07-20 — Profil və canlı bildiriş sistemi

- Panel keçidi sidebar scope kartından çıxarılıb dashboard header-in action zonasına köçürüldü; mobil ölçüdə ikon,
  böyük ekranlarda panel adı ilə göstərilir və mövcud animasiyalı keçid qorunur.
- Sidebar footer-də istifadəçinin avatar/ad/e-poçt bloku kliklənən profil keçidinə çevrildi; admin və studio
  panelləri öz `/profile` route-larını açır, həmin route-lar menyuda ayrıca bənd yaratmır.
- Profil səhifəsi avatar, rol nişanları, hesab statusu, təsdiq statusu, şəxsi məlumat formu və hesab xülasəsi
  ilə yaradıldı; məlumatlar real `users/me/profile` API-si ilə oxunur və yenilənir.
- Prisma sxeminə `Notification`, `UserNotification`, `NotificationType` və `NotificationAudience` əlavə edildi.
  Hər istifadəçinin read/delivered statusu ayrıca saxlanılır, bildirişlərə bitmə vaxtı və daxili action URL verilə bilir.
- `Notifications.Send` və `Notifications.ViewSent` permission-ları seed registry-yə əlavə edildi; admin bildiriş
  səhifəsi hər iki icazə ilə qorunur.
- İstifadəçi üçün notification list, unread count, mark-read və mark-all-read endpoint-ləri yaradıldı.
- Admin üçün bütün aktiv və ya seçilmiş istifadəçilərə bildiriş göndərmə və göndəriş tarixçəsi endpoint-ləri yaradıldı.
- Hər recipient üçün transaction daxilində ayrıca `platform.notification.created.v1` outbox hadisəsi yaradılır;
  mövcud live publisher bunu istifadəçinin `user:<id>` Socket.IO otağına çatdırır.
- Frontendə notification Redux slice əlavə edildi; ilkin siyahı header açılmadan yüklənir, oxunma statusları state-də
  dərhal yenilənir, WebSocket hadisəsi gələndə siyahı və badge avtomatik təzələnir.
- Header-ə unread badge, notification dropdown, son bildirişlər, “hamısını oxu” və təhlükəsiz daxili route keçidi
  olan canlı bildiriş mərkəzi əlavə edildi.
- Admin bildiriş səhifəsində auditoriya seçimi, istifadəçi axtarışı və multi-select, bildiriş tipi, daxili keçid,
  bitmə vaxtı, göndəriş nəticəsi və recipient saylı tarixçə quruldu.
- `notification-api-audit.mjs` əlavə edildi; sistem yalnız response-u deyil, persistence → outbox → WebSocket →
  unread list → mark-read zəncirini yoxlayır.

Yoxlama:

- Prisma migration `20260720074842_add_notifications` — tətbiq edildi.
- Backend scoped ESLint və production build — uğurlu.
- Frontend ESLint və production build — uğurlu.
- Notification API, bazaya yazılma, canlı WebSocket çatdırılması və oxunma axını — uğurlu.

## 2026-07-20 — Dashboard səhifələrinin vahid vizual yenilənməsi

- Admin və Owner Studio üçün ayrı accent token-ləri olan ortaq dashboard canvas sistemi quruldu:
  Admin indigo control-center, Studio isə cyan builder-workspace vizual dilindən istifadə edir.
- Bütün əsas səhifələr `dashboard-page` contract-ına keçirildi: Admin Home, Audit, IAM,
  Users, Workspaces, Studio Home, Security və QR Approval.
- Səhifə başlıqları sadə mətn blokundan responsive hero səthinə çevrildi; gradient fon,
  dekorativ accent elementləri, daha düzgün spacing və mobil uyğunlaşma əlavə edildi.
- Statistik kartlar dərinlik, accent xətti, hover lift və hər panelə uyğun rəng reaksiyası ilə
  yenidən quruldu.
- Cədvəllər üçün vahid başlıq, row hover, spacing və glass surface sistemi tətbiq edildi.
- Axtarış/filter panelləri, workspace kartları, IAM panelləri və security kartları eyni surface
  token-lərinə keçirildi.
- Loading, error və empty state görünüşləri yeni ikon konteyneri və dashboard səthi ilə dəyişdirildi.
- Düymələrə vahid 12px radius, gradient primary action və kontrollu elevation əlavə edildi.
- Modal overlay, blur, border, header gradient və shadow sistemi yeniləndi.
- Navbar daha şəffaf glass görünüş, panel accent indikatoru və təkmilləşdirilmiş live status pill aldı.
- Səhifə giriş animasiyası və `prefers-reduced-motion` alternativi əlavə edildi.
- Dəyişikliklər yalnız vizual qatdadır; mövcud API, Redux, role/permission və canlı yenilənmə
  davranışları qorunub saxlanıldı.

Yoxlama:

- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.
- In-app browser bu sessiyada mövcud olmadığı üçün vizual screenshot/klik testi icra edilmədi.

## 2026-07-20 — Panel keçidi hərəkət fizikasının düzəlişi

- Mövcud bina, şəhər və avtomobil dizaynı saxlanıldı; keçidin hərəkət müddəti 2.85 saniyədən
  5.4 saniyəyə qaldırıldı ki, səhnə tələsik görünməsin.
- Avtomobilin üç süni mövqeli trayektoriyası çıxarıldı və vahid cubic-bezier ease-in/ease-out
  trayektoriyası tətbiq edildi: avtomobil yavaş başlayır, ortada sürətlənir və hədəfə yaxınlaşanda
  yenidən yavaşlayır.
- Təkərlərin SVG transform origin-i hər təkərin öz bounding-box mərkəzinə bağlandı; təkərlər artıq
  kənar nöqtə və ya avtomobil mərkəzi ətrafında deyil, öz oxlarında fırlanır.
- Təkər rotasiyası avtomobilin sürət profilinə uyğun çoxmərhələli edildi: başlanğıc və sondakı
  fırlanma yavaşdır, yolun orta hissəsində sürətlidir.
- Avtomobil kölgəsinin opacity və uzunluğu da sürət profilinə uyğunlaşdırıldı.

## 2026-07-20 — Canlı sistem və panellərarası səfər animasiyası

- Backend-ə Socket.IO əsaslı, JWT ilə qorunan `/live` namespace-i və `/api/socket.io` transport
  yolu əlavə edildi.
- Socket bağlantısı açılarkən access token-in imzası, issuer/audience-i, token tipi və müddəti;
  istifadəçinin aktivliyi, lock vəziyyəti, tokenVersion/securityStamp-i və sessiyanın aktivliyi
  database-dən yoxlanılır.
- Doğrulanmış socket-lər `user`, `session`, `workspace` və yalnız ROOT/ADMIN üçün `platform`
  otaqlarına qoşulur. Access token müddəti bitəndə bağlantı server tərəfindən avtomatik bağlanır.
- Mövcud `OutboxEvent` cədvəli üçün canlı publisher quruldu. IAM, istifadəçi və workspace
  əməliyyatları controller/service qatından birbaşa socket çağırmadan, commit olunmuş outbox
  hadisələri vasitəsilə canlı yayımlanır.
- Poller-in ilk sorğuda boş dəyəri UUID ilə müqayisə etməsi nəticəsində yaranan real yayım xətası
  audit zamanı tapıldı və UUID-safe cursor sorğusu ilə düzəldildi.
- Sessiya revoke və logout-all əməliyyatları da outbox hadisəsi yaradır. Logout, session revoke,
  refresh-token reuse, logout-all və credential təhlükəsizlik dəyişiklikləri uyğun canlı socket-ləri
  server tərəfdən dərhal kəsir.
- Frontend-ə `socket.io-client`, Redux `live` state-i və dashboard səviyyəsində `LiveUpdates`
  orkestratoru əlavə edildi. Navbar-da `Live / Qoşulur / Offline` vəziyyəti görünür.
- Canlı domain hadisələri users, roles, permissions, modules, workspaces, cari istifadəçi və audit
  məlumatlarını debounce və event-id deduplication ilə yeniləyir.
- Socket server tərəfindən təhlükəsizlik səbəbi ilə kəsiləndə frontend saxlanmış refresh token ilə
  auth vəziyyətini yenidən yoxlayır; etibarsız sessiya avtomatik təmizlənir.
- Çoxrollu istifadəçinin Admin Panel və Owner Studio arasında keçidi üçün tam ekranlı,
  `prefers-reduced-motion` qaydasını nəzərə alan smooth səfər səhnəsi quruldu.
- Admin → Studio keçidində avtomobil soldan sağa, Studio → Admin keçidində sağdan sola hərəkət edir.
  Səhnədə iki fərqli bina, işıqlanan hədəf bina, şəhər silueti, küçə lampaları, perspektivli yol,
  hərəkətli yol xətləri, fırlanan təkərlər, faralar, kölgə və marşrut progress-i var.
- Lokal development üçün Vite WebSocket proxy-si aktivləşdirildi və frontend `.env.example`-da
  `VITE_LIVE_URL`/`VITE_SOCKET_PATH` contract-ı sənədləşdirildi.
- Təkrar istifadə edilə bilən `npm run audit:live` avtomatik audit skripti əlavə edildi.

Yoxlama:

- İcazəsiz socket connection rejection — uğurlu.
- JWT-li real socket connection və `live:ready` — uğurlu.
- Login əməliyyatının outbox-dan `domain:event` kimi canlı çatdırılması — uğurlu.
- Revoke edilmiş sessiyanın açıq socket-inin server tərəfindən dərhal bağlanması — uğurlu.
- Backend dəyişən fayllarda ESLint — uğurlu.
- Backend production build — uğurlu.
- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.
- In-app browser bu sessiyada mövcud olmadığı üçün animasiyanın vizual klik/screenshot testi icra
  edilmədi; komponent reduced-motion daxil olmaqla build və lint yoxlamalarından keçdi.

Platform Admin mərhələsinin əvvəlki yoxlamaları:

- Backend dəyişən fayllarda ESLint — uğurlu.
- Backend build — uğurlu.
- Root login, `/api/az/audit` və `/api/az/workspaces` canlı lokal API yoxlaması — uğurlu.
- Redirect helper nəticəsi: `ROOT/ADMIN -> /admin/home`, `CUSTOMER -> /studio/home`.
- In-app browser bu sessiyada mövcud olmadığından vizual klik testi icra edilmədi.

## 2026-07-20 — Çoxrollu panel keçidi

- Panel access qaydası çoxrollu istifadəçilər üçün genişləndirildi.
- `ADMIN + CUSTOMER` rolları birlikdə veriləndə həm `/admin/*`, həm də `/studio/*` route-ları
  açıq qalır; sidebar scope kartında iki panel arasında keçid düyməsi göstərilir.
- Yalnız `ROOT` və ya `ADMIN` rolu olan hesab Owner Studio-ya buraxılmır.
- Yalnız `CUSTOMER` rolu olan hesab Platform Admin Panelə buraxılmır.
- Çoxrollu hesab login zamanı əvvəlcə Admin Panelə düşür, istədikdə Owner Studio-ya keçir.
- `CUSTOMER` rolu IAM rol siyahısında, istifadəçi cədvəlində, rol təyinat modalında və yeni
  istifadəçi formasında cyan rəng və `Owner Studio paneli` nişanı ilə fərqləndirildi.

Yoxlama:

- Access matrix: `ROOT`, `ADMIN`, `CUSTOMER`, `ADMIN+CUSTOMER` — gözlənilən nəticələr uğurlu.
- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.

## 2026-07-20 — Sidebar tam yenidənqurması

- Əvvəlki sidebar komponenti tam çıxarılıb sıfırdan floating navigation shell kimi yenidən yazıldı.
- Admin paneli üçün dərin indigo, Owner Studio üçün cyan/teal dark tema quruldu; iki panel eyni
  UX skeletini istifadə etsə də vizual olaraq bir-birindən aydın fərqlənir.
- Brand zonası gradient loqo bloku, panelə uyğun alt başlıq və hover micro-interaction aldı.
- Aktiv panel scope-u ayrıca kart kimi göstərilir; canlı status nöqtəsi, panel ikonu və scope adı var.
- Çoxrollu istifadəçilər üçün panel-switch düyməsi scope kartına inteqrasiya edildi və mövcud
  animasiyalı keçid davranışı qorundu.
- Naviqasiya elementləri yeni icon tile, gradient active state, route indicator nöqtəsi, hover və
  elevation davranışı ilə yeniləndi.
- Profil/footer sahəsi iki hərfli avatar, ad, email və ayrıca təhlükəsiz logout düyməsinə bölündü.
- Mobil sidebar keçidi 300ms easing, blur overlay və ayrıca close control ilə yeniləndi.
- Sidebar fonuna zəif radial aura və dot texture əlavə edildi; kontent oxunaqlığı qorundu.
- Mövcud role/permission route filtering, logout və panel switch funksionallığı dəyişdirilmədi.

Yoxlama:

- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.

## 2026-07-20 — Dashboard header tam yenidənqurması

- Əvvəlki düz ağ navbar tam çıxarılıb floating glass command bar kimi sıfırdan yazıldı.
- Header `useLocation` və route kataloqu vasitəsilə cari səhifəni avtomatik müəyyən edir; route-un
  adı və ikonu header-də göstərilir.
- Admin və Studio scope-u ayrıca rəngli badge və gradient icon tile ilə fərqləndirilir.
- Sol hissədə mobil menu control, cari səhifə adı və panel konteksti vahid iyerarxiyada quruldu.
- Sağ action zonasında lokal tarix, canlı bağlantı statusu, dil seçimi və tema control-u yerləşdirildi.
- Live status `connected`, `connecting` və `failed` vəziyyətləri üçün ayrıca rəng, ikon və animasiya
  davranışına malikdir.
- Dil select-i custom chevron, focus ring və dark-mode variantı ilə yeniləndi.
- Header mobil ölçüdə köməkçi mətnləri gizlədir, əsas route və action-ları əlçatan saxlayır.
- Mövcud language, theme, websocket status və mobile sidebar funksionallığı qorundu.

Yoxlama:

- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.

## 2026-07-20 — Vite WebSocket ECONNABORTED düzəlişi

- Vite development logunda təkrarlanan `ws proxy error: write ECONNABORTED` xətası araşdırıldı.
- Backend Socket.IO handshake-i birbaşa port 3000 üzərindən `200` qaytardı və canlı backend audit
  4/4 uğurlu keçdi; problem gateway və ya JWT autentifikasiyasında deyildi.
- Vite polling handshake-i də `200` qaytardı. Xətanın React development `StrictMode` effect cleanup
  mərhələsində ilk socket connection handshake tamamlanmadan bağlandığı üçün yarandığı müəyyən edildi.
- Socket client `autoConnect: false` rejiminə keçirildi; `LiveUpdates` bağlantını 80ms gecikmiş explicit
  connect ilə açır. StrictMode-un sınaq mount-u cleanup olunanda şəbəkə bağlantısı başlamır.
- Cleanup zamanı pending connect timer ləğv edilir; unmount olmuş komponent socket aça bilmir.
- Vite proxy iki hissəyə ayrıldı: yalnız `/api/socket.io` WebSocket upgrade qəbul edir, adi `/api`
  sorğuları HTTP proxy kimi işləyir.
- Proxy target `localhost` əvəzinə sabit `127.0.0.1:3000` edildi ki, IPv4/IPv6 resolver fərqi
  development tunelinə təsir etməsin.

Yoxlama:

- Birbaşa backend Socket.IO polling handshake — HTTP 200.
- Vite proxy üzərindən Socket.IO polling handshake — HTTP 200.
- Vite `localhost:3001` WebSocket proxy üzərindən unauthorized rejection — uğurlu.
- Vite proxy üzərindən JWT connection və `live:ready` — uğurlu.
- Vite proxy üzərindən outbox `domain:event` çatdırılması — uğurlu.
- Vite proxy üzərindən revoked session disconnect — uğurlu.
- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.

# 2026-07-21 — Published UI runtime access

- `feature/application-ui-runtime-access` branch-i açıldı; iş yalnız lokal backend-də aparıldı.
- Son `PublishedVersion` snapshot-ını təqdim edən authenticated runtime endpoint-ləri əlavə edildi:
  `GET /applications/{id}/runtime/bootstrap` və
  `GET /applications/{id}/runtime/panels/{panelSlug}/pages/{pageSlug}`.
- Runtime giriş zənciri application membership-dən sonra panel, page, component və typed action
  access policy-lərini ardıcıl yoxlayır. İcazəsiz panel/page `404` qaytarır, component/action isə server
  response-undan çıxarılır; frontend visibility təhlükəsizlik qərarı kimi istifadə edilmir.
- `accessPolicy` kontraktı `{ permissionCodes: string[], match: "ALL" | "ANY" }` kimi
  sərtləşdirildi. Owner/root bypass edir; RBAC member effektiv permission-ları ilə yoxlanır; SIMPLE
  application permission əsaslı UI policy ilə publish edilmir.
- Publish compiler panel/page/component/action policy strukturunu və bütün permission reference-lərini
  aktiv application permission catalog-u ilə yoxlayır. Yanlış və ya itmiş permission publish-i bloklayır.
- Runtime yalnız yayımlanmış immutable snapshot-ı oxuyur; sonrakı draft dəyişiklikləri növbəti publish-ə
  qədər canlı tətbiqə sızmır. Runtime page yalnız görünən komponentlərin model schema-sını qaytarır və
  record məlumatını ayrıca record endpoint-lərinə saxlayır.
- Typed component action contract-ına `accessPolicy` əlavə edildi; faktiki mutation yenə record runtime
  permission və record scope yoxlamasından keçir.
- Yeni `npm run audit:ui-runtime` audit ssenarisi owner/member/outsider, permission assignment,
  panel/page deny, component/action filtering, owner bypass, snapshot isolation və invalid publish
  ssenarilərini real HTTP sorğuları ilə yoxlayır.

Yoxlama:

- Application UI runtime API audit — `30/30` uğurlu.
- Page template + preview regression audit — `29/29` uğurlu.
- Record engine regression audit — `54/54` uğurlu.
- Application access regression audit — `51/51` uğurlu.
- Backend build — uğurlu.
- Dəyişən application-access/publishing scope-u üzrə ESLint — uğurlu.

## 2026-07-22 — Production foundation

- `GET /api/health/live` və `GET /api/health/ready` endpoint-ləri əlavə edildi; readiness PostgreSQL və Redis-i timeout ilə yoxlayır və dependency problemi zamanı `503` qaytarır.
- Production compose app container-i readiness probe ilə izləyir, Nginx yalnız healthy backend-dən sonra başlayır.
- Live outbox publisher RAM cursor-dan durable database claim modelinə keçirildi: `FOR UPDATE SKIP LOCKED`, instance lock, stale lock recovery, `availableAt`, exponential retry və dead-letter state əlavə edildi.
- Gateway hazır olmayanda event artıq ack edilmir. Çatdırılma `at-least-once`, consumer deduplication açarı isə stabil outbox `id`-dir.
- Ayrı auth cleanup mərkəzləşdirilmiş `DataRetentionService` ilə əvəz edildi. Auth token/session, blacklist, preview, invitation, outbox, login history, audit log və deleted file metadata retention qaydaları əlavə edildi.
- Cleanup multi-instance yarışına PostgreSQL advisory transaction lock ilə bağlandı; aktiv məlumatı silməyən retention predicate-ləri environment ilə idarə olunur.
- `20260722013000_production_foundation` migration-u və production foundation texniki sənədi əlavə edildi.
- Audit retention hissəsi əsas database-də işləyə bilməz; ayrıca, adında `audit` olan database məcburidir.

Yoxlama:

- Prisma migration deploy və schema validation — uğurlu.
- Backend build və bütün `src/test` scope-u üzrə ESLint (0 xəta) — uğurlu.
- Unit test suite — `16/16`, `41/41` uğurlu.
- Real PostgreSQL + Redis production foundation audit — `36/36` uğurlu.

## 2026-07-22 — Backend MVP clean-database verification

- Bütün backend sistem auditlərini vahid ardıcıllıqla işlədən `npm run audit:mvp` runner-i əlavə edildi.
- Runner əsas və retention database-lərinin ayrı və audit üçün ayrılmış olmasını, deterministik file quota-nı və hosted-runtime base domain-ini başlamazdan əvvəl yoxlayır.
- SMTP config davranışı düzəldildi: explicit `SMTP_ENABLED=false` artıq mövcud `SMTP_HOST` tərəfindən yenidən aktiv edilmir; yanlış boolean dəyər rədd olunur.
- File record reference validator-u yalnız yoxlanmış string UUID-ləri typed nəticə kimi qaytarır; Prisma `JsonValue` artıq repository qatına sübutsuz ötürülmür.
- Üçüncü, tam yeni əsas və retention database-lərinə 25 migration sıfırdan tətbiq edildi, catalog seed və ROOT bootstrap tamamlandı.
- Auth, IAM, live socket, notifications, builder, preview, application access, records, runtime, files, workspace lifecycle, subdomain routing və production foundation daxil olmaqla bütün 19 suite ardıcıl keçdi.
- Yekun audit qaydaları və nəticələri `docs/technical/BACKEND-MVP-AUDIT.md` sənədində donduruldu.
- `@Public` və `@OptionalAuth` metadata-sı OpenAPI security kontraktına avtomatik ötürülür; qalan endpoint-lər global bearer auth tələb edir.
- OpenAPI contract audit-i `194 operation`, `91 schema`, operation ID/tag və public/protected/optional auth nümunələrini yoxlayır.
- Frontend inteqrasiyası üçün auth lifecycle, tenant scope, Socket.IO və conflict qaydaları `docs/technical/FRONTEND-HANDOFF.md` sənədində verildi.

Yoxlama:

- Clean-database backend MVP audit — `19/19` suite uğurlu (`67s`).
- Auth API — `28/28`; platform API — `105/105`; hosted runtime — `23/23`.
- File assets — `32/32`; workspace lifecycle — `30/30`; production foundation — `36/36`.
- OpenAPI contract audit — `194 operation`, `91 schema` uğurlu.

## 2026-07-22 — SMTP provider failure resilience

- Mailtrap quota/auth və şəbəkə xətalarının `SMTP_VERIFY_ON_START` zamanı bütün Nest prosesini bağlaması aradan qaldırıldı.
- Startup verify xətası secret məlumat sızdırmadan strukturlaşdırılmış `SMTP_STARTUP_VERIFY_FAILED` log-u kimi qeyd olunur və backend işləməyə davam edir.
- Göndəriş xətası `SMTP_SEND_FAILED` kimi qeyd olunur və BullMQ-ya qaytarılır; mövcud 5-attempt exponential retry davranışı qorunur.
- Mailtrap `535 email limit reached` cavabının provider plan limiti olduğu və lokal disable/Gmail keçid variantları SMTP sənədinə əlavə edildi.

Yoxlama:

- Mail delivery unit testləri — `2/2` uğurlu.
- Real Mailtrap quota xətası ilə startup — backend çökmədi və `/api/health/live` `200` qaytardı.
- Backend build — uğurlu.

## 2026-07-23 — Published runtime record management UI

- Yayımlanmış tətbiqin data komponentləri frontend-də ayrıca `RuntimeDataComponent` qatına çıxarıldı; böyük runtime səhifəsi daxilindəki köhnə, məhdud record renderer silindi.
- TABLE komponentinə server-side axtarış, səhifələmə, ümumi nəticə sayı, detail baxışı, create, update və delete əməliyyatları əlavə edildi.
- Backend-in flat record response kontraktına uyğunlaşdırma edildi; əvvəlki səhv `record.data[field]` oxunuşu `record[field]` ilə əvəzləndi.
- Update əməliyyatı backend `version` dəyərini ötürür və `RECORD_VERSION_CONFLICT` halını istifadəçiyə aydın göstərir.
- SIMPLE tətbiqdə üzv əməliyyatları, RBAC tətbiqdə isə `{modelKey}.Create/Update/Delete` permission-ları və owner bypass frontend görünüşünə tətbiq edildi; təhlükəsizlik qərarının əsas mənbəyi yenə backend-dir.
- ONE_TO_ONE, ONE_TO_MANY və MANY_TO_MANY relation-ları runtime sxemindən oxunur, əlaqəli model qeydləri real API-dən yüklənir və create/update payload-ına relation key + record ID-lərlə daxil edilir.
- FORM, TABLE, DETAIL və STATISTIC komponentləri mutation event-i üzərindən sinxron yenilənir; statistic artıq cari səhifə uzunluğunu deyil backend aggregate COUNT nəticəsini göstərir.
- Preview rejimi production record-larını oxumur və mutation düymələrini açmır.
- IMAGE, FILE və MULTIPLE_FILES sahələri runtime formunda real multipart asset upload ilə bağlandı; non-owner upload üçün model/field scope metadata-sı göndərilir.
- Mövcud asset metadata-sı form açıldıqda application scope daxilində yüklənir, tək və çoxlu fayl sahələrində seçim record saxlanmazdan əvvəl idarə olunur.
- `sortable` schema sahələri TABLE başlığından server-side ASC/DESC sıralamaya bağlandı; səhifələmə yeni sıra ilə birinci səhifədən davam edir.
- Field `validation` və `presentation` metadata-sındakı min/max, minLength/maxLength, pattern və placeholder qaydaları uyğun HTML input atributlarına ötürüldü.
- TABLE üçün schema allow-list əsasında çoxsətirli server-side filter qurucusu əlavə edildi; text, numeric, boolean və date operatorları backend `RecordFilterOperator` kontraktına uyğun typed payload yaradır.
- Aktiv filter sayı görünür, filterlər bir kliklə təmizlənir və hər dəyişiklik səhifələməni birinci səhifəyə qaytarır.
- IMAGE sahələri 5 dəqiqəlik signed access URL ilə thumbnail, FILE/MULTIPLE_FILES sahələri isə metadata adı ilə təhlükəsiz açma/download linki kimi TABLE və DETAIL görünüşündə render edilir.

Yoxlama:

- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.
- Record engine real HTTP audit — `54/54` uğurlu.
- Deterministik 10 MiB quota ilə file asset real HTTP audit — `32/32` uğurlu.

## 2026-07-23 — Published runtime live record synchronization

- Authenticated Socket.IO bağlantıları aktiv application membership-ləri əsasında `application:{id}` room-larına daxil edilir; runtime istifadəçisi artıq yalnız workspace üzvlüyündən asılı deyil.
- Outbox hadisəsinin frontend-ə açıq kontraktına təhlükəsiz `scope` metadata-sı əlavə edildi: `workspaceId`, `applicationId`, `modelId` və `modelKey`. Record-un şəxsi data payload-ı WebSocket üzərindən yayımlanmır.
- Platform, workspace, application və hədəf user room-ları vahid broadcast əməliyyatında birləşdirildi; bir socket bir neçə room-a daxil olsa belə eyni outbox hadisəsi ona təkrar göndərilmir.
- Published runtime səhifəsi mövcud authenticated live client ilə bağlandı. `application.record.created.v1`, `updated.v1` və `deleted.v1` hadisələri yalnız uyğun application və model komponentlərinə ötürülür.
- TABLE nəticələri, STATISTIC aggregate sayı və seçilmiş DETAIL qeydi uzaq mutation-dan sonra səhifəni yeniləmədən təzələnir; uzaqdan silinmiş seçili qeyd detail görünüşündən çıxarılır.
- Frontend lokal mutation event-i saxlanıldı; eyni tabdakı komponentlər dərhal, digər tab və istifadəçilər isə durable outbox/WebSocket çatdırılması ilə sinxronlaşır.

Yoxlama:

- Backend dəyişən live scope-u üzrə ESLint və production build — uğurlu.
- Frontend ESLint və production build — uğurlu.
- Real Socket.IO auth/outbox/session revoke audit — `4/4` uğurlu.
- Record engine real HTTP regression audit — `54/54` uğurlu.

## 2026-07-23 — Published application system pages live refresh

- Published application daxilində açıq olan bildiriş, audit, profil, tənzimləmə, üzv və rol/icazə səhifələri uyğun application-scoped WebSocket hadisələrinə bağlandı.
- Hər sistem səhifəsi yalnız öz domain event ailəsini izləyir: bildiriş səhifəsi notification, profil member-profile, tənzimləmə settings/registration, üzvlər membership/registration, rollar role/membership hadisələrində yenilənir.
- Audit səhifəsi application daxilindəki bütün domain event-lərdə təzələnir; başqa application-a aid hadisələr heç bir runtime system sorğusu yaratmır.

Yoxlama:

- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.

## 2026-07-23 — Authentication return-to-application flow

- Qorunan published application URL-indən auth səhifəsinə yönləndirilən istifadəçinin tam `pathname + search + hash` ünvanı təhlükəsiz return path kimi saxlanılır.
- Password login, yeni hesab qeydiyyatı, 2FA, Google OAuth callback və QR login uğurla tamamlandıqda istifadəçi platform dashboard-una yox, başladığı application səhifəsinə qaytarılır.
- Login və register arasındakı keçidlər, eləcə də 2FA geri keçidi application return context-i itirmir; OAuth full-page redirect üçün context `sessionStorage` daxilində qorunur və uğurlu girişdən sonra təmizlənir.
- External və auth-loop redirect-ləri bloklanır: yalnız `/` ilə başlayan local path qəbul edilir, protocol-relative `//...` və `/auth/*` hədəfləri rədd olunur.

Yoxlama:

- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.

## 2026-07-23 — Published application authentication gate

- Published runtime-un böyük page və data component faylları davranış dəyişmədən oxunaqlı çoxsətirli JSX formatına salındı; funksional auth dəyişikliyindən ayrıca Git commit-ində saxlanıldı.
- Published application route-u ümumi `ProtectedRoute` redirect-indən application-aware giriş qapısına keçirildi; anonim istifadəçi artıq platform dashboard auth səhifəsinə məcburi atılmır.
- Giriş qapısı application membership-i serverdən yoxlayır. Aktiv owner/member runtime-a keçir, PUBLIC qeydiyyatda mövcud və təsdiqlənmiş hesab avtomatik `join` olunur, icazəsiz CLOSED/INVITE_ONLY hesab isə təhlükəsiz access-denied vəziyyəti görür.
- PUBLIC və published application üçün application adı ilə ayrıca login/register UI yaradıldı. PRIVATE, CLOSED və INVITE_ONLY tətbiq public registration metadata-sı sızdırmır və register seçimini göstərmir.
- Application qeydiyyatı ayrıca Redux auth thunk-u ilə backend `registration` endpoint-inə bağlandı; token session-da saxlanılır, user yenidən serverdən oxunur və pending membership vəziyyəti qorunur.
- Yeni application hesabından sonra email verification avtomatik tələb olunur. Backend təsdiq zamanı pending membership-i aktiv edir, frontend isə istifadəçini başladığı tətbiq URL-inə qaytarır.
- Password login, 2FA, Google OAuth və desktop QR giriş yolları application return context-i saxlayır; uğurlu membership yoxlamasından sonra müvəqqəti return path təmizlənir.

Yoxlama:

- Application public-registration real HTTP audit — `17/17` uğurlu.
- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.
- Browser skill aktiv browser qaytarmadığı üçün interaktiv vizual smoke test bu sessiyada icra edilmədi.

## 2026-07-23 — Application invitation acceptance flow

- `INVITE_ONLY` və qapalı tətbiqlər üçün `/auth/application-invitation?token=...` frontend qəbul səhifəsi əlavə edildi.
- Anonim dəvət alan istifadəçi login və ya register səhifəsinə keçdikdə dəvət URL-i təhlükəsiz auth return context-də saxlanılır; password, 2FA və Google girişindən sonra qəbul səhifəsinə qaytarılır.
- Auth return allow-list yalnız konkret application invitation route-u üçün genişləndirildi; digər `/auth/*`, protocol-relative və xarici redirect-lər yenə bloklanır.
- Daxil olmuş hesab dəvəti backend-in atomik accept endpoint-i ilə qəbul edir və response-dakı `applicationId` əsasında birbaşa müstəqil published tətbiqə keçir.
- Dəvət başqa e-poçta aiddirsə istifadəçi cari sessiyanı təhlükəsiz bağlayıb doğru hesabla yenidən daxil ola bilir.
- Runtime üzv idarəetməsində yaradılan birdəfəlik 72 saatlıq dəvət tokeni dərhal tam qəbul linkinə çevrilir, ayrıca göstərilir və clipboard-a kopyalana bilir; link sonrakı list response-larında saxlanmır və token materialı sızdırılmır.
- Dəvət səhifəsinin bütün mətnləri AZ/EN/RU locale fayllarına əlavə edildi.

Yoxlama:

- Frontend ESLint — uğurlu.
- Frontend production build — uğurlu.
- Application access backend regression audit-i əvvəlki mərhələdə invitation mismatch, accept, duplicate accept və revoke halları ilə `51/51` uğurlu saxlanılıb.

## 2026-07-23 — Application invitation email delivery

- Application invitation yaradıldıqda birdəfəlik qəbul linki artıq mövcud BullMQ auth mail queue-suna əlavə olunur və SMTP processor tərəfindən dəvət olunan e-poçta göndərilir.
- Auth mail infrastrukturu üçün real `AuthMailProducer` yaradıldı və `AuthModule`-dan export edildi; application-access modulu queue implementasiyasına birbaşa bağlanmadan producer kontraktından istifadə edir.
- Dəvət mail job-u tətbiq adı, AZ/EN/RU dili, tam frontend acceptance URL-i və son istifadə vaxtını daşıyır; processor lokalizə edilmiş subject/body yaradır.
- Raw invitation token database-də saxlanmır. Queue job-u 5 exponential retry-dan sonra həm uğur, həm də yekun xəta halında Redis-dən silinir; token materialının lazımsız retention-u bağlandı.
- SMTP deaktivdirsə mövcud təhlükəsiz preview-skip davranışı saxlanılır; provider xətasında BullMQ retry işləyir və Nest prosesi çökmür.

Yoxlama:

- Application invitation mail processor unit testi — `1/1` uğurlu.
- Backend ESLint — uğurlu.
- Backend production build — uğurlu.
- Ayrı `3010` portunda Nest dependency-injection startup smoke testi və `/api/health/live` — HTTP `200`.

## 2026-07-23 — MVP feature branches merged to main

- Backend `feature/schema-relation-graph` branch-i `main` üzərinə `--no-ff` merge edildi və remote `main`-ə push olundu.
- Frontend `feature/full-backend-integration` branch-i `main` üzərinə `--no-ff` merge edildi və remote `main`-ə push olundu.
- Merge zamanı frontend-dəki lokal `.env` dəyişiklikləri qorundu və commit tarixçəsinə daxil edilmədi.
- Merge olunmuş backend `main` ağacında production build uğurla tamamlandı.
- Merge olunmuş frontend `main` ağacında ESLint və production build uğurla tamamlandı; yalnız mövcud böyük chunk ölçüsü xəbərdarlığı qalır.

## 2026-07-23 — Multi-panel audience, permission surface və davamlı sessiya

- Workspace komanda konteyneri, `SINGLE`/`MULTIPLE` seçimi isə ayrıca yayımlanan Application qərarı kimi dəqiqləşdirildi və texniki qaydalar `docs/platform/PANEL-AUDIENCE-ACCESS.md` sənədində sabitləndi.
- `ApplicationPanelRole` many-to-many əlaqəsi əlavə edildi. MULTIPLE/RBAC tətbiqdə hər panel yaradılarkən onun ayrıca audience role-u eyni transaction daxilində avtomatik yaranır.
- Köhnə MULTIPLE/RBAC tətbiqlər migration zamanı panel başına ayrıca role ilə fail-closed vəziyyətə keçirildi; SINGLE/RBAC tətbiqlər mövcud default role ilə uyğunlaşdırıldı.
- MULTIPLE tətbiqin SIMPLE access mode ilə yaradılması və ya RBAC-dan SIMPLE-a keçirilməsi backend səviyyəsində bloklandı.
- Panel audience rollarını əvəz edən versioned endpoint əlavə edildi; yalnız eyni tətbiqin aktiv non-owner rolları qəbul edilir, boş auditoriya rədd olunur, dəyişiklik audit/outbox yaradır.
- Panelə bağlı role silinməsi bloklandı. Rol list response-u panel istifadə sayını qaytarır.
- Published snapshot panel audience role ID-lərini saxlayır və publish validation auditoriyasız MULTIPLE paneli rədd edir.
- Runtime bootstrap non-owner üzvə yalnız onun role-ları ilə kəsişən panelləri qaytarır. Owner/root bypass saxlanılır; SINGLE tətbiqdə rol dəyişməsi yeganə paneli gizlətmir.
- Modelə bağlı TABLE/FORM/STATISTIC və digər komponentlər üçün `<modelKey>.View` permission-u serverdə yoxlanılır; icazəsiz component payload-dan çıxarılır və frontend lazımsız record sorğusu göndərmir.
- Permission kataloqu hər icazə üçün model metadata-sını və bağlı panel/page/component istifadə yerlərini qaytarır. Frontend bağlı icazələri `UI N` göstəricisi ilə fərqləndirir.
- Runtime Rol və icazələr səhifəsinə panel auditoriyası idarəetməsi əlavə edildi. Bir istifadəçiyə bir neçə panel role-u verildikdə uyğun panellərin hamısı açılır.
- Application wizard-da MULTIPLE seçimi RBAC-ı avtomatik aktivləşdirir və SIMPLE seçimini bloklayır.
- Frontend refresh rotation-u Web Locks ilə origin daxilindəki tablar arasında seriallaşdırıldı; başqa tab token-i artıq yeniləyibsə köhnə refresh token təkrar istifadə olunmur. Local storage session dəyişiklikləri Redux state-lər arasında sinxronlaşdırılır.
- Runtime sidebar-dakı logout görünüşü real `POST /auth/logout` əməliyyatına bağlandı, lokal sessiyanı təmizləyir və application auth gate-i yenidən açır.

Yoxlama:

- Prisma migration lokal PostgreSQL bazasına uğurla tətbiq edildi.
- Backend production build və ESLint — uğurlu.
- Frontend production build və ESLint — uğurlu.
- Multi-panel audience real HTTP audit — `17/17` uğurlu: Admin yalnız admin paneli, Resident yalnız resident paneli, iki rollu üzv hər iki paneli, rolesiz üzv heç bir paneli almadı.
- Permission/component runtime real HTTP audit — `30/30` uğurlu; bağlı və bağlı olmayan permission metadata-sı ayrıca təsdiqləndi.
- Browser skill aktiv browser qaytarmadığı üçün interaktiv vizual smoke test bu sessiyada icra edilmədi.

## 2026-07-23 — Workspace-dən application onboarding keçidi

- Workspace və Application məsuliyyətləri qarışdırılmadan ilkin yaratma axını birləşdirildi: workspace yaradılan kimi istifadəçi həmin workspace-in sistemlər səhifəsinə keçirilir və application wizard avtomatik açılır.
- SINGLE/MULTIPLE panel qərarı istifadəçinin gözündə ilk onboarding axınının hissəsidir, amma data modelində düzgün olaraq yayımlanan Application-a məxsus qalır.
- Mövcud workspace kartından Studio-ya keçidin yeni tab davranışı dəyişdirilmədi.
- Route state wizard açıldıqdan dərhal sonra təmizlənir; refresh və browser back əməliyyatları modalı səbəbsiz yenidən açmır.

Yoxlama:

- Frontend production build — uğurlu.
- Frontend ESLint — uğurlu.

## 2026-07-23 — Role-level record scope və təhlükəsiz qeyd təyinatı

- Eyni published data model üçün Admin və Resident kimi rolların fərqli qeyd
  sahəsi görməsi backend data modelinə əlavə edildi. Role-permission join-i
  artıq optional `ALL`, `OWN` və `ASSIGNED` scope saxlayır; `null` köhnə
  `DataModel.ownershipMode` davranışını qoruyur.
- Runtime effective access cavabları permission kodları ilə yanaşı
  `recordScopes` xəritəsini qaytarır. Bir neçə rol olduqda scope-lar union
  qaydası ilə birləşdirilir.
- List, search, aggregate, detail, related, create, update və delete axınları
  əməliyyata məxsus effective scope-u serverdə tətbiq edir. Explicit role scope
  `SHARED` model fallback-ini də təhlükəsiz şəkildə daralda bilir.
- Role və icazələr runtime səhifəsində hər model permission-u üçün “Model
  qaydası”, “Bütün qeydlər”, “Öz yaratdıqları” və “Ona təyin edilənlər” seçimi
  əlavə edildi.
- `GET /applications/:applicationId/data/:modelKey/principals` endpoint-i
  yaradıldı. Yalnız application owner/root və uyğun Create/Update əməliyyatında
  `ALL` scope-u olan rol application-un aktiv üzvlərini görə bilir.
- Published record formunda səlahiyyətli admin qeyd sahibini və təyin olunan
  istifadəçini seçə bilir. Resident üçün bu selector-lar render olunmur.
- Başqa principal-a qeyd yaradan və ya ötürən səlahiyyətli istifadəçinin uğurlu
  transaction-dan sonra `View` scope səbəbilə yalnış `404` alması aradan
  qaldırıldı; mutation response-u birbaşa əməliyyat nəticəsini qaytarır,
  sonrakı read isə ayrıca `View` scope ilə qorunur.
- Arxitektura və təhlükəsizlik invariantları
  `docs/platform/ROLE-RECORD-SCOPES.md` sənədində sabitləndi.

Yoxlama:

- Prisma migration lokal PostgreSQL bazasına uğurla tətbiq edildi.
- Backend production build və ESLint — uğurlu.
- Frontend production build və ESLint — uğurlu.
- Record engine real HTTP audit — `59/59` uğurlu; owner directory, resident
  denial, `ASSIGNED` məlumat izolyasiyası, `Create + ALL` delegation və
  application sərhədi ayrıca yoxlanıldı.

## 2026-07-24 — Workspace səviyyəli panel topologiyası və vahid sistem sərhədi

- Workspace sahibliyi (`PERSONAL`/`COMPANY`) ilə sistem topologiyası
  (`SINGLE`/`MULTIPLE`) ayrıldı. Topologiya workspace yaradılarkən bir dəfə
  seçilir, sonradan dəyişdirilmir və əvvəlki “hər application öz panel rejimini
  seçir” qərarını əvəz edir.
- Hər workspace və application növü üçün yalnız bir aktiv canonical application
  saxlanılır. Dashboard-un auth sistemi, məlumat modeli, əlaqələri, üzvləri,
  domeni, draft/publish versiyası və faylları bu vahid aggregate daxilində
  paylaşılır.
- `SINGLE` workspace bir Admin dashboard paneli saxlayır; gələcək landing səthi
  ayrıca dashboard application deyil, həmin sistemin ictimai səthi kimi
  modelləşdirilir. `MULTIPLE` workspace-də Admin, Resident, Operator kimi
  panellər eyni application daxilində yaradılır və panel auditoriyası rollarla
  idarə olunur.
- Canonical application yaratma və silmə transaction daxilində workspace sətrini
  `FOR UPDATE` ilə kilidləyir. PostgreSQL partial unique index-i eyni anda gələn
  sorğularda ikinci aktiv canonical application yaranmasını database
  səviyyəsində də bloklayır.
- Application yaratma zamanı `panelMode` workspace-dən miras alınır;
  `MULTIPLE` topologiya avtomatik RBAC istifadə edir. Publish compiler `SINGLE`
  üçün məhz bir aktiv panel, `MULTIPLE` üçün RBAC və mövcud panel audience
  invariantlarını yoxlayır.
- Application list response-u workspace topologiyasını, canonical application
  ID-sini, legacy split sayını, əlaqəli panelləri və audience role-larını birlikdə
  qaytarır. Köhnə ayrı application-lar migration zamanı məlumat itirilmədən
  legacy kimi qorunur.
- Frontend onboarding-də workspace modalı sahibliyi və sistem quruluşunu iki
  ayrı qərar kimi göstərir. Workspace yaradıldıqdan sonra canonical sistem və
  ilk Admin panel avtomatik qurulur; yarımçıq bootstrap təhlükəsiz recovery
  axınına keçir.
- Studio artıq workspace-i sistemlər kolleksiyası kimi yox, bir vahid sistem və
  onun əlaqəli panelləri kimi göstərir. MULTIPLE sistemdə yeni panel yaratmaq,
  panel auditoriya rolunu görmək və hər panelə məxsus səhifələri idarə etmək
  mümkündür; schema və digər sistem resursları ortaq qalır.
- Frontend-də workspace/application dəyişərkən gecikmiş sorğuların köhnə Redux
  state-i yeni URL-ə yazması bloklandı. Builder resursları application sərhədi
  dəyişəndə təmizlənir, panel query-si browser back/forward ilə sinxron qalır və
  paralel bootstrap klikləri kilidlənir.
- Lokal Smartlife məlumatı yeni invariantla uyğunlaşdırıldı: əvvəl ayrıca
  application olan Resident təhlükəsiz şəkildə canonical Smartlife
  application-ına panel kimi köçürüldü, audience role yaradıldı və boş legacy
  application arxivləndi. Nəticədə Smartlife bir auth/data sərhədində iki
  əlaqəli panel saxlayır.
- Arxitektura qaydaları `WORKSPACE-PANEL-TOPOLOGY.md`,
  `PANEL-AUDIENCE-ACCESS.md`, `WORKSPACES.md`, API və database sənədlərində
  sabitləndi.

Yoxlama:

- Prisma schema validation və migration status — uğurlu; lokal baza `29`
  migration ilə aktualdır.
- Backend production build, ESLint və dəyişən audit script-lərinin sintaksis
  yoxlaması — uğurlu.
- Backend Jest — `18` suite, `46/46` test uğurlu.
- Workspace topology real HTTP audit — `17/17` uğurlu.
- Hosted runtime focused audit — `25/25` uğurlu.
- Production foundation audit — `36/36` uğurlu.
- Tam backend MVP audit matrisi — `20/20` suite uğurlu.
- Frontend ESLint və production build — uğurlu; yalnız mövcud `>500 kB` chunk
  ölçüsü xəbərdarlığı qalır.
- Browser skill aktiv browser qaytarmadığı üçün interaktiv vizual smoke test bu
  sessiyada icra edilmədi.

## 2026-07-26 — Relation record-scope sərhədi

- Record create/update zamanı əlaqələndirilən qeydlərin icazə yoxlaması cari
  modelin mutation scope-undan ayrıldı. Hər əlaqə artıq qarşı modelin
  `<model>.View` permission-u və həmin permission üçün effektiv record scope-u
  ilə yoxlanılır.
- RBAC tətbiqində qarşı modeli görmək icazəsi olmayan istifadəçi gizli record
  ID-sini bilsə belə əlaqə yarada bilmir. `OWN`, `ASSIGNED` və `ALL` scope-ları
  relation selector və relation write üçün eyni mənada işləyir.
- Application owner/root bypass qorundu. `SIMPLE` access mode-da mövcud
  ownership fallback davranışı dəyişdirilmədi.
- Runtime policy eyni request daxilində `RecordSchemaService`-dən relation
  qatına ötürülür; əlavə membership/role resolve sorğusu yaradılmır.
- Record-engine HTTP auditinə OWNER tipli `tag` modeli və `note -> tag`
  əlaqəsi əlavə edildi. Audit `tag.View` olmadan write əməliyyatının `403`
  qaytardığını, `tag.View = ALL` verildikdən sonra əlaqənin yaradılıb relation
  endpoint-dən oxunduğunu təsdiqləyir.

Yoxlama:

- Backend production build — uğurlu.
- Backend ESLint — uğurlu.
- Backend Jest — `18` suite, `46/46` test uğurlu.
- Record-engine real HTTP audit — `66/66` uğurlu.

## 2026-07-26 — Runtime form, relation selector və schema-key invariantları

- Runtime page schema yalnız komponentə birbaşa bağlı modeli deyil, həmin
  modelin relation-larla bir addım əlaqəli model descriptor-larını da qaytarır.
  RBAC rejimində qarşı model descriptor-u yalnız `<model>.View` icazəsi olduqda
  response-a daxil edilir.
- Runtime schema relation endpoint açarı ilə toqquşan legacy scalar field-ləri
  çıxarır. `mtk_id` kimi virtual FK açarları artıq adi text input və cədvəl
  sütunu kimi göstərilmir.
- Frontend create/edit formu relation-u scope-aware selector ilə idarə edir və
  seçimi `relations[]` payload-ına çevirir. Bir selector sorğusunun xətası digər
  relation selector-larını silmir.
- `ownerId` və `assignedTo` texniki selector-ları ümumi runtime formundan
  çıxarıldı; backend-in cari actor əsasında avtomatik metadata təyini qorundu.
- Runtime komponent grid-i mobile/tablet/desktop width və hidden müqaviləsinə
  keçirildi. Dar komponent formu bir sütunda qalır, modal CRUD formu daha geniş
  container və responsive iki sütun istifadə edir.
- Field yaradılarkən eyni model endpoint-ində mövcud relation key-i, relation
  yaradılarkən isə mövcud field və ya başqa relation endpoint key-i transaction
  advisory lock altında bloklanır.
- Relation key unikallığı application-wide sərhəddən model endpoint sərhədinə
  endirildi. Partial unique index-lər yalnız aktiv relation-ları qoruyur və
  soft-delete edilmiş relation-un açarı ilə sonradan yenidən yaratmağa imkan
  verir.
- Record schema legacy field/relation collision-larını canonical relation
  xeyrinə filterləyir; direct scalar write `UNKNOWN_RECORD_FIELDS` kimi rədd
  edilir.

Yoxlama:

- Prisma migration-ları lokal PostgreSQL bazasına tətbiq edildi; migration
  status `31/31` aktualdır.
- Backend production build, targeted ESLint və Prisma validation — uğurlu.
- Backend Jest — `19` suite, `48/48` test uğurlu; runtime schema closure üçün
  yeni `2/2` focused test əlavə edildi.
- Frontend ESLint və production build — uğurlu; yalnız mövcud `>500 kB` chunk
  ölçüsü xəbərdarlığı qalır.
- Canlı SmartLife `Kompleks` runtime səhifəsində desktop, 1024 px, 768 px və
  390 px vizual yoxlaması aparıldı: horizontal overflow yoxdur, `mtk_id`,
  owner/assignee texniki input-ları görünmür və `Mtk` selector-u `west town`
  seçimini qaytarır.
- Canlı runtime API `mtk`, `complex`, `bina` schema closure-u və
  `complex_list → mtk_id` relation metadata-sını qaytardı; `data.mtk_id`
  üzərindən manual scalar write `400 UNKNOWN_RECORD_FIELDS` ilə bloklandı.

## 2026-07-26 — Runtime record principal və auth-session bütövlüyü

- `Create Complex` zamanı görünən `RECORD_PRINCIPAL_SCOPE_INVALID` xətasının
  səbəbi frontend payload-u deyil, global platform root ilə application tenant
  principal anlayışlarının qarışması idi. Platform root runtime-da virtual owner
  hesab olunurdu, lakin real `ApplicationMembership` olmadığı üçün backend onu
  avtomatik `ownerId` və `assignedTo` kimi qəbul etdikdən sonra özü rədd edirdi.
- Yeni `RecordPrincipalService` record principal seçimini vahid invariant altında
  topladı. Aktiv application member üçün cari actor əvvəlki kimi default
  principal qalır.
- Application membership-i olmayan global root record yaratdıqda tenant state-i
  çirkləndirmək üçün ona saxta membership yaradılmır. `ownerId` və `assignedTo`
  deterministik şəkildə application-un ən əvvəl qoşulmuş aktiv OWNER üzvünə
  bağlanır; `createdBy` və `updatedBy` isə əməliyyatı həqiqətən edən platform
  root olaraq qalır.
- Global root explicit principal göndərərsə yalnız aktiv application member və
  aktiv, silinməmiş user qəbul olunur. Aktiv owner-i olmayan korlanmış application
  `APPLICATION_ACTIVE_OWNER_REQUIRED` ilə təhlükəsiz şəkildə dayanır.
- Public/SIMPLE application-a membership-siz adi istifadəçi üçün owner fallback
  açılmadı. Belə actor `APPLICATION_MEMBERSHIP_REQUIRED` alır; əvvəlcə normal
  registration/invitation axını ilə aktiv member olmalıdır.
- Frontend HTTP client artıq Redux-dan verilən access token-i localStorage-dakı
  başqa token ilə səssizcə əvəz etmir. Başqa tabda session dəyişəndə yalnız
  tokenlər deyil, `/auth/me` vasitəsilə user identity də yenidən resolve olunur;
  görünən hesab, permission snapshot və request bearer eyni session-a aiddir.
- Record-engine HTTP auditinə application member olmayan müvəqqəti platform-root
  ssenarisi əlavə edildi. Audit record-un tenant owner-ə bağlandığını,
  `createdBy` sahəsinin platform root qaldığını və root üçün gizli membership
  yaranmadığını yoxlayır. Audit datası sonda tam təmizlənir.

Yoxlama:

- `RecordPrincipalService` focused Jest — `5/5` uğurlu.
- Tam backend Jest — `20` suite, `53/53` test uğurlu.
- Record-engine real HTTP audit — `68/68` uğurlu; virtual root create sorğusu
  `201` qaytardı.
- Backend production build və dəyişən TypeScript fayllarında ESLint — uğurlu.
- Frontend tam ESLint və production build — uğurlu; yalnız mövcud `>500 kB`
  chunk ölçüsü xəbərdarlığı qalır.
- Hər iki repository üçün `git diff --check` — uğurlu.

## 2026-07-29 — Təqdimat hazırlığı, təhlükəsiz qeydiyyat və page builder

- Çoxpanelli RBAC tətbiqində ictimai qeydiyyat üçün `registrationRoleId`
  application səviyyəsində saxlanılır. Owner auditoriya rolunu açıq şəkildə seçir;
  admin və ya default rol səssiz şəkildə infer edilmir.
- Seçilən qeydiyyat rolu aktiv, non-owner və cari topologiyada dəqiq bir aktiv
  panelə bağlı olmalıdır. İctimai qeydiyyat aktivləşərkən eyni əlaqə yayımlanmış
  snapshot-da da yoxlanılır.
- Register və join transaction-ları default üzvlük rolu ilə seçilmiş auditoriya
  rolunu atomik və idempotent şəkildə verir. Təkpanelli/SIMPLE davranış qorunur.
- Frontend runtime tənzimləmələrinə `CLOSED / PUBLIC` qeydiyyat idarəsi və
  çoxpanelli sistem üçün məcburi auditoriya rol seçimi əlavə edildi.
- Müvəqqəti network, timeout və `5xx` refresh xətaları artıq aktiv sessiyanı
  silmir. Yalnız etibarsız `401/403` refresh nəticəsi sessiyanı bağlayır;
  WebSocket kəsilməsi logout yaratmır.
- Runtime relation-only qeydlərdə əlaqəli model adı göstərilir, virtual foreign
  key və owner/assignee texniki sahələri ümumi formdan çıxarılıb.
- Studio page builder-də komponent başlığının redaktəsi, silmə, sıra dəyişmə və
  masaüstü 25/50/100 faiz en idarəsi real backend version müqaviləsinə qoşuldu.
- Page reorder bütün aktiv panel səhifələrini backend-ə göndərir; gizli sistem
  səhifələri qorunur və yalnız istifadəçi səhifələrinin öz aralarındakı sırası
  dəyişir.
- Page və component yaradılarkən sıra artıq aktiv sətir sayından deyil,
  transaction daxilində parent row lock-dan sonra `max(order) + 1` ilə hesablanır;
  silinmə və sıra boşluqları yeni elementin mövcud elementin arasına düşməsinə
  səbəb olmur.
- Page reorder DTO-suna geriyə uyğun opsional `version` əlavə edildi. Yeni client
  hər page üçün cari versiyanı göndərəndə bütün reorder atomik optimistic
  concurrency ilə qorunur və stale sorğu `PAGE_REORDER_VERSION_CONFLICT` alır;
  köhnə yalnız `id/order` payload-u işləməyə davam edir.
- Modal portal, viewport scroll-u, Escape bağlanması və mobil footer davranışı
  təqdimat axını üçün sabitləşdirildi.
- Read-only `npm run check:presentation` preflight backend, PostgreSQL, Redis,
  Swagger/OpenAPI və frontend əlçatanlığını bir komandada yoxlayır.

Yoxlama:

- Backend Jest — `23/23` suite, `68/68` test uğurlu.
- Backend build, TypeScript, ESLint və Prisma validation — uğurlu.
- Public registration canlı HTTP audit — `21/21` uğurlu.
- OpenAPI contract audit — `197` əməliyyat və `92` schema.
- Presentation preflight — backend, PostgreSQL, Redis, Swagger və frontend uğurlu.
- Frontend ESLint və production build — uğurlu; yalnız mövcud `>500 kB` chunk
  xəbərdarlığı qalır.
- Chrome real istifadəçi axını — page builder, komponent redaktə modalı,
  runtime settings və auditoriya rol seçimi açılır; console xətası yoxdur.

## 2026-07-29 — Public registration panel sərhədinin yekun auditi

- Çoxpanelli RBAC tətbiqində seçilmiş qeydiyyat auditoriya rolu artıq draft və
  cari published snapshot daxilində eyni panelə bağlanmalıdır. Hər iki tərəfdə
  bir panel olması kifayət etmir; panel ID fərqi
  `APPLICATION_REGISTRATION_AUDIENCE_PANEL_MISMATCH` ilə bloklanır.
- Public registration zamanı avtomatik verilən default rol və seçilmiş
  auditoriya rolunun published panel union-u yalnız seçilmiş paneldən ibarət
  olmalıdır. Legacy və ya korlanmış snapshot əlavə panel açırsa qeydiyyat
  fail-closed davranır.
- `MULTIPLE` panel audience mutation-u default application rolunu qəbul etmir.
  `SINGLE/RBAC` tətbiqin mövcud default-role audience davranışı qorunub.
- Publish compiler audience role metadata-sını snapshot-a daxil edir və
  çoxpaneldə default, owner, inactive və silinmiş audience rollarını rədd edir.
- `PUBLIC + MULTIPLE + RBAC` publish üçün `registrationRoleId` aktiv,
  non-owner, non-default olmalı və dəqiq bir aktiv panel göstərməlidir. Beləliklə
  PUBLIC aktiv olduqdan sonrakı topology drift yeni versiyaya yayımlanmır.
- Runtime bootstrap/page published content metadata-sını snapshot-dan, əməliyyat
  və təhlükəsizlik state-i olan `visibility`, `accessMode`, `panelMode` və
  `registrationMode` dəyərlərini isə live application-dan qaytarır. Hosted
  context ilə bootstrap arasında stale access metadata fərqi qalmır.
- Hosted-runtime audit host adını hardcode edilmiş `smartweb.test` əvəzinə
  backend-lə eyni `PLATFORM_BASE_DOMAIN` config-indən götürür; config yoxdursa
  production kodu kimi `localhost` fallback-ı istifadə olunur.
- Fokuslu regression coverage draft/published panel mismatch, default-role
  audience sızması, auto-assigned role union-u və iki-panel registration drift
  ssenarilərinə əlavə olaraq live runtime metadata source-of-truth müqaviləsini
  əhatə edir.

Yoxlama:

- Fokuslu Jest — `4/4` suite, `16/16` test uğurlu.
- Tam backend Jest — `26/26` suite, `76/76` test uğurlu.
- Tam ESLint, TypeScript `--noEmit`, production build və Prisma validation —
  uğurlu.
- Workspace topology canlı HTTP audit — `17/17` uğurlu.
- Panel audience canlı HTTP audit — `17/17` uğurlu.
- Public registration canlı HTTP audit — `21/21` uğurlu.
- Application UI runtime canlı HTTP audit — `30/30` uğurlu.
- Hosted runtime canlı HTTP audit — `25/25` uğurlu.
- OpenAPI contract audit — `197` əməliyyat və `92` schema.
- Presentation preflight — backend, PostgreSQL, Redis, Swagger və frontend
  uğurlu.

## 2026-07-29 — Builder və runtime müqaviləsinin təqdimat səviyyəsində bağlanması

- Studio page builder-də səhifənin adı, slug-u, ikonası, statusu, ana səhifə
  seçimi, görünürlük qaydası və presentation metadata-sı bir modal daxilində
  real backend version müqaviləsi ilə redaktə olunur.
- Komponent sazlama modalı komponent növünə uyğun müqavilə təqdim edir:
  `TABLE` üçün sütunlar, səhifələmə, sıralama, axtarış, seçim, sabit filterlər və
  sətir əməliyyatları; `FORM` üçün submit rejimi və uğurlu əməliyyat;
  `DETAIL` üçün qeyd əməliyyatları; `STATISTIC` üçün aggregate və klik əməliyyatı.
- Action editor `NAVIGATE`, `OPEN_DETAIL`, `OPEN_FORM` və `DELETE` əməliyyatlarını
  yalnız backend-in qəbul etdiyi strukturda saxlayır. Hədəf səhifələr mövcud
  panel səhifələrindən seçilir; preview, published və hosted runtime eyni
  semantikanı icra edir.
- Runtime-da sabit component filterləri istifadəçinin dinamik filterləri ilə
  birlikdə hər sorğuya əlavə olunur. Cədvəl əməliyyatları record ID-ni hədəf
  səhifəyə state və query kimi ötürür; silmə ayrıca təsdiq tələb edir.
- Köhnə snapshot-larda `rowActions` boş olduqda `Bax / Redaktə et / Sil`
  davranışı geriyə uyğun fallback kimi qorunur.
- Ortak `componentGrid` util-i Studio və runtime üçün eyni 12 sütunlu grid
  müqaviləsini tətbiq edir. `x`, `y`, `width`, `height` və breakpoint üzrə
  `hidden` dəyərləri artıq real CSS grid yerləşməsinə çevrilir; masaüstü en
  seçimi `1/12`-dən `12/12`-yə qədərdir.
- Frontend publish əməliyyatı client-in həqiqətən yüklədiyi draft revision-u
  göndərir. Lokal mutation-lar revision-u artırır; stale publish avtomatik
  bypass edilmir və backend-in optimistic concurrency xətası istifadəçiyə
  qorunaraq göstərilir.
- Hosted application, Studio application, preview və published runtime
  route-ları mövcud error boundary ilə qorundu; gözlənilməz render xətası ağ
  səhifə əvəzinə idarə olunan bərpa ekranı verir.

Yoxlama:

- Frontend tam ESLint və production build — uğurlu; yalnız mövcud böyük chunk
  xəbərdarlığı qalır (`AuthScene` təxminən `528 kB`, əsas bundle təxminən
  `550 kB`).
- Frontend və backend `git diff --check` — uğurlu.
- Chrome real istifadəçi axını — səhifə sazlamaları, komponent sazlamaları,
  `1–12` grid eni, sabit filter və action editor, `Mtk` runtime cədvəli və CRUD
  əməliyyatları yoxlanıldı.
- Action editor-də hədəf səhifələr və silmə əməliyyatı göründü; modal
  saxlamadan təhlükəsiz bağlandı.
- Studio və runtime son təmiz reload-dan sonra yeni console xətası qaytarmadı.
- Backend yekun nəticəsi — `26/26` Jest suite, `76/76` test; workspace topology
  `17/17`, panel audience `17/17`, public registration `21/21`, application UI
  runtime `30/30`, hosted runtime `25/25`.

## 2026-07-29 — Feature branch Git təhvili

- Backend dəyişiklikləri `feature/workspace-panel-topology` branch-ində
  `d2c5bea` (`feat(platform): harden builder runtime and access invariants`)
  commit-i ilə `origin` remote-na göndərildi.
- Frontend tətbiq dəyişiklikləri eyni branch-də `bf152f7`
  (`feat(builder): complete workspace-aware studio and runtime flow`) commit-i
  ilə göndərildi.
- Təmiz təqdimat sübutları ayrıca `c356a75`
  (`docs(audit): add presentation readiness evidence`) commit-i ilə göndərildi.
- Frontend lokal `.env` commitə daxil edilmədi. Ad və qismən e-poçt ünvanı
  görünən köhnə UX audit screenshot-ları da məxfilik səbəbilə remote-a
  göndərilmədi; yalnız PII olmayan təqdimat audit materialları əlavə edildi.
- Push-dan sonra hər iki repository-də lokal `HEAD` ilə upstream branch commit-i
  eyni olduğu ayrıca yoxlanıldı.

## 2026-07-29 — Məlumat modelinin PostgreSQL SQL ixracı

- Studio məlumat modelinin bütün sxemini və ya seçilmiş bir əlaqəni ayrıca
  PostgreSQL layihəsi üçün normallaşdırılmış DDL artefaktına çevirən təhlükəsiz
  SQL ixrac axını əlavə edildi.
- İxrac `CREATE SCHEMA`, cədvəllər, tiplər, yoxlama şərtləri, indekslər,
  `ONE_TO_ONE`, `ONE_TO_MANY` və `MANY_TO_MANY` foreign-key strukturları ilə
  birlikdə şərhli `SELECT/JOIN` nümunələri yaradır.
- Nəticənin SmartWeb-in daxili production bazasında icra edilməməli olduğu həm
  API müqaviləsində, həm artefaktda, həm də Studio dialoqunda açıq göstərilir.
  SmartWeb-in daxili record engine-i metadata, JSONB və relation edge
  strukturlarından istifadə etməyə davam edir.
- İxrac əməliyyatı workspace owner/admin icazəsi, throttling və redaktə olunmuş
  audit izi ilə qorunur; draft revision və publish vəziyyətini dəyişmir.
- Real istifadəçi sxemində mövcud `mtk_id`, `complex_id`, `bina_id` və `blok_id`
  scalar sahələrinin relation FK kimi istifadə edildiyi aşkarlandı. Exporter
  həmin sütunları təkrar yaratmaq əvəzinə UUID foreign key kimi
  normallaşdıracaq şəkildə düzəldildi.
- Frontend-də bütün sxem və seçilmiş əlaqə üçün SQL dialoqu, indeks seçimi,
  metadata/xəbərdarlıqlar, kopyalama və `.sql` yükləmə imkanı əlavə edildi.

Yoxlama:

- PostgreSQL renderer fokuslu Jest — `7/7` test uğurlu.
- SQL export service və renderer birlikdə — `10/10` test uğurlu.
- Tam backend Jest — `28/28` suite, `86/86` test uğurlu.
- Tam ESLint, TypeScript `--noEmit`, production build və Prisma validation —
  uğurlu.
- Dashboard builder canlı HTTP audit — `53/53` uğurlu; bütün sxem, bir əlaqə və
  icazəsiz istifadəçi ssenariləri daxildir.
- OpenAPI contract audit — `198` əməliyyat və `93` schema.
- Chrome real istifadəçi axını — 5 cədvəl/4 əlaqəli canlı sxemdə tam DDL və
  seçilmiş `Mtk → Complex` JOIN/FK ixracı uğurla yoxlanıldı.

## 2026-08-02 — Təqdimat üçün capability və root idarəetməsi

- Capability Center-in şərhə alınmış application installation controller/service axını aktivləşdirildi və Nest moduluna real provider-lər kimi qoşuldu.
- `analytics.reports-export` ilk real `BETA` provider kimi quruldu: config validation, registry manifest, bootstrap, panel/rol binding, lifecycle və runtime authorization işləyir.
- Yeni permission-aware CSV/JSON export endpoint-i əlavə edildi; model `View`, application role, ownership və record scope qaydaları Record Engine tərəfindən yenidən tətbiq olunur.
- Capability API canlı auditi genişləndirildi: 22 kataloq maddəsi, 10 CORE, 1 BETA və 11 PLANNED; provider installation və activation daxil olmaqla `14/14` HTTP yoxlaması keçdi.
- Platform root dashboard-u real database statistikası, 7 günlük artım, DB/outbox health və son audit hadisələri ilə zənginləşdirildi; ayrıca `3/3` canlı audit əlavə edildi.
- Frontend Studio-ya Redux əsaslı Funksiya Mərkəzi, provider install/status/uninstall UI-si və root panelə canlı əməliyyat dashboard-u əlavə edildi.
- Backend ESLint uğurlu; tam Jest `43/43 suite, 152/152 test`, provider fokuslu əlavə testlər `3/3`; frontend ESLint və production build uğurlu.
- OpenAPI contract audit `229 operation / 109 schema` ilə keçdi.

## 2026-08-02 — Landing builder-in tam funksional mərhələsi

- Landing üçün `SINGLE_PAGE` və `MULTI_PAGE` quruluş rejimi database, DTO,
  service, runtime snapshot və frontend Studio boyunca tətbiq edildi.
- Tək səhifəli rejimdə ikinci səhifənin yaradılması backend invariantı ilə
  bloklandı; çox səhifədən tək səhifəyə təhlükəli keçid ayrıca conflict xətası
  qaytarır.
- Hər landing komponentinə istifadəçi tərəfindən verilən bölmə adı və unikal
  `sectionKey` əlavə edildi. Komponent sırası bölmə sırası kimi işləyir.
- Landing hərəkətləri `SCROLL_SECTION`, `NAVIGATE`, `AUTH_LOGIN`,
  `AUTH_REGISTER` və `OPEN_URL` müqavilələri ilə həm builder, həm preview, həm
  published/hosted runtime-da uyğunlaşdırıldı.
- Kontakt formu real backend axınına qoşuldu: strict sahə validation-u,
  honeypot, `8/dəqiqə` throttle, `LandingSubmission` persistensiyası və
  `NEW/READ/ARCHIVED` owner inbox-u yaradıldı.
- Prisma migration-ları əlavə və lokal database-ə tətbiq edildi:
  `20260802013000_landing_structure_mode`,
  `20260802014500_landing_submissions`.
- Frontend Studio-da quruluş seçimi, bölmə-adlı komponent əlavə etmə, rejimə
  uyğun action editor, mesaj inbox-u və işlək runtime kontakt formu əlavə
  edildi.
- Backend build və ESLint uğurlu; tam Jest `45/45 suite, 157/157 test` keçdi.
- Landing canlı HTTP audit `89/89`; OpenAPI contract audit `232 operation /
111 schema`; frontend ESLint və production build uğurlu oldu.

## 2026-08-02 — Permission-aware Application Search provider-i

- `search.application-search` reklam xarakterli `PLANNED` maddədən real,
  provider-backed `BETA` capability-yə keçirildi.
- Installation konfiqurasiyasına model allow-list-i və nəticə limiti əlavə edildi;
  eligibility yoxlaması modelin eyni application-a aid olmasını və ən az bir
  aktiv `searchable` sahəsinin mövcudluğunu tələb edir.
- Runtime axtarışı hər model üçün mövcud Record Engine-dən istifadə edir. Buna
  görə model `View`, RBAC, ownership və record-scope qaydaları ayrıca tətbiq
  olunur; icazəsiz modelin mövcudluğu nəticəyə sızdırılmır.
- Swagger-a real runtime endpoint əlavə edildi:
  `POST /api/{lang}/applications/{applicationId}/runtime/capabilities/search.application-search/search`.
- Capability Center canlı auditi model yaratma, provider eligibility,
  installation, activation, publish, record yaratma və real axtarış nəticəsini
  əhatə edəcək şəkildə genişləndirildi.
- Backend build və ESLint uğurlu; capability fokuslu Jest yoxlaması
  `8/8 suite, 22/22 test` keçdi.
- Tam backend Jest yoxlaması `47/47 suite, 162/162 test` keçdi.
- Canlı Capability Center auditi `22/22` HTTP addımı ilə real axtarış
  nəticəsinə qədər uğurlu oldu; OpenAPI kontraktı `233 operation / 112 schema`
  ilə keçdi.
- Frontend quraşdırma modalında searchable cədvəl allow-list-i və hər cədvəl
  üzrə nəticə limiti üçün işlək sazlama UI-si əlavə edildi; frontend ESLint və
  production build uğurlu oldu.

## 2026-08-02 — Azure production yenilənməsi

- Backend və frontend təqdimat dəyişiklikləri fast-forward qaydasında remote
  `main` branch-lərinə göndərildi.
- Azure VM-də əvvəlki fayl-kopyası deployment tarixli backup qovluğu kimi
  qorundu və `/home/azureuser/smart-back` real Git repository kimi yenidən
  quruldu.
- Production `.env.production`, PostgreSQL və Redis named volume-ları
  qorundu; `docker compose down -v` və database silən heç bir əməliyyat
  işlədilmədi.
- Fayl yükləmələrinin image rebuild zamanı itməməsi üçün ayrıca
  `smart-back_files_data` named volume-u production compose-a əlavə edildi.
- Production image `d499962` commit-indən build edildi; Prisma bütün `36`
  migration-u yoxladı və pending migration tapmadı.
- Köhnə production environment-də SMTP host mövcud olmadığı üçün fail-fast
  restart loop aşkarlandı. Natamam mail konfiqurasiyasının API-ni dayandırmaması
  üçün `SMTP_ENABLED=false` edildi; real SMTP credential əlavə olunana qədər
  production mail göndərişi qəsdən bağlıdır.
- App, PostgreSQL və Redis container-ləri healthy vəziyyətə gəldi; public
  `/api/health/live`, `/api/health/ready` və `/docs-json` endpoint-ləri HTTP 200
  qaytardı.

## 2026-08-02 — Randevu və təqvim capability-si

- `scheduling.appointments` saxta `PLANNED` kataloq maddəsindən real native
  provider-backed `BETA` capability-yə keçirildi.
- Application-scoped availability və appointment modelləri, status enum-u və
  `20260802033000_capability_appointments` migration-u əlavə edildi.
- Provider/customer/moderator rol scope-ları, panel binding, IANA timezone,
  `15–240` dəqiqəlik slot və `0–10080` dəqiqəlik ləğv pəncərəsi eligibility
  qaydaları ilə qorundu.
- Availability yaratma/deaktiv etmə, provider siyahısı, rezervasiya, görünən
  randevuların siyahısı və `CONFIRM/CANCEL/COMPLETE/NO_SHOW` lifecycle
  endpoint-ləri Swagger-a əlavə edildi.
- Eyni provayderin availability intervallarının üst-üstə düşməsi, slot
  hizalanması, keçmiş/366 gündən uzaq tarix, özünə rezervasiya və iştirakçı
  overlap halları stabil domen xətaları ilə bloklandı.
- Provider və customer üçün sıralanmış PostgreSQL advisory transaction lock
  tətbiq edildi. Canlı iki-pasiyent concurrency auditində eyni slot üçün dəqiq
  bir `201` qalib və bir `409 APPOINTMENT_TIME_CONFLICT` alındı.
- Runtime manifest audience scope-ları bütün quraşdırma rollarını göstərmək
  əvəzinə yalnız cari istifadəçinin rollarına görə proyeksiya olunur.
- Frontend Funksiya Mərkəzinə provider/customer/moderator rol seçimi,
  timezone/slot/ləğv sazlamaları və real randevu idarəetmə modalı əlavə edildi.
- Capability bağlandığı panelin ana səhifəsində avtomatik runtime widget kimi
  görünür: customer rezervasiya edir, provider təsdiqləyir/tamamlayır,
  iştirakçılar ləğv və siyahı əməliyyatlarını edir.
- Backend capability/publishing Jest yoxlaması `11/11 suite, 29/29 test`, ESLint
  və build uğurludur. OpenAPI auditi `239 operation / 116 schema`, Capability
  Center auditi `27` HTTP addımı, ayrıca appointment auditi `28` HTTP addımı ilə
  uğurla tamamlandı. Frontend ESLint və production build uğurludur.
- Bu mərhələdə production/Azure deployment edilmədi; bütün iş və audit lokaldır.

## 2026-08-02 — Legacy landing identifikatorunun bərpası

- Köhnə dashboard səhifəsinin `landing_home` açarını tutduğu application-larda
  landing yaradılmasının `LANDING_INTERNAL_IDENTIFIER_CONFLICT` ilə dayanması
  aradan qaldırıldı.
- Mövcud istifadəçi səhifəsinin açarı dəyişdirilmir. Landing xidməti qorunan
  namespace daxilində `landing_home_site`, lazım olduqda isə nömrəli alternativ
  açar ayırır.
- Legacy collision üçün regression testi əlavə edildi; LandingService `11/11`
  testi, backend ESLint/build və tam landing API auditi `89` HTTP addımı ilə
  uğurla keçdi.
- Yoxlamalar ayrıca local `3100` audit prosesində aparıldı; production/Azure
  deployment edilmədi və istifadəçinin `3000` portundakı prosesi dayandırılmadı.

## 2026-08-02 — Landing analytics və conversion hesabatı

- Landing üçün privacy-aware gündəlik aggregate modeli və migration əlavə edildi;
  raw IP, user-agent və ziyarətçi identifikatoru saxlanılmır.
- Public runtime yalnız immutable published snapshot-da mövcud səhifə,
  component və action kombinasiyalarını qəbul edir; saxta CTA hadisəsi stabil
  `LANDING_EVENT_INVALID` xətası ilə bloklanır.
- Form müraciəti və `FORM_SUBMISSION` metriyi eyni database transaction-da yazılır;
  brauzer bu metriyi birbaşa artıra bilmir.
- Studio üçün son 30 gün default olmaqla maksimum 366 günlük baxış, CTA,
  müraciət, səhifə və top-action hesabatı endpoint-i əlavə edildi.
- Frontend canlı və hosted landing baxışlarını və CTA kliklərini səssiz şəkildə
  ötürür, preview trafiki hesaba daxil edilmir; Studio-da real analitika modalı
  əlavə edildi və demo məlumat istifadə olunmadı.
- Local migration uğurla tətbiq edildi. Tam backend Jest yoxlaması `49/49 suite,
172/172 test`, backend/frontend ESLint və production build-ləri uğurla keçdi.
- Genişləndirilmiş landing API auditi publish, page-view, saxta və etibarlı CTA,
  form transaction-u və Studio aggregate hesabatı daxil olmaqla `93/93` HTTP
  addımı ilə keçdi; production/Azure deployment edilmədi.

## 2026-08-05 — Commercial Core: Workspace billing və custom domain

- Biznes sərhədi Account → Workspace → canonical Application → landing/panellər →
  publish → domain kimi dəqiqləşdirildi; SaaS abunəsi Workspace-ə bağlandı.
- Platform provider credential-ları Root panelindən idarə olunan, AES-256-GCM ilə
  şifrələnən DB registry-yə keçirildi. Secret API response-da qaytarılmır; adapteri
  olmayan provider aktivləşdirilmir.
- `FREE` və `PRO` sistem planları, entitlement JSON-u, Workspace subscription,
  invoice, idempotent transaction və webhook inbox modelləri/migration-u əlavə
  edildi. Ödənilməmiş upgrade cari aktiv planı vaxtından əvvəl dəyişmir.
- Tam işlək `MANUAL` provider axını quruldu: owner checkout yaradır, Root ödənişi
  təsdiqləyir, invoice `PAID`, subscription `ACTIVE` olur.
- Custom domain üçün claim, birdəfəlik TXT challenge, hash persistence, DNS
  verification cooldown-u, CNAME təlimatı, primary/redirect, suspend/remove və
  platform-domain fallback lifecycle-i quruldu.
- Custom domain entitlement-i Workspace planının `custom_domain.enabled/max`
  dəyərləri ilə bağlandı; Root support bypass-ı saxlanıldı.
- Root frontendə ödəniş inteqrasiyaları, plan redaktəsi, transaction təsdiqi və
  domen nəzarəti mərkəzi; Studio-ya Workspace plan səhifəsi və application domain
  idarəetmə ekranı əlavə edildi.
- Schema boş `smart_back_commercial_test` DB-də bütün `39` migration ilə sıfırdan
  tətbiq olundu və seed uğurla tamamlandı. Commercial Core canlı API auditi `14/14`
  HTTP addımı ilə keçdi; tam backend Jest `51/51 suite, 182/182 test`, TypeScript,
  ESLint və backend/frontend production build uğurludur.
- Studio artıq kodda sabit `MANUAL` provider istifadə etmir: yalnız aktiv və execution
  adapteri quraşdırılmış provider-lər public, secretsiz checkout kataloqundan seçilir.
  Silinmiş custom domain isə partial unique active-hostname qaydası ilə yenidən claim
  edilə bilir. OpenAPI baseline `264 operation / 129 schema` oldu və Commercial Core
  auditi əsas backend MVP runner-inə ayrıca mərhələ kimi daxil edildi.
- Production/Azure deployment edilmədi. İstifadəçinin lokal `.env`, UX audit
  sənədləri və `file-assets.service.ts` iş sahəsi dəyişikliyi commit-ə daxil edilmir.

## 2026-08-05 — Lokal Commercial Core database sinxronizasiyası

- Lokal `smart_back` PostgreSQL bazasında tətbiq olunmamış
  `20260804231226_billing_custom_domains_foundation` migration-u data silinmədən
  `prisma migrate deploy` ilə tətbiq edildi.
- Migration statusu `39/39` və schema aktual olaraq təsdiqləndi; idempotent seed
  Commercial Core plan/provider başlanğıc məlumatlarını lokal bazaya yazdı.
- `DomainMapping.verificationMethod` sütununun bazada mövcudluğu ayrıca yoxlanıldı;
  domain siyahısındakı Prisma `P2022` uyğunsuzluğu aradan qalxdı.

## 2026-08-05 — Vahid cədvəl pagination standartı

- Frontend-də olan bütün altı real HTML cədvəli pagination ilə tamamlandı:
  platform audit jurnalı, hesab təhlükəsizlik audit-i, istifadəçilər,
  commercial transaction-lar, Workspace invoice-ları və generated application
  məlumatları.
- Client-də olan cədvəllər üçün ortaq `TablePagination` komponenti və
  `useTablePagination` hook-u yaradıldı. Nəticə aralığı, səhifə nömrəsi,
  əvvəlki/növbəti keçid və `10/20/50/100` sətir seçimi vahid oldu.
- Pagination mətnləri və accessibility label-ları AZ/EN/RU locale fayllarına
  çıxarıldı; dil dəyişəndə cədvəl naviqasiyası da lokallaşır.
- Platform istifadəçiləri cədvəli server cursor pagination-u ilə saxlanıldı;
  filter, axtarış, silinmişlər rejimi və səhifə ölçüsü dəyişəndə cursor
  tarixçəsi təmizlənir.
- Runtime məlumat cədvəlinin mövcud server pagination-u preview və live
  rejimlərinin ikisində də görünən edildi; total qeyd və cari səhifə
  göstəricisi əlavə olundu.
- Canlı brauzer yoxlamasında audit cədvəlinin `20` sətirlik ilk səhifədən
  `2/5` səhifəsinə keçidi və istifadəçilər cədvəlinin cursor vəziyyəti
  təsdiqləndi. Frontend ESLint və production build uğurla keçdi.
- Production/Azure deployment edilmədi. İstifadəçinin lokal `.env`, UX audit
  sənədləri və backend `file-assets.service.ts` dəyişikliyi toxunulmaz saxlanıldı.
# 2026-08-07 — Root control center continuation

- Root task inventory was rechecked against the running codebase. The following
  surfaces are already backed by real APIs rather than visual placeholders:
  permission-aware Workspace → Studio access, profile avatar file upload,
  published-site catalogue and domain links, Root plan/provider management,
  capability governance, notification templates/live delivery/email channel,
  and category-based recycle bin restoration.
- Platform audit has been expanded from a recent-event list to a searchable
  operational journal. Root can now filter every recorded platform entity by
  resource/table, exact resource id, status, action, actor text, date range,
  and sort by date/action/resource/status. Audit results now include the linked
  application metadata for future Root drill-down surfaces.
- Frontend Root audit screen now exposes the advanced search, resource/id and
  sorting controls; client pagination remains available for the returned rows.
- Deployment remains deliberately pending until this branch is committed and
  pushed. The current workstation has no configured SSH identity for the Azure
  VM, so production deployment must use the existing server connection or an
  SSH key supplied by the account owner; no production secret or VM state was
  guessed or changed.

# 2026-08-06 — SmartWeb public landing and Root content management

- `nexusai-1.0.0` local reference was converted into a dedicated SmartWeb public
  landing experience. Its dark visual language, navigation, hero composition,
  product mockup, trust metrics, feature/workflow/pricing/testimonial/FAQ/CTA
  sections and responsive behavior were adapted to real SmartWeb routes.
- Public marketing content is now stored in the database through the singleton
  `PlatformMarketingPage` model. A Prisma migration, public read endpoint and
  Root-protected read/update endpoints were added with optimistic revision
  conflict protection and platform audit logging.
- The Root panel gained a structured multilingual landing editor for AZ/EN/RU,
  repeatable section item ordering, publish status, SEO fields and direct live
  preview access. Landing content changes no longer require source-code edits.
- Public and Root API flows were verified against the running backend, the
  migration was applied locally, Prisma Client generation passed and the
  frontend production build passed.
- Chrome visual QA covered reference/implementation desktop comparison, mobile
  layout, mobile menu and FAQ interaction. Horizontal overflow and hero/workflow
  proportion issues were corrected; `smart-front/design-qa.md` records the
  evidence and final result.

## 2026-08-06 — Landing UTF-8 and readability correction

- The first Root save had persisted the platform marketing JSON through a lossy
  Windows shell encoding path. The public response therefore contained `?` and
  Unicode replacement characters instead of Azerbaijani letters. The marketing
  service now detects this irreversible marker and restores the versioned UTF-8
  baseline once without touching later valid Root edits.
- Public landing typography was rebalanced for presentation readability:
  Azerbaijani-capable Manrope body text, Space Grotesk display headings, larger
  navigation/card/footer copy and stronger contrast were applied.
- The CSS-drawn brand glyph was replaced with a real icon-library mark. Feature,
  integration and dashboard icons now have larger bounds and clearer strokes.
- Desktop, feature-grid and mobile Chrome captures were regenerated. Browser
  checks confirm correct `ə, ı, ş, ç, ö, ü, ₼` rendering, visible SVG icons and
  zero horizontal overflow.

## 2026-08-08 — Platform sayt kataloqunun Root sərhədi

- `GET /api/{lang}/platform/dashboard/sites` platform-wide məlumat qaytardığı üçün `@RootOnly()`
  ilə qorundu.
- Swagger təsviri endpoint-in bütün yayımlanmış saytları göstərdiyini və yalnız Root üçün olduğunu
  açıq bildirəcək şəkildə yeniləndi.
- Backend build uğurla tamamlandı.

## 2026-08-08 — Production public-site URL fallback

- Production frontend public hostda işləyərkən bazadakı development `.localhost` platform mapping-ləri
  artıq public URL kimi qaytarılmır.
- `buildApplicationSiteUrl` real custom domeni qoruyur, local platform mapping üçün isə
  `APP_FRONTEND_URL/app/{applicationId}/site` runtime ünvanını yaradır.
- Platform sayt kataloqu və application invitation origin hesablaması eyni host təhlükəsizliyi
  qaydasına uyğunlaşdırıldı.
- URL util testləri 9/9, backend build uğurludur.
