# Handover — v0.19.0 (audit, documentation, notifications, DIR, deployments) and v0.20.0 (Smartfore)

Branch `dev/v0.19-audit-notifications-dir` (not yet merged to `main`). Synthetic data only. Dates are 29–30 Nov 2026.

## 1. Deliverables (owner directive, Part X §34)

| # | Deliverable | Where |
|---|---|---|
| 1–5 | Repository audit, code quality, security, architecture, database findings | [CODEBASE_AUDIT_v0.19.md](CODEBASE_AUDIT_v0.19.md), [static-code-audit.md](static-code-audit.md) |
| 6–7 | Documentation and commenting improvements; files refactored | §3 below; CHANGELOG 0.19.0 |
| 8 | SMTP configuration and integration | `src/server/integrations/email.ts`; [SMTP.md](../integrations/SMTP.md) |
| 9 | SMS gateway integration | `src/server/integrations/sms.ts`; [SMARTFORE_BULK_SMS.md](../integrations/SMARTFORE_BULK_SMS.md), [SMS_PROVIDERS.md](../integrations/SMS_PROVIDERS.md) |
| 10 | Unified notification engine | `src/server/domain/notifications.ts`; [NOTIFICATION_ENGINE.md](../integrations/NOTIFICATION_ENGINE.md) |
| 11 | Email and SMS template library | `src/server/domain/notification-templates.ts` (45 templates; owner overrides) |
| 12–14 | Daily Incident Report workflow, upward reporting and escalation, IG-level view | `src/server/domain/daily-reports.ts`, `/app/dir/*`; [DAILY_INCIDENT_REPORT.md](../workflows/DAILY_INCIDENT_REPORT.md) |
| 15–16 | Deployment notification workflow; durations and reminders | `src/server/domain/deployments.ts`; [DEPLOYMENT_NOTIFICATIONS.md](../workflows/DEPLOYMENT_NOTIFICATIONS.md) |
| 17 | Notification delivery tracking | `/app/platform/notifications` (delivery log, statistics, history) |
| 18 | Database migrations | 025–029 |
| 19 | Automated test coverage | §4 |
| 20 | Developer documentation | [CONVENTIONS.md](../development/CONVENTIONS.md), [TROUBLESHOOTING.md](../TROUBLESHOOTING.md), integration and workflow guides |
| 21–22 | GitHub issues; commit references | #17 (master), #19, #20 (Smartfore, new); commits 6ffba4b … b9415fd |
| 23 | Regression results | §4 |
| 24 | Outstanding institutional decisions | §5 |
| 25 | Beta-readiness assessment | §6 |

## 2. Decisions

DEC-107 (email and SMS, supersedes DEC-013), DEC-108 (Daily Incident Report), DEC-109 (deployments), DEC-110 (Smartfore,
OTP, encrypted credentials, bulk SMS).

## 3. Main changes to existing code

| File | Change and reason |
|---|---|
| `domain/assignments.ts` | Deployment type, duration and expected completion; recall; notices on each transition |
| `domain/core.ts`, `audit.ts`, `sessions.ts`, `auth/*`, server actions | File headers explaining intent and security decisions |
| `actions/auth.ts`, profile page | Misleading "username" wording corrected: sign-in is by Service Number |
| `domain/recruits.ts` | Schools found by their head office (they sit under different Divisions since DEC-105) |
| `domain/iam.ts`, `requests.ts`, `command.ts`, `training.ts`, `jobs/engine.ts` | Email/SMS events alongside the existing in-app notices |
| `db/beta-reset.ts` | Removes removed accounts' notification data |
| `.gitignore` | `coverage/` anchored to the root (it hid a source page) |

## 4. Regression results (actual runs)

| Check | Result | Baseline (v0.18.2) |
|---|---|---|
| Type check, lint | Clean | Clean |
| Unit and integration | **354/354** (47 files) | 303/303 (42 files) |
| Browser (Playwright, 47 tests) | Full run: 37 passed, 3 failed, 7 not run behind them. Of the three: one assertion fixed (DIR spec), two development-mode timing failures. Reruns: daily-reports and flows pass; reflow 6/6 | 44/44 |
| Accessibility (axe, every role's dashboard and Help, DIR pages) | Passed in the full run | Passed |
| Reflow (320–1024 px) | 0 overflowing pages, after fixing 2 defects found in new pages | 0 |
| Production build | Passed | Passed |
| Security probes | Production build **53/53**; development **51/51** | 53/53, 51/51 |
| Load test (production build) | **PASS** | PASS |
| Audit chain | Beta database 50,581 entries, test database 680 entries: no break | 0 mismatches |
| `npm audit` | 0 vulnerabilities | 0 |
| Route audit (every synthetic account, every route) | **0 server errors** ([route-audit.md](../evidence/route-audit.md), 30 Nov 2026) | 0 server errors |

The browser suite was not re-run end to end in one pass after the final fixes. Each failing file was re-run on its own
and passed.

## 5. Outstanding institutional and external dependencies

- **Daily Incident Report.** The official format and the submission deadline. The deadline is configurable and stays
  empty until supplied.
- **Smartfore.** Provider verification, sender-ID approval, institutional approval, and an account with credits and OTP
  enabled for live tests (#20). The owner has a key; it has to be configured by the owner, as the developer agent does
  not enter credentials.
- **Bulk SMS.** Confirmation of which roles may send it.
- **Privileged MFA.** A decision on the method (authenticator app or hardware key).
- **Training structure.** The decisions held in #19.
- **Earlier external items still open.** Production infrastructure (#11), official identifier formats (#10),
  penetration test and DPIA (#13), malware scanning (#12; DIR attachments wait for it).

## 6. Beta-readiness assessment

The DIR, deployment notifications and in-application notices are **ready for beta testing with synthetic accounts**.
Email and SMS are implemented and tested against mocked providers, but **disabled** until the platform owner
configures them. Real SMS and OTP need the Smartfore dependencies in §5. Nothing here is ready for production use with
real personnel data; that needs the production prerequisites and approvals in §5 and in KNOWN_LIMITATIONS.
