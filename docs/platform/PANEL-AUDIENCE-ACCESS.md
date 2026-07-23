# Panel audience və runtime access arxitekturası

## Məqsəd

Application daxilində admin, resident, operator, mühasib və başqa dashboard panelləri bir-birindən həm naviqasiya,
həm məlumat, həm də əməliyyat səviyyəsində ayrılmalıdır. İstifadəçinin aktiv application membership-i olması bütün
panelləri görməsi demək deyil.

## Scope sərhədləri

- `Workspace` komanda və layihə konteyneridir; bir workspace birdən çox application saxlaya bilər.
- `Application` müstəqil yayımlanan sistemdir və `SINGLE`/`MULTIPLE` panel qərarı burada saxlanılır.
- Workspace yaradıldıqdan sonra UI ilk application wizard-ını dərhal aça bilər, amma panel rejimi database-də Workspace-ə
  yazılmır.
- `Landing` dashboard paneli deyil. `SINGLE` bir dashboard paneli, `MULTIPLE` isə bir neçə role-a bağlı dashboard paneli
  deməkdir; application əlavə olaraq bir landing experience daşıya bilər.

## Dəyişməz qaydalar

1. Site Root/Application Owner bütün panellərə və application resurslarına çıxır.
2. `MULTIPLE` application yalnız `RBAC` access mode ilə yaradıla bilər.
3. RBAC application-da hər panelin ən az bir audience role-u olmalıdır.
4. Adi member yalnız öz aktiv role assignment-larından biri panel audience role-ları ilə kəsişəndə paneli görə bilər.
5. Bir member bir neçə role daşıya və buna görə bir neçə panelə keçə bilər.
6. Panel role-u panel yaradılarkən atomik yaranır; yarımçıq panel və ya yarımçıq role qalmır.
7. Panel role silinməsi panel mövcud olduğu müddətdə bloklanır. Panel audience dəyişiklikləri audit və outbox yaradır.
8. Owner-only system pages audience role-dan asılı olmayaraq yalnız owner-a görünür.
9. Model permission API capability-dir; modelin ayrıca table page-a bağlanması məcburi deyil.
10. Modelə bağlı component runtime-da tələb olunan `<modelKey>.View` permission-u olmadan payload-a daxil edilmir.
11. Create/update/delete/export action-ları ayrıca uyğun model permission-u tələb edir.
12. UI-də icazəsiz component üçün qırmızı API xətası göstərilmir; component server tərəfindən təhlükəsiz şəkildə gizlədilir.

## Data modeli

`ApplicationPanelRole` panel ilə application role arasında many-to-many audience əlaqəsidir:

- `panelId`
- `roleId`
- `assignedBy`
- `assignedAt`
- primary key: `(panelId, roleId)`

Həm panel, həm role eyni application-a aid olmalıdır; service transaction bunu yoxlayır. Site Root virtual bypass olduğu üçün
owner role assignment məcburi deyil.

## Yaradılma axını

### SINGLE

1. Application wizard `panelMode=SINGLE` qəbul edir.
2. Bir dashboard paneli yaranır.
3. RBAC seçilibsə həmin panel üçün default audience role yaranır və self-register/member default assignment bu role-a
   bağlanır.
4. İkinci panel yaratmaq API səviyyəsində bloklanır.

### MULTIPLE

1. Application wizard `panelMode=MULTIPLE`, `accessMode=RBAC` qəbul edir.
2. İlk panel və onun audience role-u atomik yaranır.
3. Hər sonrakı panel üçün, məsələn `SmartLife Resident`, avtomatik eyni adlı system-managed audience role yaranır.
4. Owner Users bölməsində member-a `SmartLife Admin`, `SmartLife Resident` və ya birdən çox role təyin edir.
5. Login sonrası runtime yalnız həmin role-ların panellərini bootstrap response-da qaytarır.

## Permission surface

Permission kataloqu modelin real API imkanlarını göstərir. `mtk.View` permission-u MTK modelini oxumaq üçündür və yalnız
table page mövcud olduqda yaranmır. Permission UI hər permission üçün istifadə yerlərini ayrıca göstərməlidir:

- panel/page/component binding;
- action binding;
- hazırda heç bir UI surface-də istifadə olunmur.

Beləliklə “permission mövcuddur” və “table səhifəsi mövcuddur” anlayışları qarışdırılmır.

## Session lifecycle

- Access token qısaömürlü qala bilər; frontend refresh rotation-u görünmədən aparır.
- Aktiv istifadə refresh token-i yenilədiyi üçün sessiya manual logout-a qədər davam edə bilər; uzun inactivity security TTL ilə
  məhdudlaşır.
- Eyni origin-də açılmış tablar refresh token rotation-u üçün cross-tab lock istifadə edir. İkinci tab köhnə token-i replay
  etməməli və token family-ni revoke etməməlidir.
- Runtime sidebar logout düyməsi real `POST /auth/logout` çağırır, local session-u silir və branded login ekranına qaytarır.

## Təhlükəsizlik acceptance halları

- Resident role admin paneli bootstrap response-da almır.
- Admin və Resident role-ları birlikdə verilən member hər iki paneli alır.
- Audience role-u olmayan RBAC panel non-owner üçün fail-closed olur.
- `mtk.View` olmayan member MTK count component-ini payload-da almır və browser əlavə record sorğusu göndərmir.
- Paralel iki tab eyni refresh token-i iki dəfə rotate etmir.
- Logout-dan sonra həmin session refresh token-i qəbul edilmir; başqa session-lar aktiv qalır.
