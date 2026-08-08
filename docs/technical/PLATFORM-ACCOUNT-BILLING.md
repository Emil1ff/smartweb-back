# SmartWeb account billing and workspace commerce

SmartWeb has two deliberately isolated payment domains.

## SmartWeb account plan

Every credentials or Google registration receives an ACTIVE `FREE`
`PlatformAccountSubscription`. The plan belongs to the user account, not to a
workspace. Its entitlements govern the number of owned workspaces, panels,
landing sites, domains, members and storage.

FREE currently allows one workspace, one dashboard panel and one landing site.
It does not include `multi_panel.enabled`. Creating a `MULTIPLE` workspace
therefore returns HTTP 402 with `MULTI_PANEL_PLAN_REQUIRED`.

Account endpoints:

- `GET /api/{lang}/billing/me`
- `POST /api/{lang}/billing/me/checkout`
- `GET /api/{lang}/billing/plans`
- `GET /api/{lang}/billing/providers`

When the selected Root-managed provider is in TEST mode, checkout succeeds
locally and writes a `PlatformAccountPayment` marked `simulated=true`. This is
not represented as a real provider charge. LIVE mode is rejected until Root
configures a real adapter and credentials.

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
npm run audit:account-billing
```

The audit creates and removes an isolated user, verifies automatic FREE
assignment, verifies the multi-panel paywall, completes a simulated PRO
checkout and verifies that multi-panel creation then succeeds.
