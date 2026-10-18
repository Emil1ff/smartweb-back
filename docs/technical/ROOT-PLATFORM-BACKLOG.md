# Root Platform Completion Backlog

## Already operational

- Permission-aware Root workspace registry and Studio entry.
- Profile edit with file-based avatar upload/removal.
- Root operational dashboard: totals, seven-day growth, five workspace rankings,
  health and activity feed.
- Published-site catalogue: direct hostname link for every active published site
  and Studio entry only when the viewer has access.
- Root plan/provider CRUD, workspace commerce switch, manual checkout approval
  and entitlement enforcement (`FREE`: 1 workspace, 2 panels, 1 landing).
- Custom-domain claim, TXT verification, primary-domain selection and runtime
  host routing.
- Platform capability feature flags and workspace capability installation.
- Notification templates, selected/all recipients, in-app outbox/live delivery,
  email preference-aware delivery and dunning notices.
- Root-managed notification automation rules with validated triggers, channel
  switches, schedule/cooldown, execution history and retry-safe deduplication.
- Category-based recycle bin for Workspaces, Users and Applications.
- Root audit filters across platform resources, actors, date range and status.
- Root audit server pagination with total/page metadata; filters and sorting are
  executed by PostgreSQL instead of slicing a fixed browser-side result set.
- Hosted-site URL policy preserves the Vite port for `*.localhost` while public
  and custom domains continue to use their standard HTTP(S) port.

## Next implementation order

1. **Root drill-down** — dashboard ranking card opens a filtered workspace,
   application or audit view rather than only displaying a bar.
2. **Recycle-bin retention policy UI** — display permanent-purge time and add
   a guarded Root-only purge job, never an immediate destructive action.
3. **Plan comparison and checkout UX** — show active plan/limits/usage, make
   upgrade path explicit, and expose pending/paid/failed transaction state in
   both Root and Studio.
4. **Vertical/Plugin SDK contract** — define stable package manifests,
   compatibility/dependency checks, generic extension ports and guarded
   install/upgrade/export/retire lifecycle. Domain packages may depend on core;
   core must never import a vertical package.
5. **Capability maturity checks** — each catalog feature must publish a
   capability contract with required tables, routes, permissions and health
   check; unsupported features remain disabled instead of a visual placeholder.
6. **Application settings hardening** — add notification defaults, branding,
   retention, privacy/registration, domain and environment readiness into one
   saveable settings contract.
7. **Root integration observability** — provider secret rotation history,
   last validation, health state and alerting for SMTP, OAuth, AI and payment.

## Safety rules

- Root grants are never inferred from UI; every mutation is permission-checked
  server-side.
- API keys and credential values remain encrypted and are never returned to the
  browser after save.
- Domain activation remains verification-gated; adding a hostname alone never
  makes a site publicly route there.
- Automated notifications use the outbox so an operation is not lost when a
  worker or SMTP provider is temporarily unavailable.
