# Google OAuth və lokal Gmail SMTP quraşdırılması

Bu sənəd local development üçün real Google login və Gmail inbox-a real auth
məktubu göndərilməsini tamamlayır. Gmail SMTP legacy/lokal test yoludur;
production transactional mail üçün [Resend runbook-u](EMAIL-DELIVERY.md) əsas
kontraktdır. Chrome-da Google hesabına interaktiv giriş etmək backend üçün
production mail transport-u yaratmır. Secret-lər repoya yazılmır və yalnız
lokal `.env` fayllarında saxlanılır.

## 1. Google OAuth — istifadəçinin etməli olduğu hissə

### Google Cloud Console

1. Google Cloud Console-da layihə yaradın və **Google Auth Platform** bölməsinə keçin.
2. **Branding** bölməsində app name `SmartWeb`, support email və developer email seçin.
3. **Audience** üçün development zamanı `External` + `Testing` seçin və giriş edəcək Gmail
   hesablarını **Test users** siyahısına əlavə edin.
4. **Clients → Create Client → Web application** seçin.
5. Local development üçün aşağıdakı dəyərləri eynilə əlavə edin:

   - Authorized JavaScript origin: `http://localhost:3001`
   - Authorized redirect URI: `http://localhost:3000/api/az/auth/google/callback`

Redirect URI-də protocol, host, port, path və trailing slash tam eyni olmalıdır.

### Backend `.env`

```env
APP_FRONTEND_URL=http://localhost:3001
GOOGLE_OAUTH_ENABLED=true
GOOGLE_CLIENT_ID=GOOGLE_CONSOLE_CLIENT_ID
GOOGLE_CLIENT_SECRET=GOOGLE_CONSOLE_CLIENT_SECRET
GOOGLE_CALLBACK_URL=http://localhost:3000/api/az/auth/google/callback
GOOGLE_OAUTH_STATE_TTL_SECONDS=600
GOOGLE_OAUTH_HANDOFF_TTL_SECONDS=60
```

### Frontend `.env`

```env
VITE_API_URL=/api
VITE_GOOGLE_OAUTH_ENABLED=true
```

Hər iki serveri restart edin. Sonra backend-də təhlükəsiz konfiqurasiya yoxlamasını başladın:

```bash
npm run check:integrations -- --google
```

Bu komanda secret-i göstərmir. Google-a çıxışı, callback formatını və env contract-ını yoxlayır.
Real login testi frontend-də **Google ilə davam et** düyməsi ilə tamamlanır.

### Production məhdudiyyəti

Google OAuth production callback üçün public IP və adi HTTP qəbul etmir. Öz domaininiz və HTTPS
lazımdır, məsələn:

```env
APP_FRONTEND_URL=https://app.example.com
GOOGLE_CALLBACK_URL=https://api.example.com/api/az/auth/google/callback
```

Production-da home page, privacy policy və istifadə edilən domainlərin Google tərəfdə
verification-u tələb oluna bilər.

## 2. Gmail SMTP — yalnız lokal development

Mailtrap Sandbox real Gmail inbox-a məktub göndərmir; məktubu yalnız Mailtrap inbox-da tutur.
Development üçün real Gmail delivery lazım olduqda aşağıdakı addımları edin.

1. Göndərən Google hesabında **2-Step Verification** aktiv edin.
2. Google Account → Security → **App passwords** bölməsində `SmartWeb SMTP` adlı app password
   yaradın.
3. Verilən 16 simvolluq app password-u boşluqsuz götürün. Adi Gmail şifrəsini istifadə etməyin.
4. `smart-back/.env` içində Mailtrap dəyərlərini aşağıdakılarla əvəz edin:

```env
SMTP_ENABLED=true
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_REQUIRE_TLS=true
SMTP_VERIFY_ON_START=true
SMTP_CONFIGURATION_VERSION=1
SMTP_USER=YOUR_GMAIL_ADDRESS
SMTP_PASSWORD=YOUR_16_CHARACTER_APP_PASSWORD
SMTP_FROM=SmartWeb <YOUR_GMAIL_ADDRESS>
```

