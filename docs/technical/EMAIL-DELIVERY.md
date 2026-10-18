# Transactional e-poçt və Resend runbook-u

SmartWeb production transactional e-poçtları üçün əsas və dəstəklənən yol kimi
Resend Email API-dən istifadə edir. SMTP yalnız legacy inteqrasiya və kontrollu
lokal development üçündür. Şəxsi Gmail hesabı, app password və ya Chrome-da
interaktiv login production mail transport-u deyil.

Azure release backup-u, no-old-binary migration pəncərəsi, HTTPS preflight və
post-deploy health yoxlaması üçün [AZURE-DEPLOYMENT.md](AZURE-DEPLOYMENT.md)-ni
də birlikdə izləyin.

Eyni anda yalnız bir inteqrasiya `MAIL_DELIVERY` slot-una sahib ola bilər. Hər
logical delivery ilk seçilmiş provider-ə pin olunur; retry zamanı sistem başqa
provider-ə səssiz keçmir.

## Production rollout

1. Production üçün ayrıca, təsadüfi 32-byte/64-hex
   `EMAIL_DELIVERY_HASH_KEY` yaradın. Açarı secret manager-də saxlayın; source
   control-a, log-a, xəta mətninə və ya API cavabına yazmayın.
2. Migration-ları app dayandırılmış halda tətbiq edin. `20261018180000`,
   `20261018190000` və `20261018194000` e-poçt migration-larını, aradakı tam
   migration chain-i də daxil olmaqla, bir no-old-binary deploy pəncərəsində
   tamamlayın. Bu, intermediate schema zamanı `hashVersion=0` delivery sətri
   yarada bilən köhnə binary-nin işləməsinin qarşısını alır. `hashVersion=0`
   keyed HMAC kimi qəbul edilmir və avtomatik çevrilmir.
3. Resend-də öz göndərən domeninizi əlavə edin, verilən SPF və DKIM DNS
   qeydlərini yayımlayın və domain verification tamamlanana qədər production-a
   keçməyin. DMARC da tövsiyə olunur. `onboarding@resend.dev` yalnız sınaq
   üçündür və production sender kimi qəbul edilmir.
4. Məhdud səlahiyyətli Resend API key yaradın.
5. Resend webhook URL-i kimi tam public HTTPS ünvanını daxil edin:
   `https://API_DOMAIN/api/webhooks/email/resend`. `localhost`, yalnız relative
   path və HTTP production üçün uyğun deyil. Bu event-lərin hamısına abunə olun:
   `email.sent`, `email.delivery_delayed`, `email.delivered`, `email.bounced`,
   `email.complained`, `email.suppressed`, `email.failed`.
6. Root panelində **Platform > Integrations > Resend** bölməsinə `From`, istəyə
   görə `Reply-To`, API key və webhook signing secret daxil edib saxlayın.
7. Operatorun açıq seçdiyi ünvana **Real test e-poçtu göndər** ilə yoxlama
   aparın. API acceptance inbox delivery zəmanəti deyil; son nəticə signed
   webhook lifecycle-i ilə təsdiqlənir.
8. Resend-i aktiv edin. Aktivləşdirmə son material save-dən sonra uğurlu real
   delivery test və webhook secret tələb edir; əvvəlki mail provider-i eyni
   transaction daxilində deaktiv olunur.

Aktiv Resend konfiqurasiyasında API key, webhook secret, `From` və ya `Reply-To`
kimi material dəyişiklik provider-i avtomatik deaktiv edir, inteqrasiyanın
`configurationVersion` dəyərini artırır və əvvəlki validation-u etibarsız sayır.
Yeni real testdən sonra provider-i yenidən aktivləşdirin. Webhook secret
rotasiyası zamanı əvvəlki secret şifrəli formada ən çox 24 saatlıq overlap üçün
qəbul edilir.

Resend API key və webhook secret yalnız `credentials` payload-u ilə qəbul edilir,
platform master key-i ilə şifrələnir və API-dən geri qaytarılmır. Onları
`publicConfig`, source control və log-lara yazmayın.

## Delivery identity və hash açarının rotasiyası

- Queue producer-i hər yeni logical e-poçta stabil UUID v4 Bull `jobId` verir.
  Bull retry-ləri həmin ID-ni saxlayır; worker ledger idempotency key-i kimi
  `auth-mail:<jobId>` istifadə edir. Eyni biznes e-poçtunu retry etmək üçün yeni
  təsadüfi job yaratmaq olmaz.
- Ledger recipient və semantic payload-u açıq saxlamır. Recipient və
  `messageType + to + subject + text + html` identity-ləri məqsəd ayrılmış
  HMAC-SHA256 ilə hesablanır. `From`, `Reply-To` və provider seçimi semantic
  identity-yə daxil deyil.
