# ZPS-OMS comprehensive codebase audit (v0.19 baseline)

> Phase 1 of the owner's audit, documentation and communications directive (29 Nov 2026). Branch
> `dev/v0.19-audit-notifications-dir`, starting from `main` at `96fa406` (v0.18.2). Every finding below was established
> by inspecting the repository, the database or a tool run on 29 Nov 2026, not taken from earlier reports. Synthetic
> data only.

## 1. Method

| Area | How it was checked |
|---|---|
| Repository | Structure, branches, commit history, GitHub issues #1–#19 (state read from GitHub), CI history |
| Source | `scripts/code-audit.mjs` (added in this phase): import cycles, unused exports, domain entry points without a recognised authorisation guard; every flagged item reviewed by hand. Report: [static-code-audit.md](static-code-audit.md) |
| Dependencies | `npm audit` |
| Database | `information_schema` on the beta database: tables, engines, primary keys, foreign keys and their indexes |
| Security | Cookie flags, password hashing, CSP and frame headers, rate limiting and lockout, authorisation placement |
| Tests | Full unit/integration run, browser specs, route audit, CI |
| Documentation | Inventory against the 26 required documents; drift between documents and code |

## 2. Baseline facts

| Item | Value |
|---|---|
| Source files (src) / lines | 272 / 31,403 |
| Pages / route handlers / exported server actions | 117 / 8 / 122 |
| Domain modules (`src/server/domain`) | 54 |
| SQL migrations | 24 (`001`–`024`), checksummed, forward-only |
| Database | 110 tables, all InnoDB, all with a primary key; 228 foreign keys, every one indexed |
| Permissions / roles | 103 permission codes; 31 roles in four levels (DEC-072) |
| Unit and integration tests | 303 in 42 files, all passing (29 Nov 2026) |
| Browser tests | 44 Playwright tests in 12 specs |
| `npm audit` | 0 known vulnerabilities (0 low, 0 moderate, 0 high, 0 critical) |
| Runtime dependencies | 7 (`mysql2`, `next`, `pdfkit`, `react`, `react-dom`, `server-only`, `zod`), all free |
| CI | GitHub Actions CI #15 and CodeQL #7 passed on `96fa406` |

## 3. Findings

Severity: **High** affects security or correctness of records; **Medium** affects reliability, maintainability or a
stated requirement; **Low** is hygiene. "Status" refers to this branch.

### 3.1 Architecture and code

| # | Finding | Severity | Evidence | Action |
|---|---|---|---|---|
| A-1 | Authorisation is in the domain layer throughout. Every exported domain function that takes an actor calls a permission/authority helper, a scope helper, an office-held check, or a guarded getter, or reads only the actor's own data. | — (confirmed) | `static-code-audit.md`: 0 unguarded after review of 109 initially flagged functions | None |
| A-2 | No import cycles among application files. | — (confirmed) | Tarjan SCC over value imports | None |
| A-3 | `command.ts` (1,115 lines) holds offices, relationships, acting appointments, directives, reports, conflicts and appointment-access policy. | Medium | Largest file | Split only where new work touches it; the DIR is a separate module and reuses the public reporting helpers, so `command.ts` does not grow |
| A-4 | `assignments.ts` (840) and `manpower.ts` (813) are large but cohesive (one business area each). | Low | Size inventory | Keep; deployment notifications go in a separate module |
| A-5 | `assignmentQueue` loads every submitted request and filters by scope in JavaScript. | Low (performance) | `requests.ts` | Acceptable at current volumes; recorded for the scaling review |
| A-6 | Six exports are referenced nowhere: `PublicHero`, `SectionTitle`, `btnDanger` (UI helpers), `canRegister` (correspondence), `endTechnical` (technical posts), `trainingHistory` (training). | Low | `static-code-audit.md` | `endTechnical` and `trainingHistory` are domain capabilities not exposed in the UI (partial implementation, not dead code): kept and listed in Known Limitations. The UI helpers are kept until a UI clean-up is approved |
| A-7 | The in-application notification entry point `notify()` is the single place every module raises a notice. | — (strength) | `core.ts` | The unified email/SMS engine is attached here, so every existing event gains external channels without per-module changes |
| A-8 | A job engine with run records, retries, back-off and a MySQL named lock already exists. | — (strength) | `jobs/engine.ts` | Reminders and the notification outbox run as engine jobs |

### 3.2 Database

| # | Finding | Severity | Action |
|---|---|---|---|
| D-1 | Referential integrity is complete: no table without a primary key, every foreign key indexed (InnoDB). | — (confirmed) | None |
| D-2 | Effective-dated history is used for organisation lines, appointments, reporting relationships and Service Numbers; history is end-dated, never deleted. | — (confirmed) | New tables follow the same rule |
| D-3 | Migrations are checksummed and forward-only; a modified applied migration stops start-up. | — (confirmed) | New schema goes in `025+` |
| D-4 | Timestamps are `CHAR(24)` ISO strings and dates `CHAR(10)`, consistently. | Low | Kept for consistency |

### 3.3 Security