## Provider xətası zamanı davranış

- `SMTP_VERIFY_ON_START=true` connection/auth yoxlamasını startup zamanı aparır.
- Host, port, TLS, sender və ya credential material şəkildə dəyişəndə
  `SMTP_CONFIGURATION_VERSION` rəqəmini monoton artırın. Eyni rəqəmi yeni config
  üçün təkrar istifadə etməyin; yalnız daha yüksək versiya əvvəlki config-də
  `BLOCKED` olmuş delivery-ni reclaim edə bilər.
- Provider quota, müvəqqəti şəbəkə və ya auth xətası backend HTTP/WebSocket prosesini dayandırmır; strukturlaşdırılmış `SMTP_STARTUP_VERIFY_FAILED` log-u yazılır.
- Hər yeni logical e-poçt stabil UUID v4 Bull `jobId` alır; retry-lər həmin
  ID-ni və `auth-mail:<jobId>` ledger identity-sini saxlayır.
- Faktiki mail job-u qəti və təhlükəsiz retryable xətayla uğursuz olduqda
  `SMTP_SEND_FAILED` log-u yazılır və xəta BullMQ-ya qaytarılır. Auth mail
  job-ları ümumilikdə 8 attempt edir; exponential backoff 5 saniyədən başlayır
  və queue təxminən 10 dəqiqə 35 saniyəlik bounded retry pəncərəsi yaradır.
- Konfiqurasiya xətası `BLOCKED` olur və yalnız həmin bounded queue büdcəsi
  daxilində gözləyir. Düzəlişdən sonra `SMTP_CONFIGURATION_VERSION` artırılmasa
  provider call yenidən başlamır. Failed Bull job-ları operator araşdırması və
  replay üçün 7 gün/5,000 job həddinədək saxlanır.
- SMTP provider çağırışından əvvəl delivery `PENDING` lease-dən
  `DISPATCHING`-ə compare-and-set ilə keçir. Dispatch-dən sonra timeout,
  connection reset və ya nəticəsi məlum olmayan başqa xəta `UNCERTAIN` olur;
  SMTP remote idempotency vermədiyi üçün bu delivery auto-resend edilmir və
  manual yoxlama tələb edir.
- `535 ... email limit is reached` credential xətası deyil; Mailtrap plan limitidir. Mailtrap planını yeniləmək, yeni sandbox istifadə etmək və ya Gmail SMTP-yə keçmək lazımdır.
- Mail funksiyasını müvəqqəti söndürmək üçün `SMTP_ENABLED=false` yazın. `SMTP_HOST` qalsa belə explicit `false` üstün tutulur.

SMTP bağlantısını və login-i yoxlayın:

```bash
npm run check:integrations -- --smtp
```

Real test məktubunu inbox-a göndərin:

```bash
npm run check:integrations -- --smtp --send-to=RECEIVER@gmail.com
```

Sonra backend-i restart edin və register edilmiş, təsdiqlənməmiş istifadəçi üçün
`POST /api/az/auth/verify-email/request` çağırın. Forgot password da eyni mail queue və SMTP
transport-dan istifadə edir.

App passwords görünmürsə səbəb adətən Workspace administrator məhdudiyyəti, Advanced
Protection və ya yalnız security-key ilə qurulmuş 2FA-dır. Belə halda şəxsi Gmail hesabı və ya
transactional email provider istifadə edin.

Production-da şəxsi Gmail, Chrome session və app password istifadə etməyin.
SmartWeb-in production yolu verified custom domain, SPF/DKIM, full public HTTPS
`/api/webhooks/email/resend` endpoint-i, signed webhook və delivery ledger ilə
Resend-dir; quraşdırma üçün
[Transactional e-poçt və Resend runbook-u](EMAIL-DELIVERY.md)-nu izləyin.

## Rəsmi mənbələr

- Google OAuth web-server flow: https://developers.google.com/identity/protocols/oauth2/web-server
- Google OAuth production policy: https://developers.google.com/identity/protocols/oauth2/policies
- Gmail app passwords: https://support.google.com/mail/answer/185833
