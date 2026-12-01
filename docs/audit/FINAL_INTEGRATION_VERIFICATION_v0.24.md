# Final integration verification (v0.24)

Run on 1 Dec 2026, against synthetic databases only. No credential appears in this report or in the logs it quotes.

## 1. Smartfore Bulk SMS and OTP (#20)

The owner states that the Smartfore account is approved and activated.

**Configuration.**

- The live API key is configured by the owner in `.env.local`: 48 characters, live prefix, git-ignored, never
  committed.
- `ZPS_SECRETS_KEY` is not set on the workstation, so the key is read from the environment rather than from the
  encrypted store. Both are supported.

**Live connection test.** `GET /balance` was called through the application's adapter (`smartforeBalance`), against
the synthetic release database:

| Check | Result (1 Dec 2026, 01:57 UTC) |
|---|---|
| Connectivity and TLS to `bulksms.smartforelending.com` | **Passed** |
| Authentication with the configured key | **Passed** (HTTP 200, `ok: true`) |
| Rate-limit headers | 119 of 120 requests remaining |
| Account balance | **0 credits** |
| Approved sender IDs returned by the provider | **None** (empty list) |

**What follows from this.**

- **Messages cannot be sent yet.** With no credits and no approved sender name, a live SMS or OTP cannot succeed.
  The provider would refuse with HTTP 402 (no credits) or HTTP 422 (unapproved sender).
- **The application already handles this safely:**
  - SMS dispatch refuses a sender ID that is not in the provider's approved list (`providerProblems`);
  - no credits produces a retry with back-off and an alert to technical administrators;
  - nothing is reported as sent.
- **No live message was sent**, and none should be until the account holds credits and an approved sender ID.
- **The owner chose to name a consenting test recipient.** That test can run once the account is ready.
- **The application is not at fault.** The connection, authentication and response handling all work against the
  live provider. What blocks live sending is **account configuration at the provider**: buy credits and have the
  institutional sender name approved.

**Verified with a mocked provider** (`tests/smartfore.test.ts` 11, `tests/dir-delivery.test.ts` 16,
`tests/registration.test.ts` OTP case): submission body, network-acceptance statuses (never DELIVERED), multipart
GSM-7 and UCS-2 counting, no truncation, insufficient credits, invalid numbers, timeouts, retries without duplicates,
channel independence, OTP throttling, expiry and lock.

**To complete the live verification** once the account holds credits and an approved sender ID:

1. On `/app/platform/notifications`, set the provider to SMARTFORE and the sender ID to the approved name.
2. Run the connection test there.
3. With the consenting test recipient's number, send one test message and one OTP.
4. Record the masked recipient, the provider reference, the timestamp, the response and the actual segment count in
   #20.

## 2. Email (SMTP)

SMTP is not configured on the workstation: `smtp.host` is empty, and no SMTP credentials are in `.env.local`. **No
live SMTP test was possible.** The adapter is verified against a mocked transport (`tests/notification-engine.test.ts`,
`tests/dir-delivery.test.ts`), covering acceptance, authentication failure, connection failure, retries and channel
independence.

The live test is pending the platform owner's SMTP account: configure it on `/app/platform/notifications`, then
use "Send test message".

## 3. DIR full-content delivery (DEC-111)

Verified with mocked email and SMS (`tests/dir-delivery.test.ts`, 16 tests). The same authoritative text reaches the
DIR inbox, email and SMS, with:

- integrity checked by hash;
- multipart segment counting;
- the cost estimate confirmed before submission;
- the classification policy;
- send-time checks;
- no truncation;
- independent retry for each channel.

A live delivery depends on sections 1 and 2.

## 4. Scheduler and jobs

- **Locking.** The in-process scheduler takes a MariaDB named lock (`GET_LOCK('zps_oms_jobs:<db>', 0)`), so with
  several application instances only one runs the jobs at a time. The others skip that run (`runAllJobs` returns null).
- **Tests.** Job behaviour is covered by `tests/automation.test.ts` and the job tests in the notification, DIR and
  deployment suites.
- **Hosting.** The scheduler needs a **long-running Node.js server process**. A serverless deployment would not run
  it; that would need an explicit design decision and an external trigger.

## 5. Malware scanning (#12)

No scanner is configured. In production, document uploads are refused until a supported scanner (`clamd`) is
configured, and the configuration check warns about this. This is an external dependency: an approved service is
required.
