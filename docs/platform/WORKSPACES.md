# Workspace və builder komandası

## Məqsəd

Workspace application-ların, builder komandasının, billing hesabının və usage limitlərinin sahibidir. Application birbaşa user-ə aid edilmir.

## Model

```text
Workspace
├── ownerUserId
├── slug
├── status: ACTIVE | SUSPENDED | DELETED
├── Memberships
├── Invitations
├── Applications
├── Subscription
└── Usage
```

İlk qeydiyyatda user üçün personal workspace avtomatik yaradıla bilər. Sonradan company workspace-ləri əlavə olunur.

## Sabit builder rolları

| Rol | Səlahiyyət |
|---|---|
| Owner | ownership, billing, delete və bütün builder imkanları |
| Admin | üzvlər və applications, təhlükəli ownership/billing əməliyyatları xaric |
| Developer | model, relation, integration və publish |
| Editor | page, content, theme və preview |
| Viewer | read-only builder və preview |

Bu rollar yaradılan application-ın custom RBAC sistemi deyil və application sahibi tərəfindən sərbəst silinmir.

## Invariant-lər

- Workspace-in həmişə bir Owner-i olmalıdır.
- Son Owner çıxarıla/deactivate edilə bilməz; əvvəl ownership transfer edilir.
- User eyni workspace-də yalnız bir aktiv membership saxlayır.
- Invite token hash-lənir, purpose/expiry/usedAt daşıyır.
- Workspace suspend ediləndə builder mutation və publish bloklanır; data retention siyasəti qorunur.
- Workspace silinməsi dərhal purge etmir.
- Üzv yalnız öz rolundan aşağı builder rolunu verə bilər; Owner istisnadır.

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

