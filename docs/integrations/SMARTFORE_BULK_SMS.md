# Smartfore Lending Bulk SMS and OTP

Decision: DEC-110. Code: `src/server/integrations/sms.ts` (adapter), `src/server/domain/notifications.ts` (engine),
`otp.ts`, `bulk-sms.ts`, `src/server/lib/secrets.ts`, migration 029.

Smartfore is the **first configured SMS gateway**. It is one adapter behind a provider-independent gateway; Beem Africa
and Africa's Talking are available as alternatives or as the fallback provider.

## 1. Provider capabilities (from the published documentation)

Source: https://bulksms.smartforelending.com/docs.html, read 29 Nov 2026. The live error format and rate-limit headers
were also observed on the live API that day.

| Function | Request | Response used |
|---|---|---|
| Send SMS | `POST /sms` `{ to, sender_id, message, reference? }` (`to`: one number or up to 1,000) | 202 `{ ok, send_id, accepted, skipped, credits_used, scheduled, balance }` |
| Balance and sender names | `GET /balance` | `{ ok, balance, sender_ids }` |
| Send status | `GET /sends/{send_id}` | `{ ok, send_id, status, accepted, sent, failed, scheduled_for }` |
| Cancel scheduled send | `POST /sends/{send_id}/cancel` | `{ ok, credits_refunded, balance }` |
| Send OTP | `POST /otp/send` `{ to, brand, sender_id?, length?, expires_in?, reference? }` | 201 `{ ok, request_id, expires_in, credits_used, balance }` (the code is never returned) |
| Verify OTP | `POST /otp/verify` `{ to, code, request_id? }` | `{ ok, valid, reason, request_id }`; `reason` ∈ wrong_code, expired, too_many_attempts, already_used, not_found |
| OTP status | `GET /otp/{request_id}` | `status` ∈ pending, verified, expired, locked, failed. Other fields are not relied on, because they are not documented |

- Base URL: `https://bulksms.smartforelending.com/api/bulk/v1` (setting `sms.smartfore_base_url`).
- Authentication: `Authorization: Bearer <key>`, server-side only.
- Errors: `{ ok:false, error, message }`. Observed live: 401 `{"ok":false,"error":"unauthorized","message":"Missing, wrong or revoked API key."}`.

## 2. Delivery status: network acceptance only

The provider states that **`sent` means the network accepted the message; handset delivery receipts are not
available.** ZPS-OMS therefore never shows "Delivered" for Smartfore:

| ZPS-OMS state | Meaning |
|---|---|
| QUEUED | Waiting for dispatch |
| SUBMITTED | `POST /sms` accepted (202) and queued at the provider |
| PROVIDER_ACCEPTED | Send status reports `sent ≥ 1`: the network accepted the message |
| FAILED | Send status reports `failed` and nothing sent |
| CANCELLED | The send was cancelled |
| UNKNOWN | No outcome within 48 hours, or the send finished without sent or failed counts |
| RETRY_PENDING / PERMANENTLY_FAILED | Retryable or permanent errors (see 6) |

Send status is checked by the `notifications.delivery-status` job, at most every `sms.status_poll_minutes` per message
(default 10).

## 3. Configuration (platform owner, `/app/platform/notifications`)

- **Primary and fallback provider, sender ID and base URL.** The fallback is used only for account- or service-level
  failures, never for an invalid number.
- **API key.** It is entered on the page, stored **encrypted** (AES-256-GCM, master key `ZPS_SECRETS_KEY` in the
  environment) and never shown again: the page shows only its source and a 4-character hint. Without
  `ZPS_SECRETS_KEY`, set `ZPS_SMARTFORE_API_KEY` in the environment instead.
- **Connection test.** `GET /balance` returns the credits and the approved sender names and refreshes the
  approved-sender list. The page also shows the last successful call, last error, balance and rate-limit headers.
- **Limits.** Daily account limit (`sms.daily_limit`, default 500, the new-account limit), requests per minute
  (`sms.rate_per_minute`, default 100 against the documented 120), status-check interval and low-credit threshold.
- **OTP.** On or off, approved brand name (2–20 letters, digits or spaces), length (4–8, default 6) and validity (1–10
  minutes, default 5).
- **Production activation checklist.** Provider verified, sender ID approved, and Service authority and data protection
  confirmed. In production, SMS cannot be enabled until all three are recorded.
- **Other information on the page.** Delivery statistics (7 days), configuration history (from the audit trail) and
  template overrides.

