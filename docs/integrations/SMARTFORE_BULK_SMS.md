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

## 9. Testing

`tests/smartfore.test.ts` covers credentials, configuration, submission and status, error classes, fallback, limits,
bulk, OTP, templates and hooks against a mocked provider that uses the documented formats. **Real SMS and OTP tests
must wait** until the provider account is verified, the sender ID approved and test credits are available. Use synthetic
beta accounts and test phone numbers only.

## 10. Troubleshooting

| Symptom | Check |
|---|---|
| "Sender ID … not among the approved sender names" | Run the connection test; use a name from the list returned |
| Messages stay QUEUED or RETRY_PENDING | SMS channel enabled? Daily or per-minute limit reached? Last error on the page |
| Status stays SUBMITTED | The send-status job runs every automation interval, at most every `sms.status_poll_minutes`; the provider queues messages for up to a minute |
| "The provider's OTP service is not enabled" | OTP is available only after the provider has verified the business; it may also have been paused after unusual sending |

## 11. Production activation checklist

1. Provider business identity verified (Smartfore Lending, a business of Venture Vault Investments Limited, company
   registration 120241001675, as published on its website).
2. Privacy policy, data processing terms, contact-data and message retention, hosting and data location, security
   controls and incident notification commitments reviewed.
3. Institutional sender ID approved through the provider.
4. Service authority to transmit institutional messages, and Zambian data protection obligations, confirmed.
5. Real tests completed with synthetic accounts and test numbers.
6. The three activation checks recorded on the configuration page. SMS cannot be enabled in production before this.
