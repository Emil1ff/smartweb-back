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

## SIMPLE → RBAC keçidi

Keçid avtomatik mapping edir:

```text
Owner → Application Owner
User  → Default User role
```

RBAC → SIMPLE keçidi permission itirə biləcəyi üçün impact preview, explicit confirmation və audit tələb edir. Mövcud role məlumatı dərhal silinmir; rollback grace period saxlanıla bilər.

## Membership və invitation

- Eyni user/application üçün bir membership.
- Membership bir neçə application role ala bilər.
- Invite token hash/purpose/expiry daşıyır.
- Membership disable olunanda bütün application session/access dərhal bloklanır.
- Application user builder membership qazanmır.
- Application-scoped user export/delete privacy və retention siyasətinə tabedir.