- `EMAIL_DELIVERY_HASH_KEY_VERSION` yeni sətrlər üçün aktiv versiyadır; bütün
  hash versiyaları `1..2147483647` aralığında müsbət Int32 olmalıdır.
  `EMAIL_DELIVERY_HASH_PREVIOUS_KEYS` əvvəlki versiyaları onların 64-hex
  açarlarına bağlayan birsətirli JSON object-dir. Keyring-dəki hər versiya cari
  versiyadan mütləq kiçik olmalıdır; cari və ya gələcək versiya qəbul edilmir.

Məsələn, v1-dən v2-yə rotation zamanı yeni 64-hex açarı aktiv edin və köhnə
açarı historical keyring-də saxlayın:

```env
EMAIL_DELIVERY_HASH_KEY=REPLACE_WITH_NEW_RANDOM_64_HEX
EMAIL_DELIVERY_HASH_KEY_VERSION=2
EMAIL_DELIVERY_HASH_PREVIOUS_KEYS={"1":"REPLACE_WITH_PREVIOUS_RANDOM_64_HEX"}
```

Köhnə açarı yalnız həmin `hashVersion`-ı daşıyan delivery və event sətrləri
retention-dan çıxdıqdan sonra silin. Mövcud sətrin historical açarı yoxdursa
semantic preflight və webhook reconciliation fail-closed dayanır; sistem yeni
hash uydurmur və maili yenidən göndərmir. `EMAIL_DELIVERY_HASH_KEY` və historical
açarlar heç vaxt loglanmamalıdır.

## Delivery state machine və retry kontraktı

```text
provider-independent preflight
        ↓
PENDING + 5 dəqiqəlik DB lease
        ↓  yalnız uğurlu CAS markDispatchStarted
DISPATCHING
        ├─ provider qəbul edir ───────────────→ ACCEPTED → lifecycle statusları
        ├─ təhlükəsiz, qəti retryable rejection → PENDING
        ├─ credential/config rejection ───────→ BLOCKED
        ├─ permanent rejection ───────────────→ FAILED
        └─ nəticəsi məlum olmayan dispatch ───→ provider qaydasına görə retry/UNCERTAIN
```

- Hər send əvvəlcə cari provider konfiqurasiyasını resolve etmədən
  provider-independent ledger preflight edir. Eyni logical key-in semantic
  payload-u uyğun gəlmirsə fail-closed dayanır. Artıq qəbul edilmiş və ya
  lifecycle statusuna çatmış delivery cari provider deaktiv və ya dəyişmiş olsa
  belə yenidən network send edilmədən tamamlanmış attempt kimi qaytarılır.
- Yeni delivery `PENDING` vəziyyətində database `CURRENT_TIMESTAMP` əsasında
  beş dəqiqəlik UUID lease alır. Paralel worker eyni maili göndərmir. Yalnız
  lease sahibi compare-and-set ilə `DISPATCHING` vəziyyətinə keçəndən sonra
  network/provider çağırışına icazə verilir.
- İlk attempt provider və material `configurationVersion` dəyərini ledger-ə
  pin edir. `PENDING` və `DISPATCHING` delivery başqa provider-ə və ya başqa
  konfiqurasiya versiyasına səssiz keçirilmir.
- SMTP remote idempotency təmin etmir. Dispatch başladıqdan sonra timeout,
  connection reset və ya cavabı bilinməyən başqa xəta yaranarsa delivery
  `UNCERTAIN` olur, Bull auto-retry ilə yenidən göndərilmir və operatorun manual
  araşdırmasını tələb edir.
- Resend provider idempotency key-ni 24 saat saxlayır. SmartWeb clock skew və
  sərhəd riskini azaltmaq üçün yalnız dispatch başlanandan sonrakı konservativ
  23 saatlıq pəncərədə eyni provider key ilə ambiguous retry edir. Pəncərə
  bitəndə delivery `UNCERTAIN` olur və avtomatik resend edilmir.
- Credential, sender, domain və başqa material konfiqurasiya xətası `BLOCKED`
  olur. Job yalnız queue-nun səkkiz attempt büdcəsi daxilində retry gözləyir;
  eyni versiya network send-i yenidən başlamır. Delivery-ni reclaim etmək üçün
  operator material konfiqurasiyanı düzəltməli və `configurationVersion`
  dəyərini monoton artırmalıdır. Büdcə bitibsə 7 günlük retained failed job
  araşdırıldıqdan sonra eyni logical job replay edilməlidir.
- `FAILED` qəti permanent nəticədir. `UNCERTAIN` və `FAILED` üçün yeni logical
  job yaradıb kor-koranə resend etmək duplicate mail yarada bilər.

## BullMQ retry və retention siyasəti

