# Superadmin Command Centre — gap analysis (Phase 1)

Prepared 1 Dec 2026 on branch `feature/v0.25-superadmin-command-centre`, from `main` at `2c0c847` (v0.24.0). It
compares the existing Superadmin dashboard with the owner's Command Centre directive and design reference.

## 1. What exists today

**Dashboard.**

- `/app` renders `CommandOverview` (shared by every role) and then `PlatformDash`.
- The Superadmin is the only role with `dashboard: "PLATFORM"`. HQ Technical Administration uses `SECURITY`.

**Live data already available.**

| Source | What it holds |
|---|---|
| `overview.systemStatus` | Database latency, job freshness and failures, latest verified backup, maintenance mode |
| `platform.platformOverview` | Migrations, last run of each job, recent runs, backups, error log, settings |
| `job_runs` | Every automation run (the in-process engine, `jobs/engine.ts`) |
| `backup_runs` and `backup_restore_checks` | Backups and restore drills |
| `login_attempts`, `sessions`, `users` | Authentication and account state |
| `officer_registrations` | Registration lifecycle (DEC-113) |
| `notification_deliveries` | Channel-specific delivery state: IN_APP, EMAIL, SMS |
| `otp_requests` | OTP lifecycle (the code is never stored) |
| `app_settings` `sms.*` / `smtp.*` | Provider configuration, last balance, last success and error |
| `audit_events` | Hash-chained audit; `verifyAuditChain()` |
| `release.ts` | Engineering stage, evidence, blockers, institutional decisions |

**Superadmin permissions (catalogue).**

- Has: `platform.view`, `platform.configure` and `platform.operate`; `security.view`; `health.view`; the IAM and
  account permissions; `tenant.*`; `org.view` and `org.propose`.
- Does **not** have: `audit.view`, `personnel.view`, business approvals, or DIR content.

## 2. Gaps against the directive

| Area | Gap | Plan |
|---|---|---|
| Identity | No Chief Platform Custodian designation | Designation and responsibilities shown for the platform owner; descriptive only, never a rank, office or permission |
| KPIs | Six generic tiles; no pending registrations, sessions, failed logins; no honest uptime | Eight real KPIs; availability shown as NOT AVAILABLE because no monitoring source exists |
| Alerts | None. The "Alerts" seen in the reference image are decorative | New `platform_alerts` and `platform_alert_events` (migration 033): derived from real conditions, deduplicated, with an audited lifecycle (NEW → ACKNOWLEDGED → ASSIGNED → INVESTIGATING → RESOLVED → CLOSED) |
| Health | Six rows; PDF, RBAC and email shown as "Online" without a check | Per-component status ONLINE / DEGRADED / OFFLINE / NOT CONFIGURED / NOT VERIFIED, from real checks or settings only |
| Security | Nothing on the dashboard | Failed logins, locked accounts, active sessions, denied security events, privileged changes, 30-day sign-in trend |
| Provisioning | Only a user count | Registration lifecycle counts, account states, temporary credentials, access reviews, expiring acting appointments |
| Integrations | Only on `/app/platform/notifications` | Panel: SMTP, Smartfore (balance from the last provider response, sender ID), OTP and channel delivery metrics; actions use the existing adapters |
| Automation | Failures count only | Registered jobs, runs and failures, average duration, next run, recent history; existing engine only |
| Audit | Shown only to `audit.view` roles | Metadata counts (no content) and a recorded **Verify audit chain** action (new `audit_verifications`) |
| Infrastructure | None | Host CPU (sampled), memory, disk of the application volume, process uptime, DB connections, size and latency; NOT AVAILABLE when a measurement fails |
| Analytics | Generic 30-day activity | Command Centre trends with 24 h / 7 / 30 / 90-day filters from real aggregates |
| Modules | Hard-coded 17 in the page | Module catalogue in `src/lib/modules.ts`; count derived from it; maintenance mode shown |
| Customisation | None | Per-user `dashboard_preferences` (widget visibility and order, density); never shared across accounts |
| Developer & Design Studio | None | `/app/platform/studio`: version, commit, release record, recorded quality evidence, design tokens (read-only), documentation links; GitHub NOT CONFIGURED (no token) |

## 3. Deliberate limits

These follow the directive's own security sections.

- No browser code editor, terminal, SQL console, arbitrary CSS or one-click deployment. Shared design changes go
  through the repository and pull requests.
- No audit, DIR, personnel or message **content** on any Command Centre panel: counts and metadata only.
- No new permission and no widened role.
- No second scheduler: alerts refresh through a new job in the existing engine, and on demand.
- Expensive checks run only on an explicit action, never on dashboard load:
  - audit-chain verification;
  - backup;
  - provider balance refresh.
