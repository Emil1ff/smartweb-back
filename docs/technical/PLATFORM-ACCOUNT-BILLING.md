# SmartWeb account billing and workspace commerce

SmartWeb has two deliberately isolated payment domains.

## SmartWeb account plan

Every credentials or Google registration receives a PERSONAL
`PlatformBillingAccount` with an ACTIVE `FREE`
`PlatformAccountSubscription`. A workspace stores an immutable, explicit
`billingAccountId`; entitlement resolution never guesses the payer from the
first workspace OWNER. Ownership transfer therefore does not silently change
the plan. The account type is organization-ready, while `/billing/me` currently
resolves only the authenticated user's PERSONAL account.

PERSONAL accounts use the deterministic unique key `personal:<userId>`. Seed
and local bootstrap repair paths upsert by that key, while a database partial
unique index independently enforces at most one PERSONAL account per owner.

`PlatformAccountSubscription` and `PlatformAccountPayment` reference the
billing account. A payment also keeps `initiatedByUserId` as audit context, but
that user is not the commercial authority.

FREE currently allows one workspace, one dashboard panel and one landing site.
It does not include `multi_panel.enabled`. Creating a `MULTIPLE` workspace
therefore returns HTTP 402 with `MULTI_PANEL_PLAN_REQUIRED`.

Account endpoints:

- `GET /api/{lang}/billing/me`
- `POST /api/{lang}/billing/me/checkout`
- `GET /api/{lang}/billing/plans`
- `GET /api/{lang}/billing/providers`

TEST checkout is disabled by default. It can be enabled only outside production
with `PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED=true`; production validation
and the service both reject that mode. An allowed test checkout writes a
`PlatformAccountPayment` marked `simulated=true`. LIVE mode is rejected until
Root configures a real adapter and credentials.

`storage_mb.max` is billing-account scoped. Uploads lock the billing account and
sum active assets across every workspace attached to it, so creating more
workspaces cannot multiply storage allowance. `FILE_APPLICATION_QUOTA_BYTES`
remains an operator-side hard ceiling; production must size it at least as high
as the largest sellable plan allowance.

## Customer workspace commerce

Payments collected by a generated customer system are separate from SmartWeb
subscription billing. The `commerce.payments-billing` BETA capability is only
installable when both gates are open:

1. Root enables the capability globally in capability governance.
2. Root enables commerce for the target workspace.

The installed capability stores only non-secret application configuration.
Provider secrets remain Root-managed.

## Verification

Start the backend on port 3010 and run:

```powershell
$env:API_AUDIT_BASE_URL='http://127.0.0.1:3010/api'
$env:PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED='true'
npm run audit:account-billing
```

The audit creates and removes an isolated user, verifies automatic FREE
assignment, verifies the multi-panel paywall, completes a simulated PRO
checkout and verifies that multi-panel creation then succeeds.