| # | Finding | Severity | Action |
|---|---|---|---|
| S-1 | Passwords: scrypt with per-user salt; account lockout; session cookie `httpOnly`, `sameSite=strict`, secure outside local development. | — (confirmed) | None |
| S-2 | CSP with `frame-ancestors 'none'`, `X-Frame-Options: DENY`; production and development probes passed (53/53, 51/51 at v0.18.0). | — (confirmed) | Re-run in Phase 10 |
| S-3 | External notifications have been disabled by DEC-013. The new directive requires SMTP and SMS. | Medium (decision) | DEC-107: the channels are implemented but stay **disabled until the platform owner configures and enables them**; secrets only in environment variables, never in the database or GitHub |
| S-4 | No documented signature on Africa's Talking delivery-report callbacks. | Medium | The callback URL carries a secret token compared in constant time; unknown message ids are ignored |
| S-5 | The private beta credentials manifest still lists passwords of accounts deleted under DEC-106 (they no longer work). | Low | Reported to the owner; not read by the developer agent |

### 3.4 Institutional fit and scope

| # | Finding | Action |
|---|---|---|
| I-1 | Command authority comes from offices (DEC-074–077); Superadmin is outside the Police structure; Technical Services officers hold no command authority. Confirmed by tests (`structure-separation`, `escalation`, `command-*`). | Preserved |
| I-2 | Closed issues re-verified: #1 (31 roles, 31 active in the database) and #2 (all five Company Commanders report to Staff II). | Remain closed |
| I-3 | Kamfinsa structure, Section classes (FUNCTIONAL / OPERATIONAL) and the five operational Sections are seeded and tested. | Preserved |
| I-4 | No Daily Incident Report exists. The existing office-to-office reporting (DEC-076) provides the recipient rules (`designatedRecipients`, `holdersOf`). | Phase 6 builds the DIR as its own record type on those rules |
| I-5 | Deployment lifecycle: duty-area assignments already cover approval, commencement, renewal (extension), release/completion, transfer (redeployment) and cancellation, without location data. Missing: deployment type, default durations, expected completion date, recall, reminders and officer notifications. | Phase 7 extends the assignment module |
| I-6 | Africa's Talking's published network list includes no Zambian network. | Its adapter is implemented to the published API, but Zambian coverage must be confirmed with the provider before use |
| I-7 | Cost rule (ZMW 0): the code uses free libraries only. Sending real email or SMS needs a provider account, which is the owner's decision. | Recorded in DEC-107 |

### 3.5 Testing

| # | Finding | Action |
|---|---|---|
| T-1 | The browser suite took 1.3 h on this workstation in development mode; three timing failures, all passing on rerun. | Recorded; Phase 10 runs the suite again |
| T-2 | The roster browser test raced the client-side navigation after "Build roster" (`net::ERR_ABORTED`). | Fixed: wait for network idle before navigating (this branch) |
| T-3 | Route audit and probes run against the seeded test database, because the beta database now holds only accounts at first-sign-in. | Kept; documented |

### 3.6 Documentation

| # | Finding | Action |
|---|---|---|
| DOC-1 | Present and current: README, PRD, decision register, assumptions, traceability, data dictionary, database schema, security architecture, threat model, organisational model, command architecture, role architecture, deployment guide, testing strategy, known limitations. | Kept up to date |
| DOC-2 | Missing: DIR workflow, deployment notifications, SMTP, SMS, notification engine, scheduled jobs, troubleshooting, development conventions/maintenance guide. | Written in Phases 2–10 |
| DOC-3 | Drift: README §10 says the password is shown on the sign-in page (removed by DEC-106) and presents the seeded test dataset as if it were the beta environment. | Corrected in Phase 2 |
| DOC-4 | Drift: 10 generated UAT scripts and two architecture documents still use "Mobile Unit Division / SPOM, Kamfinsa" (renamed in DEC-105). | Regenerated/corrected in Phase 2 |

## 4. Prioritised implementation plan

| Phase | Content | Acceptance |
|---|---|---|
| 2 | Documentation drift (DOC-3, DOC-4), development conventions, module headers where missing | Docs match code; tests unchanged and passing |
| 3–5 | SMTP adapter, SMS adapters (Beem, Africa's Talking), transactional outbox attached to `notify()`, per-channel delivery records, retries, idempotency, configuration page (Superadmin), DLR handling | Unit tests with mocked providers: success, invalid credentials, connection failure, retry, one channel failing alone, no duplicates |
| 6 | Daily Incident Report: submission (with incidents / no reportable incident), recipient resolution, acknowledge, comment, return, resubmit, forward, escalate, IG final receipt, accountability dashboard, exemptions, configurable deadline and reminders | Domain tests per action and per refusal; IG has no superior |
| 7 | Deployment type, calendar-month defaults (3 / 6 / 12+), expected completion, recall, reminders (7 d, 3 d, 24 h), commencement and completion notices, redeployment | Domain tests with a fixed clock |
| 8–10 | Dashboards and configuration pages, security tests, full regression, handover | Full regression evidence |

## 5. Outstanding institutional dependencies (unchanged by this audit)

Open GitHub issues: #3–#19 (17 open). Of note for this work: official DIR format and submission deadline (not
supplied: kept configurable, no deadline invented), official identifier formats (#10), production infrastructure (#11),
and the decisions held in #19.