### Environment variables

| Variable | Purpose |
|---|---|
| `ZPS_SECRETS_KEY` | 32-byte master key (base64 or hex) for the encrypted secrets store |
| `ZPS_SMARTFORE_API_KEY` | API key, used when none is stored encrypted |

## 4. Sender ID

The sender ID must be approved through the provider's formal process. The system does not assume any name, such as ZPS
or ZPS-OMS, is available. A sender ID that is not in the list returned by `GET /balance` blocks sending: the
configuration shows the problem and the channel cannot be enabled.

## 5. OTP

- **Who can use it.** Only signed-in officers, and only for the number on their own personnel record. No anonymous
  endpoint exists.
- **Purposes.** Phone verification on the profile page, and a reusable step-up check for sensitive operations
  (`recentlyVerified`).
- **What it does not do.** It never replaces Service Number and password sign-in, and never grants a role or command
  authority.
- **Code handling.** The provider generates, sends and checks the code. ZPS-OMS stores the request id, a salted hash and
  hint of the number, the status and attempt counts. **It never stores the code**, and the audit records no code.
- **Limits.** The application enforces one code per user and per number every 30 seconds, at most 3 per 10 minutes and
  at most `otp.daily_per_user` per day, before any provider call. Five wrong attempts lock a code, and a new code
  supersedes the previous one. These mirror the provider's own limits.
- **Error messages.** Provider errors are shown in plain language: otp_off, too_soon, phone_limit, daily_limit, paused,
  invalid_phone, invalid_brand, send_failed.
- **Privileged roles.** SMS alone is not an approved factor. Multi-factor authentication for privileged accounts
  (authenticator app or hardware key) is an open institutional decision.

## 6. Error handling

| Provider answer | Treatment |
|---|---|
| 401 (missing, wrong or revoked key), 403 (account suspended) | Permanent, account level: no retry; fallback provider if configured; technical administrators alerted in the application |
| 402 (no credits) | Retryable with back-off, account level: fallback and alert |
| 404, 422 (unapproved sender, no valid number) | Permanent |
| 429 (daily limit or 120 requests per minute) | Retryable with back-off |
| 5xx, timeout, invalid JSON | Retryable, service level: fallback and alert |

- The application also defers SMS at its own per-minute and daily limits, without consuming an attempt.
- In-app notifications and email are independent of SMS: a failed SMS never blocks a report, an approval or any other
  business action.
- A low balance (below the threshold, checked hourly) alerts technical administrators.

## 7. Templates

- **Library.** `notification-templates.ts` holds:
  - authentication and account security: 7 templates;
  - Daily Incident Report: 14 templates;
  - deployment: 12 templates;
  - administrative: 11 templates, including bulk notices;
  - test: 1 template.
- **Message content.** Messages name the notice and reference only, and direct the recipient to sign in.
- **Overrides.** The platform owner may override a subject and SMS text on the configuration page, without code
  changes. Overrides may use only the placeholders `{reference} {date} {sender} {recipient} {note}` and are screened
  for restricted words.

## 8. Bulk SMS (`/app/communications/bulk`)

- **Who.** Holders of `comms.bulk.send`: Commissioner – Operations HQ (national), Formation Commanding Officer and OC
  District (subtree). This assignment is pending the Service's confirmation.
- **To whom.** Serving officers in the chosen unit's subtree.
- **What.** An approved purpose: administrative notice, meeting, training or service notice. The text is screened, at
  most 300 characters plus the "ZPS-OMS:" prefix, with no links.
- **Flow.** Preview (recipients, officers without a number, SMS parts, credit estimate), then confirm the exact count.
  Messages go in batches of at most 1,000 numbers, and each batch's send id, accepted and skipped counts and send status
  are kept. A batch the provider has not finished can be cancelled. Every campaign is audited, and campaigns that would
  exceed the daily limit are refused.

## 8a. Full-content Daily Incident Reports (DEC-111)

A DIR sent to an office goes to each recipient by SMS **in full**: the `message` field carries the complete
authoritative text (`daily_report_messages.body_text`), the same text as the email and the in-application notice.

- **Authentication and sender.** `Authorization: Bearer <key>` from the encrypted store or `ZPS_SMARTFORE_API_KEY`,
  server-side only. The sender ID must be in the approved list returned by `GET /balance`; otherwise nothing is sent.
- **Recipient.** The mobile number on the recipient officer's own personnel record, normalised to `260…`, read again
  just before sending. Optionally only numbers verified by OTP (`dir.sms_require_verified_phone`).
