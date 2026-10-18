# Application access sistemi

## İki ayrı seçim

```text
Visibility: PUBLIC | PRIVATE
Access mode: SIMPLE | RBAC
```

Public application login olmadan oxuna bilər, amma mutation ayrıca authentication/policy tələb edə bilər. Private application üçün aktiv application membership lazımdır.

## Registration mode

```text
CLOSED       → yalnız admin yaradır
INVITE_ONLY  → etibarlı invite ilə qeydiyyat
PUBLIC       → açıq qeydiyyat + verification/rate limit
```

Application öz login/register görünüşünü konfiqurasiya edir, credential və session mərkəzi IAM tərəfindən idarə olunur.
Public registration info brand adı, slug və dili aktiv immutable release-dən
qaytarır; publish-dən sonrakı draft metadata dəyişiklikləri növbəti publish-ə qədər
login/register səthinə çıxmır. `registrationMode` və registration role isə təhlükəsiz
immediate revoke üçün canlı application state-dən yoxlanılır.

Public self-registration yalnız publish olunmuş və aktiv application üçün açılır. Yeni platform account-u ilə
qeydiyyatda application membership `PENDING_VERIFICATION` yaranır və email təsdiqinə qədər runtime girişi
almır. Email confirm activation-dan əvvəl membership, application və workspace row-larını lock edir;
workspace/application silinibsə, application aktiv deyilsə, registration artıq `PUBLIC` deyilsə, cari
published version yoxdursa və ya RBAC registration rolları artıq uyğun deyilsə membership aktivləşdirilmir.
Belə membership `SUSPENDED` qalır, soft-delete edilmir və səbəb audit/outbox-a yazılır; buna görə owner onu
idarəetmə səthində görüb yalnız explicit qərarla bərpa edə bilər. Artıq təsdiqlənmiş platform istifadəçisi
login etdikdən sonra birbaşa self-join edə bilər. Əvvəl admin tərəfindən suspend/remove edilmiş membership
public endpoint vasitəsilə reaktivasiya edilmir.

## SIMPLE mode

Custom role/permission UI yoxdur:

```text
APPLICATION_OWNER → application idarəsi
APPLICATION_USER  → published application istifadəsi
```

Bu daxili təhlükəsizlik statusları istifadəçinin custom RBAC-si deyil. Member Settings-in application hissəsini və builder-i idarə edə bilməz.

## RBAC mode

Application öz scope-u daxilində rol və permission yaradır:

```text
applicationId + permissionCode = unique identity
```

Model yaradıldıqda təklif olunan permission-lar:

```text
Customers.View
Customers.Create
Customers.Update
Customers.Delete
Customers.Export
```

Custom action-lar mümkündür:

```text
Orders.Approve
Orders.Refund
Orders.AssignCourier
```

Application Owner virtual `application:*` səlahiyyətinə sahibdir. Bu səlahiyyət başqa application-a keçmir.

Runtime UI Application Owner statusunu `Site Root` kimi təqdim edir. Application creator atomik ilk Site Root
olur. Bu reserved role custom role ilə təqlid edilmir; son aktiv owner silinə/suspend edilə bilməz. Runtime
application Settings yalnız Site Root üçün görünür və server-side owner policy ilə qorunur.

## Access mərhələləri

```text
Application access
  → Panel access
  → Page access
  → Component/action access
  → Record-level scope
  → Field-level restriction (future/advanced)
```

Backend bütün mutation və data query-də qərarı təkrar yoxlayır.

## Record scope

MVP:

```text
ALL
OWN
ASSIGNED
```

Sonrakı mərhələ:

```text
TEAM
CUSTOM_FILTER
```

Məsələn `Orders.View + OWN` yalnız `ownerId=currentUser.id` record-larını query edir. Scope frontend filter-i kimi silinə bilməz.

Model ownership fallback-i, role grant override-u, çoxrollu union qaydası və
principal assignment endpoint-i tam şəkildə
[`ROLE-RECORD-SCOPES.md`](./ROLE-RECORD-SCOPES.md) sənədində müəyyən edilib.

## SIMPLE → RBAC keçidi

Keçid avtomatik mapping edir:

```text
Owner → Application Owner
User  → Default User role
```

RBAC → SIMPLE keçidi impact preview, explicit confirmation, recent authentication və audit tələb edir.
Mövcud permission, role və assignment məlumatı silinmir; sonradan RBAC-a idempotent qayıdış üçün saxlanılır.
Permission əsaslı draft və ya published UI policy qaldıqda SIMPLE keçidi fail-closed bloklanır. Policy-lər
təmizlənib yeni clean version publish edildikdən sonra keçid açılır.

## Membership və invitation

- Eyni user/application üçün bir membership.
- Membership bir neçə application role ala bilər.
- Invite token 256-bit random secret-dir; yalnız SHA-256 hash/purpose/expiry bazada saxlanır, raw token create response-da bir dəfə qaytarılır.
- Invite yalnız giriş etmiş və e-poçtu dəvətdəki ünvanla eyni olan user tərəfindən qəbul edilir; replay, revoke, expiry və superseded token bloklanır. Membership reaktivasiya ediləndə köhnə role assignment-ları silinir.
- Application creator atomik OWNER membership alır; son aktiv owner paralel əməliyyatlarda belə suspend və ya silinə bilməz.
- Membership disable olunanda bütün application session/access dərhal bloklanır.
- Application user builder membership qazanmır.
- Application-scoped user export/delete privacy və retention siyasətinə tabedir.

Hazırkı implementasiya member list, suspend/reactivate, soft remove, invitation create/list/revoke/accept,
public self-registration və verified-user self-join, application member profile/preferences, owner-only
application settings, application-scoped notification və append-only audit,
permission catalog, app role CRUD, role-permission replacement, membership multi-role assignment, model
record CRUD, published panel/page/component/action runtime enforcement və SIMPLE ↔ RBAC təhlükəsiz
migration axınlarını əhatə edir. Public anonymous read runtime, export runtime və
invitation mail adapteri ayrıca mərhələlərdir.

UI access policy kontraktı:

```json
{
  "permissionCodes": ["product.View", "product.Export"],
  "match": "ALL"
}
```

`match` `ALL` və ya `ANY` ola bilər. Boş/null policy application membership-dən sonra əlavə məhdudiyyət
qoymur. Permission əsaslı policy yalnız RBAC mode-da publish olunur. Panel və page deny olduqda resource
existence sızmaması üçün `404`, component və typed action deny olduqda isə filtr olunmuş runtime payload
qaytarılır. Owner/root virtual bypass-a malikdir; mutation action-ları ayrıca record permission/scope
yoxlamasından yenə keçir.
