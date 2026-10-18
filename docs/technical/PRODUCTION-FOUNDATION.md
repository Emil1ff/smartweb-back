# Production foundation

Bu sənəd backend prosesinin production-da yaşaması, hazır olması, event çatdırması və köhnə məlumatın təmizlənməsi kontraktını müəyyən edir.

## Health probe-ları

- `GET /api/health/live` yalnız Node/Nest prosesinin cavab verdiyini göstərir və xarici dependency yoxlamır.
- `GET /api/health/ready` PostgreSQL üçün `SELECT 1`, Redis üçün `PING` işlədərək yalnız hər ikisi hazır olduqda `200` qaytarır.
- Dependency problemi olduqda readiness `503 SYSTEM_NOT_READY` qaytarır. Cavabda yalnız dependency adı, status və latency olur; credential və daxili xəta mətni verilmir.
- `docker-compose.prod.yml` app container-i üçün readiness healthcheck istifadə edir. Nginx yalnız app healthy olduqdan sonra başlayır.

## Durable outbox

`OutboxEvent` event-i business transaction daxilində yaranır. Publisher aşağıdakı state machine-i tətbiq edir:

```text
pending/available
  -> atomik claim (FOR UPDATE SKIP LOCKED)
  -> WebSocket publish
  -> publishedAt + attempts increment + lock release

publish xətası
  -> lock release + lastError
  -> exponential retry
  -> OUTBOX_MAX_ATTEMPTS keçdikdə deadLetteredAt
```

- Birdən çox backend instansı eyni pending event-i eyni anda claim edə bilməz.
- Ölmüş instansın lock-u `OUTBOX_LOCK_TIMEOUT_MS` sonra geri alınır.
- Çatdırılma semantikası `at-least-once`-dır. Consumer stabil event `id` əsasında deduplication etməlidir.
- Gateway bootstrap edilməyibsə event ack edilmir və retry olunur.
- `availableAt` gələcək vaxtlı event və backoff üçün istifadə edilir.

## Retention

`DataRetentionService` startup-dan sonra və `RETENTION_INTERVAL_MS` intervalı ilə işləyir. PostgreSQL advisory transaction lock eyni anda yalnız bir instansın cleanup etməsinə icazə verir.

Təmizlənən məlumatlar:

- işlənmiş, supersede/revoke edilmiş və köhnəlmiş auth token-ləri və sessiyalar;
- vaxtı bitmiş blacklist token-ləri;
- köhnə preview token-ləri;
- vaxtı keçmiş və ya terminal vəziyyətdə olan workspace/application invitation-ları;
- publish/dead-letter olunmuş köhnə outbox event-ləri;
- retention müddətini keçmiş login history və audit log-ları;
- `RETENTION_EMAIL_DELIVERY_DAYS` müddətini keçmiş privacy-minimized e-poçt
  delivery ledger-i;
- `RETENTION_EMAIL_EVENT_DAYS` müddətini keçmiş normalized provider webhook
  event-ləri;
- artıq reference-i olmayan soft-deleted file metadata-sı.

Aktiv və müddəti bitməmiş auth/session/invitation məlumatı cleanup predicate-inə
düşmür. Privacy ledger-i olan `EmailDelivery` və `EmailDeliveryEvent` isə
statusdan asılı olmayaraq son yenilənmə/qəbul vaxtına görə ayrıca bounded
retention tətbiq edir; queue retry pəncərələri bu müddətlərdən xeyli qısadır.
Müddətlər `.env.example` və `.env.production.example` daxilində ayrıca idarə
edilir.

E-poçt ledger-i raw recipient/body saxlamır; HMAC key rotation və delivery/event
retention pəncərələrinin birgə əməliyyat qaydası
[EMAIL-DELIVERY.md](EMAIL-DELIVERY.md)-dədir. Historical hash açarı yalnız həmin
versiyanı daşıyan bütün delivery və event sətrləri retention-dan çıxdıqdan sonra
silinə bilər.

## Audit

```powershell
$env:RETENTION_AUDIT_DATABASE_URL='postgresql://postgres:1234@127.0.0.1:5433/smart_back_audit'
npm run audit:production-foundation
```

Retention audit yalnız əsas `DATABASE_URL`-dən fərqli və database adında `audit` sözü olan URL qəbul edir. Audit bazası əvvəlcədən bütün Prisma migration-ları ilə hazırlanmalıdır. Bu qoruma developer və production məlumatının audit zamanı silinməsinin qarşısını alır.

Audit sübut edir:

- live və ready probe-ları;
- PostgreSQL və Redis readiness;
- stale outbox lock recovery;
- future event-in vaxtından əvvəl publish edilməməsi;
- claim/ack attempts invariantı;
- hər retention kateqoriyasında stale record-un silinməsi və active record-un saxlanması.

Production compose strukturunu real secret faylı yaratmadan yoxlamaq üçün:

```powershell
$env:ENV_FILE='.env.production.example'
docker compose -f docker-compose.prod.yml config --quiet
```
