# Superadmin Command Centre (v0.25, DEC-115)

The Superadmin's technical administration workspace. It is built from the owner directive of 1 Dec 2026; the gap
analysis is in [COMMAND_CENTRE_GAP_ANALYSIS.md](COMMAND_CENTRE_GAP_ANALYSIS.md).

**Where it lives.**

| Part | Location |
|---|---|
| Domain | `src/server/domain/command-centre.ts` |
| Actions | `src/server/actions/command-centre.ts` |
| Dashboard view | `src/app/app/command-centre.tsx` |
| Pages | `/app` (Superadmin only), `/app/platform/alerts`, `/app/platform/studio` |
| Migration | `033_superadmin_command_centre.sql` |

## 1. Chief Platform Custodian

The platform owner account carries the descriptive designation **Superadmin — Chief Platform Custodian**.

- **Responsibilities:**
  - Chief Developer;
  - Chief Designer;
  - Principal Technical Administrator;
  - Platform Security Custodian;
  - System Architecture Steward;
  - Platform Configuration Administrator;
  - Release and Quality Assurance Custodian.
- **The designation grants nothing.** It is display text (`CUSTODIAN` in the domain). It is not a permission, not a
  role, not a Police rank and not a command appointment.
- **Authority is unchanged.** It still comes only from the SUPERADMIN catalogue entry:
  - technical and platform permissions;
  - the account permissions of DEC-113;
  - no `personnel.view`, no `audit.view`, no business approvals, no DIR content.

**Separation of duties.** These rules are enforced by the existing domain checks and repeated on the dashboard:

- no change to one's own access;
- no self-approval of an elevation;
- no alteration or deletion of audit events;
- no Police command authority without a held office.

## 2. Permission matrix (Command Centre)

| Capability | Permission (scope HQ) | Holders |
|---|---|---|
| View every panel, alerts, studio | `platform.view` | Superadmin; HQ Technical Administration (alerts and studio pages) |
| Alert lifecycle, "Check conditions now", "Verify audit chain" | `platform.operate` | Superadmin; HQ Technical Administration (assignable to incidents) |
| Save or reset own layout | `platform.view`; own account only (the user id comes from the session) | Superadmin |
| Test SMTP or Smartfore, configure providers | `platform.configure` (existing page `/app/platform/notifications`) | Superadmin |

- **Dashboard placement.** The Command Centre renders only for the SUPERADMIN role.
- **HQ Technical Administration** keeps its own Security dashboard. It holds `platform.view` and `platform.operate`, so
  it can open the Alerts page and the studio from the navigation and act on alerts. The custodian designation is shown
  only to the platform owner.

## 3. Data rules

- **Real figures only.** Every figure is a query, a recorded provider response or a measurement taken now.
- **Unavailable means unavailable.** A value that cannot be measured is shown as **Not available**. Availability (%)
  is always Not available, because ZPS-OMS has no availability-monitoring source.
- **Health status vocabulary:**
  - ONLINE;
  - DEGRADED;
  - OFFLINE;
  - NOT CONFIGURED;
  - NOT VERIFIED.

  A service is ONLINE only after a recorded successful check: an SMTP test, a Smartfore balance or send success, a
  job run, a verified backup, or an audit verification.
- **Integrations.**
  - Smartfore "accepted" is shown as network acceptance; it is never handset delivery.
  - OTP codes are never stored or shown.
  - No API key or SMTP password leaves the server: there is a test for this.
- **Audit panel.** It shows counts by category and outcome only. Audit contents remain visible only to audit roles.
- **No expensive work on page load.** Audit-chain verification, provider calls and backups run only on an explicit
  action. Alert detection is cheap and runs as a job.

## 4. Alert workflow

**Detection.** Job `platform.alerts`, in the existing engine at every automation interval, and on demand with
"Check conditions now". Alerts are raised for these conditions:

