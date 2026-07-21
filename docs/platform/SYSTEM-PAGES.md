# Sabit system səhifələri

Hər dashboard application aşağıdakı system səhifələrini registry-dən alır:

```text
system.profile
system.notifications
system.audit
system.settings
```

System page normal page kimi hard delete və identity rename edilmir. Display adı, ikon, navigation mövqeyi və icazəli panel binding-i dəyişə bilər.

## Profile

İki məlumat qatı göstərir:

### Identity profile

- avatar, ad/soyad;
- email/phone verification;
- password və 2FA;
- sessions;
- dil, timezone və şəxsi theme.

### Application profile

Yalnız həmin application-a aid custom sahələr:

```text
department, employeeNumber, position və s.
```

Application profile field-i başqa application-a təsir etmir.

## Notifications

Notification scope-ları:

```text
PLATFORM
WORKSPACE
APPLICATION
```

Application səhifəsi həmin user/application-a aid notification-ları göstərir. Minimum imkanlar:

- unread count;
- list/filter;
- mark as read/all read;
- deep link;
- notification preferences.

Feature deaktiv edilərsə navigation-dan gizlənə bilər, amma security notification kanalı platform siyasətinə əsasən aktiv qala bilər.

## Audit Logs

Audit recording həmişə aktivdir və application istifadəçisi tərəfindən söndürülmür.

SIMPLE mode:

```text
Owner → application audit
User  → yalnız öz security fəaliyyəti
```

RBAC mode:

```text
Audit.View
Audit.ViewOwn
Audit.Export
```

Audit append-only, tenant-scoped və redacted-dir. Password, token, 2FA secret, file content və sensitive field audit snapshot-a yazılmır.

Application audit nümunələri:

```text
APPLICATION_UPDATED/PUBLISHED/ROLLED_BACK
MODEL/FIELD/RELATION_CHANGED
PAGE/COMPONENT_CHANGED
RECORD_CREATED/UPDATED/DELETED
MEMBER_INVITED/REMOVED
ROLE/PERMISSION_CHANGED
SETTINGS_UPDATED
```

## Settings

### Personal settings

- language;
- theme;
- timezone;
- date/time format;
- notification preferences.

### Application settings

- name, logo, favicon;
- default/supported language;
- theme;
- visibility/access/registration mode;
- panels/default route;
- domain;
- maintenance;
- retention;
- integration və təhlükəsizlik.

SIMPLE mode-da yalnız Application Owner idarə edir. RBAC mode-da settings permission-ları security/billing/delete kimi riskli hissələrə bölünür.

## Çoxpanelli görünüş

System page registry application səviyyəsində birdir, panel binding-i ayrıdır. Admin panel bütün səhifələri, Customer panel yalnız Profile və Notifications göstərə bilər. Settings və Audit-in gizlədilməsi backend access-i avtomatik açmır.