- Auth mail job-ları ümumilikdə `8` attempt istifadə edir.
- Exponential backoff `5` saniyədən başlayır: retry gözləmələri təxminən
  `5s, 10s, 20s, 40s, 80s, 160s, 320s` olur. Bu, config və qısa provider
  nasazlıqları üçün təxminən 10 dəqiqə 35 saniyəlik bounded pəncərədir; sonsuz
  retry deyil.
- Failed job-lar operator replay/araşdırması üçün ən çox 7 gün və ya 5,000 job,
  completed job-lar ən çox 1 gün və ya 1,000 job saxlanır. BullMQ cleanup
  best-effort-dur və yeni tamamlanma/failure zamanı tətbiq olunur.
- Queue payload-u worker sərhədində runtime validate edilir. Naməlum job tipi,
  əlavə/yanlış field, header control character, səhv URL və ya tarix provider-ə
  çatmadan unrecoverable kimi rədd olunur.
- Verification, reset, application invitation və workspace invitation job-u
  delivery üçün one-time URL daşıyır. Bu URL audit log, domain outbox, delivery
  ledger-in açıq sahələri və strukturlaşdırılmış log-lara yazılmır. Redis/auth-mail
  queue access-i yalnız tətbiq və operatorlarla məhdudlaşdırılmalıdır; payload
  completed üçün ən çox 1 gün, failed/replay araşdırması üçün ən çox 7 gün
  bounded retention qaydasına tabedir və linkin öz expiry-si yenə serverdə
  authoritative yoxlanır.

## Webhook və lifecycle kontraktı

- Provider-in `ACCEPTED` cavabı inbox delivery demək deyil. Son status yalnız
  imzası doğrulanmış Resend lifecycle event-lərindən alınır: `SENT`, `DELAYED`,
  `DELIVERED`, `BOUNCED`, `COMPLAINED`, `SUPPRESSED` və `FAILED`.
- `svix-id`, `svix-timestamp` və `svix-signature` exact raw request bytes
  üzərindən yoxlanır. Body yalnız verification-dan sonra parse və persist
  edilir; imzasız və ya səhv imzalı request fail-closed rədd olunur.
- Tanınan lifecycle event-i `data.email_id` olmadan qəbul edilmir. Event-lər
  provider event ID üzrə idempotentdir; eyni ID fərqli HMAC payload hash ilə
  gələrsə conflict kimi rədd olunur.
- Webhook API response-dan əvvəl gələrsə event unresolved saxlanır və
  `providerMessageId` ledger-ə bağlananda eyni transaction/advisory-lock kritik
  bölməsində yenidən tətbiq edilir.
- Lifecycle compare-and-set həm icazəli status keçidini, həm provider event-in
  `occurredAt` vaxtını yoxlayır. Gecikmiş və ya paralel event daha yeni/terminal
  statusu geriyə çevirə bilməz.

## Əməliyyat və data retention

- `RETENTION_EMAIL_DELIVERY_DAYS` delivery ledger üçün default `90` gündür.
- `RETENTION_EMAIL_EVENT_DAYS` webhook event ledger üçün default `180` gündür.
- `EmailDelivery.lastErrorCode`, job error-ları və strukturlaşdırılmış log-lar
  secret, recipient, subject və body saxlamayan təhlükəsiz kodlardan ibarət
  olmalıdır.
- `UNCERTAIN` sətrləri provider dashboard/log-u, recipient nəticəsi və uyğun
  lifecycle event-ləri ilə manual araşdırılmadan replay edilməməlidir.
- Provider dəyişərkən mövcud `PENDING`, `DISPATCHING`, `BLOCKED`, `UNCERTAIN` və
  `FAILED` biznes hadisəsini yeni job-la kor-koranə göndərməyin.

## Lokal development və environment SMTP

Resend draft konfiqurasiyasını hazırlamaq mövcud environment SMTP-ni dayandırmır.
Resend və ya DB-backed SMTP bir dəfə aktiv/deaktiv/error vəziyyətinə keçdikdən
sonra environment SMTP fallback bloklanır. Mailtrap Sandbox yalnız lokal capture,
Gmail SMTP isə yalnız kontrollu lokal delivery testi üçündür; hər ikisi production
Resend axınının əvəzi deyil.

Environment-backed SMTP host, port, TLS, username/password və ya `From` kimi
material dəyər dəyişəndə `SMTP_CONFIGURATION_VERSION` rəqəmini monoton artırın.
Eyni rəqəmi yeni config üçün təkrar istifadə etməyin və secret-dən
hash/fingerprint yaratmayın. Yalnız daha yüksək versiya həmin əvvəlki config-də
`BLOCKED` olmuş delivery-ni bounded queue attempt-i daxilində reclaim edə bilər.