| Condition | Severity |
|---|---|
| No verified backup within `backup.max_age_hours` | CRITICAL if no backup ever, otherwise HIGH |
| No passed restore drill within `backup.restore_drill_days` | MEDIUM |
| Failed job runs (24 h) | HIGH |
| Application errors logged (24 h) | MEDIUM, or HIGH from 20 |
| SMS provider error newer than its last success | HIGH |
| No or low SMS credits | HIGH |
| SMS gateway not configured | INFORMATIONAL |
| SMTP not configured | INFORMATIONAL |
| Failed email or SMS deliveries (24 h) | MEDIUM |
| Audit-chain verification failed | CRITICAL |
| Audit chain not verified for 7 days | LOW |
| Registrations waiting more than 3 days | MEDIUM |
| 20 or more failed sign-ins in an hour | HIGH |
| Maintenance mode on | MEDIUM |
| Release blockers open | INFORMATIONAL |

**Deduplication.** One row per condition key (`uq_alert_key`).

- `occurrences` counts separate episodes: the condition clears, then returns.
- `first_seen_at` and `last_seen_at` keep the timing.
- `condition_active` and `cleared_at` reflect the condition, independently of the workflow status.

**Lifecycle.**

```
NEW → ACKNOWLEDGED → ASSIGNED → INVESTIGATING → RESOLVED → CLOSED
```

- **Assign** is possible from any open state, only to an account holding a technical platform role.
- **Resolve** needs a note (at least 5 characters).
- **Close** is refused while the condition still holds.
- **Reopen** moves RESOLVED back to INVESTIGATING and needs a note.
- **A recurrence** of a RESOLVED or CLOSED alert reopens it as NEW.
- **Records.** Every step adds a row to `platform_alert_events` and an audit event `platform.alert.<op>`.

**What an alert never contains.** Alerts hold technical metadata only: no Police operational content.

## 5. Audit verification

"Verify audit chain" runs the existing `verifyAuditChain()` and stores the result in `audit_verifications`:

- requested by;
- time and duration;
- events checked;
- result and the first break.

It also audits `audit.chain.verify`. A repeat within one minute is refused, to avoid load.

The dashboard shows the latest stored result and never re-verifies on page load. The independent operations tool
`npm run verify:audit` remains available.

## 6. Dashboard configuration

**Stored per account.** `dashboard_preferences` holds one JSON value per account, validated by a strict schema:

- the order of the 12 panels;
- hidden panels;
- the chosen quick actions (from a fixed list of 10 real routes);
- density: comfortable or compact.

**Safety.** No CSS, HTML or script is accepted. One account's layout never affects another.

**Editing.** Edit it on the studio page (`#layout`). Reset restores the default.

## 7. Developer & Design Studio

`/app/platform/studio`, read-only stewardship.

- **Development overview:**
  - version, environment and Node version;
  - the commit and branch, read from `.git` on the host, or Not available;
  - repository link: only a public `https://github.com/...` address, never a URL with credentials;
  - GitHub integration: NOT CONFIGURED (no token). Build, pull-request and issue status are read in GitHub.
- **Development quality.** `QUALITY_EVIDENCE` in `release.ts` lists only runs that really happened, with their run
  reference. A check recorded for an earlier version is labelled "(earlier version)", never as a current pass.
- **Release status.** The engineering stage, the blockers and the institutional decisions.
- **Design tokens.** Read from the `@theme` block of `src/app/globals.css`. Changes go through the repository.
- **Technical documentation.** Links into the repository.
- **Not provided, by design (directive §3.3):**
  - a code editor, a terminal or a SQL console;
  - arbitrary CSS or HTML;
  - a deployment button;
  - shared, application-wide appearance editing.

## 8. Not implemented or awaiting infrastructure

| Item | State |
|---|---|
| Availability (%) and historical CPU, memory and disk graphs | Not available: needs an external monitoring service (#11) |
| GitHub build, pull-request and issue feed | Not configured: needs a read-only, permission-scoped token |
| Custom date range for trends | Not implemented (24 h, 7, 30 and 90 days are available) |
| Pause and resume of individual jobs | Not implemented: the engine has no per-job pause; jobs remain idempotent and are re-run from Platform administration |
| Shared design configurations with preview | Not implemented: design changes go through the repository |
| Live SMTP and Smartfore sending | Awaiting the SMTP account, and Smartfore credits and sender ID (#20) |
