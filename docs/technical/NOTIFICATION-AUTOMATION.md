# Notification Automation

Status: implemented on 2026-08-08.

## Root control plane

Root users, or users granted `Notifications.ManageAutomation`, can create one
active rule per trigger, update its schedule and channels, execute it manually,
inspect its latest result and soft-delete it without losing execution history.

Each rule stores:

- trigger and reusable template;
- in-app/live and email channel switches;
- polling interval and duplicate cooldown;
- trigger-specific validated configuration;
- optimistic-lock version;
- last/next run time, last status and last error.

## Supported triggers

| Trigger                       | Selection and action                                                                                                   |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `BILLING_PAST_DUE`            | Reuses the atomic billing dunning flow: overdue subscriptions become `PAST_DUE`, workspace owners receive the warning. |
| `EMAIL_VERIFICATION_REMINDER` | Selects active, unverified accounts older than the configured number of hours, with a per-run recipient cap.           |
| `WORKSPACE_STORAGE_THRESHOLD` | Aggregates ready, non-deleted file bytes by workspace and warns active owners after the MB threshold is reached.       |
| `OUTBOX_FAILURE`              | Counts recent dead-letter events and alerts active Root users when the configured threshold is reached.                |

## Delivery guarantees

- A rule execution claims a unique `(ruleId, windowKey)` row. Repeated manual,
  scheduler or multi-instance execution within the cooldown window cannot send
  the same batch twice.
- In-app recipients are written together with one outbox event per user. The
  live publisher retries failures with exponential delay and records dead-letter
  state after its retry budget.
- Email delivery respects user notification preferences and does not roll back
  the persisted in-app notification when SMTP is temporarily unavailable.
- Every rule create/update/delete and every manual notification send remains in
  the platform audit journal.

## Scheduler

The application polls due active rules once per minute. Each successful or
failed run advances `nextRunAt` by the rule interval, so a failing integration
does not create a tight retry loop. Root can inspect `lastError`, correct the
provider configuration and run the rule again after its cooldown window.

## API

- `GET /api/{lang}/notifications/admin/automation/rules`
- `POST /api/{lang}/notifications/admin/automation/rules`
- `PATCH /api/{lang}/notifications/admin/automation/rules/{id}`
- `DELETE /api/{lang}/notifications/admin/automation/rules/{id}`
- `POST /api/{lang}/notifications/admin/automation/rules/{id}/run`
- `GET /api/{lang}/notifications/admin/automation/rules/{id}/runs`