- **Reference.** `<delivery id>.<attempt>` (at most 60 characters), unique per delivery attempt.
- **Multipart and cost.** Smartfore bills one credit per part per phone: 160 plain characters in a single message (153
  per part once split, "up to 306 is 2"), 70 with special characters (67 per part). ZPS-OMS estimates parts
  conservatively: only ASCII counts as plain, so an accented letter is costed as UCS-2. The text is never truncated:
  a report longer than `dir.sms_max_parts` (0 = no limit) is withheld from SMS with the reason. The sender confirms the
  estimated credits before submitting; the provider's `credits_used` is kept in the delivery's provider response.
- **Status.** `SUBMITTED` after the 202; `PROVIDER_ACCEPTED` ("accepted by the network, no handset receipt") once the
  send status reports `sent`; never `DELIVERED`.
- **Failures.** 402 (no credits) and timeouts or 5xx: retried with back-off, email unaffected. 422 (no valid number,
  unapproved sender): permanent. A failed SMS can be retried from the report page by the sender or the platform owner;
  only that delivery is queued again.
- **Duplicates.** One event per office, recipient and send (`event_key`), one SMS delivery per event, claims are
  exclusive and a successful delivery is never sent again. One residual case remains (DEC-107): if the process stops
  after Smartfore accepted a message but before ZPS-OMS recorded it, recovery may send that one SMS again, because the
  provider documents no lookup by reference.
- **Policy.** Classifications not permitted to use SMS are recorded as WITHHELD with the reason (DIR settings page).

## 9. Testing

`tests/smartfore.test.ts` covers credentials, configuration, submission and status, error classes, fallback, limits,
bulk, OTP, templates and hooks against a mocked provider that uses the documented formats. `tests/dir-delivery.test.ts`
covers full-content DIR delivery (same text on every channel, multipart GSM-7 and UCS-2, no truncation, credits
estimate and confirmation, insufficient credits, invalid number, timeouts, retries without duplicates, channel
independence, classification policy, send-time checks and integrity, authorisation). **Real SMS and OTP tests
must wait** until the provider account is verified, the sender ID approved and test credits are available. Use synthetic
beta accounts and test phone numbers only.

**Live connection test (1 Dec 2026, 01:57 UTC, v0.24).** `GET /balance` through the application's adapter, with
the owner's live key read from configuration (never printed):

| Check | Result |
|---|---|
| TLS and authentication | Passed (HTTP 200, `ok: true`) |
| Rate-limit headers | 119 of 120 remaining |
| Balance | **0 credits** |
| Approved sender IDs | **None** |

No live SMS or OTP was sent. Sending needs credits and an approved sender ID first, and then goes only to a consenting,
authorised test recipient named by the owner (DEC-114). Details: `docs/audit/FINAL_INTEGRATION_VERIFICATION_v0.24.md`.

## 10. Troubleshooting

| Symptom | Check |
|---|---|
| "Sender ID … not among the approved sender names" | Run the connection test; use a name from the list returned |
| Messages stay QUEUED or RETRY_PENDING | SMS channel enabled? Daily or per-minute limit reached? Last error on the page |
| Status stays SUBMITTED | The send-status job runs every automation interval, at most every `sms.status_poll_minutes`; the provider queues messages for up to a minute |
| "The provider's OTP service is not enabled" | OTP is available only after the provider has verified the business; it may also have been paused after unusual sending |
| DIR SMS shown as "Withheld by policy" | The report's classification is not permitted to use SMS, the report exceeds the maximum parts, the number is not verified (when required), or the recipient left the office: the reason is on the report page |
| DIR SMS "Integrity check failed" | The stored text no longer matches the authoritative message; it is never sent. Investigate the database change |
| DIR submission asks to confirm SMS credits | Expected: the report would go by SMS. Review the estimate on the report page and confirm |

## 11. Production activation checklist

1. Provider business identity verified (Smartfore Lending, a business of Venture Vault Investments Limited, company
   registration 120241001675, as published on its website).
2. Privacy policy, data processing terms, contact-data and message retention, hosting and data location, security
   controls and incident notification commitments reviewed.
3. Institutional sender ID approved through the provider.
4. Service authority to transmit institutional messages, and Zambian data protection obligations, confirmed.
5. Real tests completed with synthetic accounts and test numbers.
6. The three activation checks recorded on the configuration page. SMS cannot be enabled in production before this.
