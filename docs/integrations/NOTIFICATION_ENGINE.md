# Notification engine (in-application, email, SMS)

Decision: DEC-107. Code: `src/server/domain/notifications.ts`, `notification-templates.ts`, `src/server/integrations/`.

## Architecture

```mermaid
flowchart LR
  B[Business action<br/>e.g. DIR submitted] -->|same DB transaction| R[raise]
  R --> N[(notifications<br/>in-app)]
  R --> E[(notification_events<br/>event_key UNIQUE)]
  E --> DE[(delivery EMAIL)]
  E --> DS[(delivery SMS)]
  J[Job: notifications.dispatch<br/>every automation interval] -->|claim token| DE & DS
  DE --> SMTP[SMTP server]
  DS --> P[Beem / Africa's Talking]
  P -. delivery report .-> DLR[Poll job (Beem) /<br/>callback route (Africa's Talking)]
  DLR --> DS
```

1. **Raise** (inside the business transaction): writes the in-application notice, one event (idempotent on
   `event_key`) and one delivery per channel. A rollback of the business change removes everything; nothing has been
   sent.
2. **Dispatch** (`notifications.dispatch` job): recovers deliveries left in progress for more than 10 minutes, claims
   due deliveries with a claim token, sends each one and records every attempt.
3. **Status**: email is final when the SMTP server accepts it (`PROVIDER_ACCEPTED`). SMS moves to `DELIVERED` or
   `FAILED` on a delivery report: Beem is polled (`notifications.delivery-status` job, 5 minutes to 48 hours after
   sending); Africa's Talking calls `/api/notifications/sms/africastalking/<token>`.

## Delivery states

| State | Meaning |
|---|---|
| QUEUED | Waiting for dispatch |
| PROCESSING | Claimed by a dispatcher run |
| PROVIDER_ACCEPTED | The SMTP server or SMS provider accepted the message (email: final) |
| DELIVERED | SMS delivery report: delivered to the handset |
| FAILED | SMS delivery report: not delivered (final; not resent automatically) |
| RETRY_PENDING | A retryable failure; next attempt after back-off (1, 2, 4, 8 … minutes, at most 6 hours) |
| PERMANENTLY_FAILED | Non-retryable error (credentials, invalid number, rejected sender) or `notify.max_attempts` reached; the platform owner can requeue after fixing the cause |
| SKIPPED | Not sent: channel disabled, or the officer's email/phone is missing or invalid (a personnel administrator in scope receives a task) |

Channels are independent: an email failure never affects the SMS of the same event, and a delivery that succeeded is
never sent again. Delivery is **at least once**: if the process stops after the provider accepted a message but before
the acceptance was recorded, that message may be sent again after recovery.

## Recipients and contact details

The recipient is a user (account) or, for officers without an account, a personnel record. Email address and mobile
number come from the personnel record. Synthetic addresses (`*.invalid`) are never sent to. Phone numbers are converted
to international digits with the `sms.country_code` setting (Zambia: 260).

## Content rule

Templated email and SMS never carry report content, incident details, assignment details, duty areas or dates of
movement. They name the type of notice, the reference, the reporting date and the designations, and direct the
recipient to sign in.

**Exception: full-content Daily Incident Reports (DEC-111).** A DIR sent to an office is raised with `content` (the
authoritative text and its SHA-256), `withhold` (channels refused by the classification policy, recorded as WITHHELD)
and `trackInApp` (an IN_APP delivery row for the DIR inbox). The event's `source_type` is `dir_message`; for such
events the dispatcher calls `dirSendCheck` (`domain/dir-delivery.ts`) before sending, which may withhold the delivery,
mark it permanently failed (text does not match its hash) or give the address read again from the personnel record.
The SMS provider reference is `<delivery id>.<attempt>`. See `docs/workflows/DAILY_INCIDENT_REPORT.md` section 8.
The template library is `notification-templates.ts` (Daily Incident Report: 13 templates; deployments: 12; test: 1), viewable on the configuration page.

## Configuration and security

- Non-secret settings: `/app/platform/notifications` (permission `platform.configure`, platform owner). A channel
  cannot be enabled while its configuration is incomplete. Every save and test is audited (no secret in the audit).
- Secrets: environment variables only (see `.env.example`); the page shows only whether each is present.
- The delivery log (`platform.view`) masks addresses and does not show message texts.

## Adding an event

```ts
await raise(db, { template: "DIR_SUBMITTED", data: { reference, reportingDate, senderDesignation, recipientDesignation },
  eventKey: `dir:${id}:submit:${userId}`, userId, link: `/app/dir/${id}`, category: "DAILY_REPORT", sourceType: "daily_report", sourceId: id });
```
