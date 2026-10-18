# Workspace və builder komandası

## Məqsəd

Workspace application-ların, builder komandasının, billing hesabının və usage limitlərinin sahibidir. Application birbaşa user-ə aid edilmir.

## Model

```text
Workspace
├── personalOwnerId (yalnız PERSONAL üçün, unique)
├── slug
├── status: ACTIVE | SUSPENDED | DELETED
├── Memberships
├── Invitations
├── Applications
├── Subscription
└── Usage
```

İlk studio istifadəsində `POST /workspaces` ilə PERSONAL workspace idempotent yaradılır. Eyni user-in paralel
sorğuları belə ikinci PERSONAL workspace yaratmır. Sonradan COMPANY workspace-ləri əlavə oluna bilər.

## Sabit builder rolları

| Rol    | Səlahiyyət                                                                          |
| ------ | ----------------------------------------------------------------------------------- |
| Owner  | ownership, billing, delete və bütün builder imkanları                               |
| Admin  | üzvlər və applications, təhlükəli ownership/billing əməliyyatları xaric             |
| Member | workspace-i görə və öz membership-indən çıxa bilər; builder mutation icazəsi yoxdur |

Bu rollar yaradılan application-ın custom RBAC sistemi deyil və application sahibi tərəfindən sərbəst silinmir.

## Invariant-lər

- Workspace-in həmişə bir Owner-i olmalıdır.
- Son Owner çıxarıla/deactivate edilə bilməz; əvvəl ownership transfer edilir.
- User eyni workspace-də yalnız bir aktiv membership saxlayır.
- Invite token hash-lənir, purpose/expiry/usedAt daşıyır.
- Workspace suspend ediləndə builder mutation və publish bloklanır; data retention siyasəti qorunur.
- Workspace silinməsi dərhal purge etmir.
- Üzv yalnız öz rolundan aşağı builder rolunu verə bilər; Owner istisnadır.
- PERSONAL workspace ownership-i user identity-sinə bağlıdır və transfer edilmir.
- COMPANY ownership transfer-i workspace row lock altında aparılır; paralel transferlərdən yalnız biri qalib gəlir.
- Workspace member remove/deactivate ediləndə həmin user-in workspace altındakı bütün `ACTIVE` və
  `PENDING_VERIFICATION` application membership-ləri eyni transaction-da `SUSPENDED` edilir. Cascade
  soft-delete etmir; aggregate say/ID-lər və hər membership dəyişikliyi audit/outbox-a yazılır.

## Əsas əməliyyatlar

```text
Create workspace
Update workspace identity
Invite member
Accept/reject invitation
Change builder role
Remove member
Transfer ownership
Archive/delete/restore workspace
List workspace applications
View usage and entitlements
```

## Audit

Membership, ownership, billing, workspace status və application delete əməliyyatları həmişə audit olunur. Invite email-i mövcud account-u açıqlamayan cavab istifadə edir.

## Dashboard topology contract

- `Workspace.panelMode` (`SINGLE | MULTIPLE`) workspace yaradılarkən seçilir və
  dashboard strukturunun source-of-truth sahəsidir.
- `SINGLE` bir canonical dashboard application daxilində dəqiq bir aktiv Admin
  panel saxlayır.
- `MULTIPLE` bir canonical dashboard application daxilində Admin, Resident,
  Operator və digər əlaqəli panelləri saxlayır; access mode həmişə `RBAC` olur.
- Panellər eyni application model/relation, auth, membership, domain və publish
  sərhədini bölüşür.
- Bir workspace-də ikinci aktiv canonical dashboard application yaradıla
  bilməz. Paralel create Workspace row lock və partial unique index ilə
  qorunur.
- Landing ayrıca `LANDING_PAGE` surface-dir və hazırkı dashboard topology
  mərhələsində implement edilməyib.
- Legacy split application-lar migration zamanı silinmir və avtomatik merge
  olunmur; biri canonical, digərləri non-canonical qeyd olunur.
