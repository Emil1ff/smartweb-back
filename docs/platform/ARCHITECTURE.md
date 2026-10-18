# Platform arxitekturası

## Məqsəd

SmartWeb bir database table generator deyil, tam application builder-dir. Data, görünüş, authorization və deployment bir-birindən ayrıdır ki, eyni engine ilə CRM, ERP, inventory, portal və başqa dashboard sistemləri qurula bilsin.

## Domain hierarchy

```text
Platform IAM
├── Platform Users
├── Platform Roles & Permissions
└── Workspaces
    ├── Builder Memberships
    ├── Billing Account
    └── Applications
        ├── Application Configuration
        ├── Panels & Navigation
        ├── Data Schema
        ├── Runtime Records
        ├── Pages & Components
        ├── Application Memberships
        ├── Optional Application RBAC
        ├── Notifications & Audit
        └── Draft/Published Versions
```

## Üç authorization scope-u

| Scope | Nəyi idarə edir | Ulduz səlahiyyəti |
|---|---|---|
| Platform | bütün SmartWeb sistemi | `PLATFORM_ROOT → *` |
| Workspace | komanda, billing və applications | `WORKSPACE_OWNER → workspace:*` |
| Application | konkret published application | `APPLICATION_OWNER → application:*` |

Bir scope-un `*` səlahiyyəti başqa scope-a keçmir. Application Owner Platform Root deyil.

## Identity və membership

Bir insanın mərkəzi identity-si bir dəfə saxlanılır:

```text
User
├── WorkspaceMembership[]
└── ApplicationMembership[]
```

Builder membership application yaratmaq və dəyişmək üçündür. Application membership published application-dan istifadə etmək üçündür. End-user-in builder-ə giriş hüququ avtomatik yaranmır.

## Bounded context-lər

- IAM: identity, credential, platform authorization və session.
- Workspace: ownership, komanda və billing sərhədi.
- Application: dashboard lifecycle və ümumi configuration.
- Schema: dynamic model, field və relation metadata-sı.
- Records: runtime application data-sı.
- Builder: panel, page, layout və component configuration.
- Access: application membership, SIMPLE/RBAC və record policy.
- Publishing: draft snapshot, validation, publish və rollback.
- Notifications/Audit: system və application hadisələri.
- Entitlements: plan imkanları və usage limitləri.

Bu context-lər ilk mərhələdə modular monolith daxilində ola bilər. Ayrı mikroservis yalnız real scaling/ownership ehtiyacı yarandıqda çıxarılır.

## Tenant isolation

Hər tenant məlumatında `workspaceId` və ya `applicationId` scope açıq olmalıdır. Application ID yalnız route-dan alınıb etibarlı sayılmır; user membership və resource ownership server tərəfindən yoxlanılır.

Müdafiə qatları:

1. request context application/workspace-i resolve edir;
2. service hər query-yə scope əlavə edir;
3. repository unscoped tenant query təqdim etmir;
4. PostgreSQL Row-Level Security əlavə müdafiə verir;
5. cache və object-storage key-ləri də scope daşıyır;
6. cross-tenant integration/security testləri məcburidir.

## Saxlama strategiyası

- Platform metadata: relational PostgreSQL cədvəlləri.
- Dynamic records: shared PostgreSQL, `applicationId + modelId + JSONB`.
- Relations: strukturlaşdırılmış relation edge cədvəli.
- Files: S3-compatible object storage, DB-də metadata.
- Cache/ephemeral state: Redis.
- Async work: BullMQ.
- Cross-context events: transactional outbox, lazım olduqda RabbitMQ.

Plan üzrə storage pillələri:

```text
Standard   → shared database + strict scope/RLS
Scale      → partitioned record storage
Enterprise → dedicated schema/database
```

## Application request resolution

Published application request-i belə resolve olunur:

```text
Host/subdomain/custom domain
  → verified DomainMapping
  → active Application
  → immutable PublishedVersion release
      ├─ UI snapshot
      ├─ schema snapshot
      └─ capability manifest
  → requested Panel/Page
  → identity/membership
  → access policy
  → rendered configuration/data
```

Custom hostname heç vaxt təsdiqlənməmiş application-a bağlanmır.
Public/hosted presentation metadata-sı resolve olunmuş release-in UI snapshot-ına
pinlənir; canlı application sətri yalnız status, visibility və access/registration
kimi dərhal qüvvəyə minən təhlükəsizlik authority-si olaraq qalır.

## Non-functional tələblər

- default deny və server-side authorization;
- immutable published configuration;
- auditli kritik mutation;
- idempotent publish/job/event consumer;
- optimistic concurrency;
- secret və PII log redaction;
- tenant-aware metrics və correlation ID;
- backup/restore və application purge lifecycle;
- config və schema dəyişikliklərində backward compatibility.

