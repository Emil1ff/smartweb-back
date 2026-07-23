# Role üzrə qeyd görünürlüğü

Bu sənəd application daxilində eyni məlumat modelinin müxtəlif rollara fərqli
səviyyədə göstərilməsini müəyyən edir. Məqsəd Admin panelinin bütün qeydləri,
Resident panelinin isə yalnız ona aid qeydləri eyni cədvəl və eyni API üzərindən
təhlükəsiz istifadə etməsidir.

## İki səviyyəli qərar

Hər data model ümumi fallback qaydasına malikdir:

```text
DataModel.ownershipMode = SHARED | OWNER | ASSIGNED
```

RBAC aktiv olduqda konkret permission grant bu qaydanı rol səviyyəsində əvəz edə
bilər:

```text
ApplicationRolePermission.recordScope = ALL | OWN | ASSIGNED | null
```

`null` olduqda modelin `ownershipMode` qaydası işləyir. Beləliklə sadə sistemlər
əlavə konfiqurasiya tələb etmir, çoxpanelli sistemlər isə eyni model üçün ayrıca
Admin və Resident davranışı qura bilir.

## Scope mənaları

| Scope | Server şərti | Tipik istifadə |
| --- | --- | --- |
| `ALL` | application/model daxilində bütün aktiv qeydlər | Admin, operator |
| `OWN` | `ownerId = currentUser.id` | müəllif, fərdi kabinet |
| `ASSIGNED` | `assignedTo = currentUser.id` | resident, əməkdaş, icraçı |

Bu filtr frontend-ə etibar etmir. List, query, aggregate, detail, update, delete
və relation oxunuşunda backend tərəfindən yenidən tətbiq olunur.

## Permission və əməliyyat ayrılığı

Scope hər əməliyyata ayrıca bağlanır:

```text
apartment.View   + ASSIGNED
apartment.Update + ASSIGNED
apartment.Create + ALL
apartment.Delete + ALL
```

Bir istifadəçinin bir neçə rolu varsa permission-ların birləşməsi union qaydası
ilə hesablanır. Eyni permission üçün rollardan biri `ALL` verirsə həmin əməliyyat
tam qeyd sahəsinə açılır. `OWN` və `ASSIGNED` birlikdə verilirsə server
`ownerId=currentUser OR assignedTo=currentUser` filtri qurur.

## SmartLife nümunəsi

```text
SmartLife Admin
  apartment.View   + ALL
  apartment.Create + ALL
  invoice.View     + ALL

SmartLife Resident
  apartment.View   + ASSIGNED
  invoice.View     + ASSIGNED
```

Hər iki rol eyni `apartment` və `invoice` modellərindən istifadə edir. Ayrı
cədvəllər yaratmağa ehtiyac yoxdur və bir resident başqa resident-in məlumatını
API sorğusunu dəyişməklə görə bilməz.

## Qeyd təyinat kataloqu

```http
GET /api/{lang}/applications/{applicationId}/data/{modelKey}/principals?action=Create
GET /api/{lang}/applications/{applicationId}/data/{modelKey}/principals?action=Update
```

Endpoint yalnız application owner/root və həmin əməliyyatda explicit `ALL`
scope-u olan role açılır. Nəticə yalnız application-un aktiv membership-lərini
qaytarır. Platformanın başqa istifadəçiləri, başqa application üzvləri və
suspend edilmiş üzvlər siyahıya daxil edilmir.

Create/update body-də seçim belə ötürülür:

```json
{
  "ownerId": "user-uuid",
  "assignedTo": "user-uuid",
  "data": {}
}
```

Backend hər iki ID-nin həmin application-da aktiv üzv olduğunu transaction-dan
əvvəl yoxlayır. `ALL` hüququ olmayan istifadəçinin göndərdiyi `ownerId` və
`assignedTo` qəbul edilmir; qeyd avtomatik cari istifadəçiyə bağlanır.

## Response və cache müqaviləsi

`GET /access/me`, preview bootstrap və published runtime bootstrap aşağıdakı
effective məlumatı qaytarır:

```json
{
  "permissionCodes": ["apartment.View"],
  "recordScopes": {
    "apartment.View": ["ASSIGNED"]
  }
}
```

Frontend bunu yalnız UI imkanlarını düzgün göstərmək üçün istifadə edir. Son
icazə qərarı həmişə backend-də verilir. Rol permission-u dəyişdirildikdə növbəti
runtime/API sorğusu yeni effective scope ilə hesablanır.

## Təhlükəsizlik invariantları

- Scope application sərhədini keçə bilməz.
- Principal yalnız aktiv application member ola bilər.
- `ALL` kataloqu açsa da istifadəçiyə ayrıca permission vermir.
- Create/update uğurlu transaction-dan sonra qeyd başqa principal-a keçsə belə
  əməliyyat response-u `404` ilə maskalanmır; yaradılmış/yenilənmiş qeyd həmin
  əməliyyatın cavabında qaytarılır.
- Sonrakı read əməliyyatları ayrıca `View` permission və onun scope-u ilə
  yoxlanır.
- Owner/root bypass application sərhədi daxilindədir; başqa application-a
  yayılmır.
