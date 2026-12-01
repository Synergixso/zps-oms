# Requirements Traceability Matrix — ZPS-OMS

Status key: **Implemented** (code + automated test) · **Implemented (manual)** (code + manual/HTTP evidence only) · **Partial** · **Not implemented** · **Needs approval**.

| Req ID | Source | Requirement | Implementation | Verification | Status |
|---|---|---|---|---|---|
| SCOPE-01 | Directive §3 (supersedes Prompt C) | HQ, 10 divisions, districts, stations, posts, formations and sub-units | `org_units` types, `org_type_rules`, closure, seed | seed test (hierarchy + closure) | Implemented |
| SCOPE-02 | Prompt C4 | No excluded capabilities | No modules; allowlists; term screening | prohibited-class test; review | Implemented |
| M01-01 | PRD §7.1 | Stable IDs, effective-dated names/relationships | `org.ts`, schema | TS-15 | Implemented |
| M01-02 | PRD §7.1 | Approval workflow for structural change | propose/decide/apply | TS-15 | Implemented |
| M01-03 | PRD §7.1 | No deletion of historical units | deactivate + end-date | TS-15 | Implemented |
| M01-04 | PRD §7.1 | Evaluate against structure valid at the time | `listOrgUnits(asAt)` | TS-15 | Implemented |
| M01-05 | PRD §7.1 | Temporary attachments / acting arrangements | — | — | Needs approval |
| M02-01 | PRD §7.2 | Unique individual accounts, no shared/self-registration | `provisionUser`, no signup route | WF identity | Implemented |
| M02-02 | PRD §7.2 | Identity separate from role and org assignment | `users` / `role_assignments` | TS-09/10 | Implemented |
| M02-03 | PRD §7.2 | Expiry + justification for temporary access | `requiresExpiry`, justification | TS-10 | Implemented |
| M02-04 | PRD §7.2 | Access review, disable, revoke, transfer | `iam.ts` | TS-10, WF identity | Implemented |
| M02-05 | PRD §7.2 | Cannot broaden access via URL/payload/ID | `policy.ts` | TS-02/04, route audit | Implemented |
| M02-06 | PRD §7.2 | MFA / approved IdP | — | — | Needs approval (DEC-005) |
| FR-WF-001 | PRD §7.3 | Create with approved category & owning org | `createDraft` | TS-02, WF validation | Implemented |
| FR-WF-002 | PRD §7.3 | Route per delegated authority; no self-approval | `canApprove`, steps | TS-03, TS-11 | Implemented |
| FR-WF-003 | PRD §7.3 | Submit/return/approve/reject/cancel/close | `TRANSITIONS` | WF tests | Implemented |
| FR-WF-004 | PRD §7.3 | Record actor, time, decision, reason, version | `request_actions` | WF lifecycle | Implemented |
| FR-WF-005 | PRD §7.3 | Requester sees status & next action | detail page | Manual (browser) | Implemented (manual) |
| FR-WF-006 | PRD §7.3 | Escalation of overdue items | overdue lists, no external send | Manual | Partial (no automatic escalation routing) |
| FR-WF-007 | PRD §7.3 | No editing after approval/closure except controlled reopen | `updateDraft` guard, REOPEN | TS-12 | Implemented |
| M04-01 | PRD §7.4 | Vehicle register, admin fields only | `fleet.ts` | WF fleet, review | Implemented |
| M04-02 | PRD §7.4 | Maintenance lifecycle, workshop referral, completion | `maintenanceAction` | WF fleet | Implemented |
| M04-03 | PRD §7.4 | Reminders for due dates | due-date monitor (dashboard) | Manual | Partial (no scheduled reminder notifications) |
| M04-04 | PRD §7.4 | No GPS/location/routes/mission | schema has no such fields | review | Implemented |
| M05-01 | PRD §7.5 | Allowlisted categories, unique tag | `registerAsset` | WF asset | Implemented |
| M05-02 | PRD §7.5 | Issue/return/transfer/inspect/repair/disposal with references | `assetAction` | WF asset | Implemented |
| M05-03 | PRD §7.5 | Never overwrite history | `asset_events` before/after | WF asset | Implemented |
| M06-01 | PRD §7.6 | Role-specific dashboards | `/app` variants | route audit, manual | Implemented (manual) |
| M06-02 | PRD §7.6 | Aggregate default; drill-down needs permission | aggregates; record views scoped | TS-01 | Implemented |
| M06-03 | PRD §7.6 | Report definitions with owner/fields | `REPORTS`, `report_definitions` | TS-14 | Partial (owners DEC-012) |
| M06-04 | PRD §7.6 | Exports logged | `report_exports` + audit | TS-14, HTTP check | Implemented |
| M09-01 | Prompt F | In-app notifications; external disabled | `notify`, setting | WF lifecycle | Implemented |
| M10-01 | PRD §7.9 | Auth, IAM, business, export, config events | `audit()` calls | TS-13, review | Implemented |
| M10-02 | PRD §7.9 | Append-only / tamper-evident | triggers + hash chain | TS-13 | Implemented |
| M10-03 | PRD §7.9 | No secret logging | key redaction; no secrets exist | review | Implemented |
| M10-04 | PRD §7.9 | Audit search & export | `/app/audit`, export route | Manual | Implemented (manual) |
| M11-01 | Prompt F | Health, DB, config, release | `/app/platform` | route audit | Partial (no backup/job monitoring) |
| M16 (M07) | Directive 27 Nov §6 | Administrative scheduling and availability | `schedule.ts`, `/app/calendar`, job `schedule.event-reminders` | `scheduling-correspondence` tests; `e2e/admin-records.spec.ts`; route audit | Implemented and verified (DEC-068) |
| M17 (M08) | Directive 27 Nov §6 | Administrative correspondence management | `correspondence.ts`, `/app/correspondence`, job `correspondence.follow-ups` | `scheduling-correspondence` tests; `e2e/admin-records.spec.ts`; route audit | Implemented and verified; production document storage needs malware scanning (DEC-068) |
| M02-S | Directive 27 Nov §6 | Session management and authentication history | `account-activity.ts`, profile and account pages | `account-activity` tests; `e2e/admin-records.spec.ts` | Implemented and verified |
| REL | Directive 27 Nov §2, §15 | Release lifecycle, institutional status, environments, production baseline | `lib/release.ts`, `lib/environment.ts`, `lib/identifiers.ts`, `seed-baseline.ts`, `/setup` | `release`, `identifiers`, `production-setup` tests | Implemented and verified (DEC-069) |
| WEB-M | Directive 27 Nov §3 | Public Modules page removed; navigation order | `public-chrome.tsx`, redirect in `next.config.ts` | `e2e/public-site.spec.ts` | Implemented and verified |
| NFR-002 | PRD §12 | p95 targets after load model; low bandwidth | paged notification centre; small server-rendered pages (≤ 25 KB gzip HTML) | `npm run test:load`: 0 server errors at 1/10/25 users; back-office p95 ≈ 0.9 s at 10 users (local) | Baseline met against provisional budgets (DEC-066); production targets need the Service load model |
| NFR-003 | PRD §12 | Scalability | scoped, indexed queries; paged lists | load baseline at 25 users (throughput ≈ 18–20 req/s, single Node process, 4 CPUs) | Baseline only; capacity test on target infrastructure required |
| NFR-005 | PRD §12 | Security testing | threat model (T1–T21), negative tests, nonce CSP (DEC-067), CI dependency audit | access-control tests; `tests/csp.test.ts`; `e2e/csp.spec.ts` stored-XSS simulation | Partial (no penetration test) |
| NFR-006 | PRD §12 | WCAG 2.2 AA | semantic, labelled, focus; label-in-name; contrast; keyboard-reachable scroll regions; phone-width review | axe-core scan, 62 page views, 0 violations; reflow at 320 px, 200 % zoom and tablet widths, 116 pages, 0 overflows; A4 print 7 pages, 0 findings; phone review 27/27 | Automated rules and reflow met; manual review (keyboard, screen reader) still required |
| NFR-008 | PRD §12 | Typed contracts, modular, tested | TS strict, Zod, 34 tests | tsc, vitest | Implemented |
| NFR-010 | PRD §12 | Auditability | audit + histories | TS-13 | Implemented |
| NFR-012 | PRD §12 | Africa/Lusaka, ZMW | formatting helpers | Manual | Implemented (manual) |
| NFR-013 | PRD §12 | Retention per approved schedule | — | — | Needs approval (DEC-019) |
| UI-01 | Prompt I1 | Exact crest, object-fit contain | `<Crest>` | SHA-256 match | Implemented |
| UI-02 | Prompt I2 | Green/white/blue band | `.zp-band` | Manual | Implemented |
| UI-03 | Prompt I4 | Responsive + A4 print | layout, `@page` | Manual 375 px check | Partial (tablet/print not formally tested) |
| PUB-01 | Prompt H | Six public pages, no registration, no invented contacts | `(public)/*` | Manual | Implemented |
| ROLE-DSO | Prompt D4/T2 | "Division Staff Ops" role and dashboard | `DIVISION_STAFF_OPS` | TS-03 | Implemented |
| ZERO-01 | Prompt N | ZMW 0 | free/local only | checklist | Implemented |

## Master Directive acceptance criteria (Phase 3)

| Criterion | Requirement | Implementation | Verification | Status |
|---|---|---|---|---|
| A | Hierarchical organisation and access boundaries | `org.ts` (closure rebuild, cycle refusal), `policy.ts` SUBTREE scope | seed test; auth-scope test "SUBTREE coverage…"; route audit | Implemented |
| B | Officer registered once with home unit; duplicates prevented | `personnel.ts` registerPersonnel (unique service number, similar-name confirmation), memberships | personnel-assignments tests (criterion B) | Implemented |
| C | Operations staff initiate and route manpower requests | `manpower.ts` create/submit/review/approve, setRequirement | manpower test (criterion C); e2e roster flow | Implemented |
| D | Contributions consolidated into a roster without retyping | buildRoster from accepted contribution entries (registry ids, snapshots) | manpower test (D); e2e roster flow | Implemented |
| E | Duplicates, conflicting assignments and outdated records detected | validateVersion; eligibilityOf | manpower test (E) | Implemented |
| F | Assignment linked to personnel record and duty area | `assignments.ts` proposeAssignment/decideAssignment; finaliseRoster | personnel-assignments test (F); e2e assignment flow | Implemented |
| G | Transfer closes old, creates new, preserves history | initiateTransfer → releaseDecision → acceptDecision (one transaction) | personnel-assignments test (G); e2e transfer flow | Implemented |
| H | 365-day tenure; early withdrawal only with approved exception | computeTenure, assertTenureOrException, exceptions (Misconduct always available) | personnel-assignments test (H) | Implemented |
| I | Renewal preserves commencement and sets next review | renewAssignment | personnel-assignments test (I); e2e renewal flow | Implemented |
| J | Tenant and scope isolation | server-side scope filters; loadOr404 | auth-scope tests; route audit (404 / ✕ cells) | Implemented |
| K | Reports and printable personnel lists | reports module; roster print view; CSV exports | e2e roster print/export | Implemented |
| L | Traceable audit events | audit() on every submission, amendment, transfer, approval, renewal, disposition change | manpower and assignment tests assert audit rows | Implemented |
| M | No decorative or non-functional controls | SSO button disabled with explanation; all figures from live queries | review; route audit | Implemented |
| AUTH | Password authentication with lockout | `auth.ts`, sign-in action, temporary passwords | auth-scope tests; e2e login | Implemented |
| RBAC-27 | Three-tier 27-role catalogue (supersedes the 41 roles, DEC-049) | `catalogue.ts`, seed step 003 | auth-scope "defines exactly the 27 roles"; three-tier-roles matrix | Implemented |
| ROLE-WS | Role-specific back offices (27 workspaces) | `workspace-config.ts`, `workspaces.ts`, layout, overview | three-tier-roles tests; route audit; phone review 27/27 | Implemented |
| ROLE-CTX | Controlled context switching | `sessions.ts`, `policy.loadActor`, account menu | three-tier-roles tests; Playwright context-switching journey | Implemented |
| ROLE-TECH | Scoped technical administration; technical roles never approve | `iam.ts` (`user.support`), `platform.operate` | three-tier-roles tests | Implemented |
| STORES | General stores, requisitions, reorder automation, stores reports | `stores.ts`, jobs, reports | three-tier-roles stores tests | Implemented |
| M09-CHAIN | Configurable chains for assignment approval and transfer release | `decision-chains.ts`, migration 009 | decision-chains tests | Implemented |
| M12-SCHED | Scheduled report delivery; native Excel export | `report-schedules.ts`, `lib/xlsx.ts` | report-schedules, xlsx tests | Implemented |
| OPS | Restore drills, health endpoint, strict SQL mode, CI, audit-chain integrity under concurrency | `platform.ts`, `/api/health`, `sql-mode.ts`, `.github/workflows/ci.yml`, `audit.ts` | automation-platform, audit-chain tests; route audit; verify:audit | Implemented (CI not yet observed on GitHub) |

## Audit, communications and daily reporting directive (29 Nov 2026)

| Req ID | Source | Requirement | Implementation | Verification | Status |
|---|---|---|---|---|---|
| AUD-01 | Directive Part I | Comprehensive codebase audit with evidence | `docs/audit/CODEBASE_AUDIT_v0.19.md`, `scripts/code-audit.mjs` | static audit (0 cycles, 0 unguarded), npm audit, schema checks | Implemented |
| DOC-01 | Directive Parts I §4, VII | Code documentation, conventions, troubleshooting | File headers; `docs/development/CONVENTIONS.md`; `docs/TROUBLESHOOTING.md`; integration and workflow guides | review | Implemented |
| COM-01 | Part III §11 | SMTP configuration, connection test, test email, delivery tracking, retries | `integrations/email.ts`, `domain/notifications.ts`, `/app/platform/notifications` | notification-engine tests 3–5, 12–13 | Implemented (real delivery untested: no credentials) |
| COM-02 | Part III §12 | Provider-independent SMS (Beem, Africa's Talking), receipts, retries | `integrations/sms.ts`, callback route | notification-engine tests 8–11; security-communications 1–2 | Implemented (real delivery untested: no credentials) |
| COM-03 | Part III §13, Part VI §26 | Unified engine: linked email and SMS per event, independent channels, idempotency, outbox, statuses | `domain/notifications.ts`, migration 025 | notification-engine tests 2–7, 14 | Implemented |
| DIR-01 | Part IV §14–15 | Daily submission (incidents / no reportable incident), fields, reference, status | `domain/daily-reports.ts`, migration 026, `/app/dir` | daily-reports 1–4 | Implemented (official format pending) |
| DIR-02 | Part IV §16 | Upward workflow by appointment and relationships, parallel recipients, one record, IG final | routing, recipients | daily-reports 5, 9, 10 | Implemented |
| DIR-03 | Part IV §17 | Acknowledge, comment, return, resubmit, forward, escalate, decide; audited | recipient actions | daily-reports 5–8 | Implemented |
| DIR-04 | Part IV §18 | Accountability dashboards; IG Service-level view; exemptions; no misconduct inference | coverage, exemptions, `/app/dir/coverage` | daily-reports 11–12 | Implemented |
| DIR-05 | Part IV §19, Part VI §27 | Configurable deadline and reminders, Africa/Lusaka, no duplicates | reminder jobs | daily-reports 13–14 | Implemented (deadline pending) |
| DIR-06 | Part IV §20 | Email/SMS templates without sensitive content | `notification-templates.ts` | notification-engine 1 | Implemented |
| DEP-01 | Part V §21–23 | Deployment types, calendar-month defaults, no automatic termination | `domain/deployments.ts`, migration 027 | deployments 1–3 | Implemented |
| DEP-02 | Part V §22, §24 | Notices: created, approved, reminders, commencement, extension, completion, recall, redeployment, cancellation | assignment hooks | deployments 3–7 | Implemented |
| SEC-COM | Part VIII §30 | Unauthorised DIR, forwarding, deployment, cross-organisation, secret exposure, notification manipulation, escalation | domain guards | daily-reports 8–10; security-communications 1–5; notification-engine 12–14 | Implemented |

## Smartfore Lending Bulk SMS and OTP integration (29 Nov 2026)

| Req ID | Source | Requirement | Implementation | Verification | Status |
|---|---|---|---|---|---|
| SMF-01 | §2–3 | Endpoints per published API behind a replaceable adapter, with fallback | `integrations/sms.ts` | smartfore 2–5 | Implemented (real calls untested: no account) |
| SMF-02 | §4 | Owner configuration, masked encrypted key, connection test, balance, last success/error, rate limit, statistics, history | `lib/secrets.ts`, `/app/platform/notifications` | smartfore 1–2 | Implemented |
| SMF-03 | §5 | Approved sender ID enforced | `providerProblems` | smartfore 2 | Implemented |
| SMF-04 | §6–7 | Templates A–D, short, no sensitive content, configurable | `notification-templates.ts`, overrides | smartfore 10–11; notification-engine 1 | Implemented |
| SMF-05 | §8 | Controlled bulk SMS: scope, preview, count, credit estimate, confirmation, send ids, status | `domain/bulk-sms.ts`, `/app/communications/bulk` | smartfore 7 | Implemented (roles pending confirmation) |
| SMF-06 | §9 | OTP send/verify, reasons, throttling, no stored code, phone verification without authority | `domain/otp.ts`, profile | smartfore 8–9 | Implemented |
| SMF-07 | §10 | Network-acceptance statuses; never DELIVERED | engine, migration 029 | smartfore 3 | Implemented |
| SMF-08 | §11–14 | Channel independence, idempotency, limits, error classes, alerts, low credit | engine, jobs | smartfore 4–6; notification-engine 2–7 | Implemented |
| SMF-09 | §15, §19.16 | Production activation blocked pending approvals | activation checklist | review | Implemented |

## Full-content DIR delivery by email and Smartfore SMS (30 Nov 2026, DEC-111)

| Req ID | Source | Requirement | Implementation | Verification | Status |
|---|---|---|---|---|---|
| DFD-01 | §1 | One authoritative message; the same text on every channel | `daily_report_messages`, `composeDirMessage` | dir-delivery 1–2 | Implemented |
| DFD-02 | §2 | Independent IN_APP, EMAIL and SMS tasks per message and recipient, automatic | `sendDirMessage`, engine | dir-delivery 1, 6, 11 | Implemented |
| DFD-03 | §3 | Smartfore `POST /sms`, Bearer key server-side, approved sender ID, number from the personnel record, unique reference | `integrations/sms.ts`, `dirSendCheck` | dir-delivery 1; smartfore 2–3 | Implemented (real calls untested: no account) |
| DFD-04 | §4 | Multipart, no truncation, GSM-7/UCS-2, credits, balance, limits, invalid numbers, timeouts | `lib/sms-segments.ts`, engine | dir-delivery 3–8 | Implemented |
| DFD-05 | §5 | Per-channel status, attempts, provider reference and response, no false "delivered", no duplicates | engine, `dirDeliveries` | dir-delivery 9, Smartfore status test | Implemented (at-least-once residual, DEC-107) |
| DFD-06 | §6 | Extends `raise` and the job engine; no competing scheduler | `notifications.ts` | full suite | Implemented |
| DFD-07 | §7 | Sender, recipient, number and classification checks; explicit, audited channel restriction | `withheldFor`, `dirSendCheck`, DIR settings | dir-delivery policy, integrity, 13 | Implemented (labels and policy pending confirmation) |
| DFD-08 | §8 | Separate channel status on the DIR page, provider reference, last attempt, retry of one channel | `/app/dir/[id]` | dir-delivery 9; `e2e/daily-reports.spec.ts` | Implemented |
| DFD-09 | Considerations 1–2 | Cost estimate and confirmation before sending; classification policy for external transmission | `submissionEstimate`, DIR settings | dir-delivery cost, policy | Implemented |

## Officer self-registration and organisational membership (30 Nov 2026, DEC-112)

| Req ID | Source | Requirement | Implementation | Verification | Status |
|---|---|---|---|---|---|
| REG-01 | §1, §6 | Service Headquarters root; Division, District, Station chain as enforced relationships; no orphans or cycles | `membershipPath`, `membershipIntegrity`, org tree | registration 5, 1–4 | Implemented |
| REG-02 | §1.1 | Formation membership separate from the geographical posting | `personnel_formation_memberships` | registration 7 | Implemented |
| REG-03 | §2 | Ten fields in order; conditional, dependent location selectors; no free-text units | `/register`, `resolvePosting` | registration 6; e2e registration | Implemented |
| REG-04 | §3 | Lifecycle, uniqueness, register comparison, manual verification, approval with reason, no self-approval, audit | `domain/registration.ts` | registration 8–9, 13–15, 23, 25 | Implemented |
| REG-05 | §3, §9 | Cellphone verification through provider OTP with expiry and limits | `requestRegistrationOtp`, `verifyRegistrationOtp` | registration 12 | Implemented (live provider untested) |
| REG-06 | §4, §7 | Service Number sign-in; no role from rank or position; dashboard from the role; deny by default | auth, `approveRegistration`, `workspaceFor` | registration 14, 16–17 | Implemented |
| REG-07 | §5 | Technical officers: rank and posting separate from technical role; scoped support; no command or Superadmin | catalogue, `assignRole` | registration 18–22 | Implemented |
| REG-08 | §8 | Review dashboard, applicant confirmation, officer profile, correction requests | pages | registration 24 and corrections; e2e registration | Implemented |

## Officer account management and official structure (30 Nov 2026, DEC-113)

| Req ID | Source | Requirement | Implementation | Verification | Status |
|---|---|---|---|---|---|
| ACM-01 | §2, §11 | Only Superadmin and System Administrators review, approve, activate, create; server-side | catalogue, `domain/registration.ts` | registration: authority (2 tests) | Implemented |
| ACM-02 | §3 | Self-registration lifecycle; Approved and Activated separate; Rejected; Suspended | `submitRegistration`, `approveRegistration`, `activateRegistration` | registration: lifecycle, rejection | Implemented |
| ACM-03 | §3, §12 | Create Officer Account: verification recorded, terms not attributed, temporary password once | `createOfficerAccount`, `/app/admin/registrations/new` | registration: Method 2 (2 tests) | Implemented |
| ACM-04 | §4, §14, §15 | Registration page per reference, 12 fields in order, searchable and hierarchical choices, consent, responsive | `/register`, `registration-form.tsx` | e2e registration; manual check | Implemented |
| ACM-05 | §5 | Ten Provincial Divisions with their published districts, grades and commanding appointments; no duplicates | `db/official-structure.ts` | registration: official structure | Implemented |
| ACM-06 | §6, §7 | Specialised formations independent; postings validated in the tree | `registrationCatalogue`, `resolvePosting` | registration: formation, Station tests | Implemented (formation sub-units beyond existing records pending) |
| ACM-07 | §8 | Existing rank records only; discrepancies flagged | ranks table, OFFICIAL_STRUCTURE.md | registration: ranks | Implemented |
| ACM-08 | §9 | Rank, position and role separate; role never automatic | `checkRequestedRole`, `assignRole` | registration: requested role | Implemented |
| ACM-09 | §10 | Dashboard: overview, queue, create, account management, audit | `/app/admin/registrations`, Users & access | registration: overview; audit tests | Implemented |

## Final audit and production-readiness hardening (1 Dec 2026, v0.24, DEC-114)

| Req ID | Source | Requirement | Implementation | Verification | Status |
|---|---|---|---|---|---|
| REL-01 | Directive, audit phases | Full codebase, dependency, migration, security and documentation audit | `docs/audit/FINAL_RELEASE_AUDIT_BASELINE_v0.24.md`, `FINAL_RELEASE_AUDIT_v0.24.md` | Commands recorded in each report | Implemented |
| REL-02 | Directive, defect resolution | Every in-scope defect fixed test-first with a regression test | D-01–D-09 (`FINAL_DEFECT_REGISTER_v0.24.md`) | `tests/release-hardening.test.ts`, `e2e/reflow.spec.ts`, `e2e/portfolios.spec.ts` | Implemented |
| REL-03 | Directive, regression | Unit, end-to-end (production build), probes, route audit, load, accessibility and reflow | `E2E_PROD=1` Playwright mode, scripts | `FINAL_REGRESSION_TEST_REPORT_v0.24.md` | Implemented |
| REL-04 | Directive, database | Fresh install, idempotent re-run, upgrade equivalence, backup and restore drill | `scripts/verify-migrations.mts`, CI step | `FINAL_DATABASE_AND_MIGRATION_AUDIT_v0.24.md` | Implemented |
| REL-05 | Directive, configuration | `check:config` refuses invalid production configuration, including Employee Number format, secrets key and database TLS | `config-check.ts` | release-hardening D-03 | Implemented |
| REL-06 | Directive, CI | Browser regression and security probes automated | `.github/workflows/e2e.yml`; migration certification in `ci.yml` | Workflow runs on the release PR | Implemented |
| REL-07 | Directive, integrations | Live Smartfore smoke test to a consenting test recipient only; keys never printed | Adapter `smartforeBalance` | Live authentication passed; 0 credits and no sender ID, so no message sent (`FINAL_INTEGRATION_VERIFICATION_v0.24.md`) | Partial (provider account) |
| REL-08 | Directive, readiness | Readiness in separate categories; no "100% production ready" claim; no deployment without authorisation | `FINAL_PRODUCTION_READINESS_ASSESSMENT_v0.24.md`, `release.ts` | `tests/release.test.ts` | Implemented |
| REL-09 | Directive, D-01/D-02 | Revoke DIR exemptions; record and end technical appointments in the interface | `/app/dir/coverage`, `/app/admin/technical` | release-hardening D-01, D-02; route audit | Implemented |
| REL-10 | Owner answer, 1 Dec 2026 | Registration keeps the 12 DEC-113 fields | Unchanged form | registration tests | Implemented (DEC-114) |

## Superadmin Command Centre (1 Dec 2026, v0.25, DEC-115)

| Req ID | Source | Requirement | Implementation | Verification | Status |
|---|---|---|---|---|---|
| SCC-01 | Directive §3 | Chief Platform Custodian designation without new authority | `CUSTODIAN` (display only); catalogue unchanged | command-centre: designation; separation notice in e2e | Implemented |
| SCC-02 | §5, §19 | Real KPIs and workspace figures; no invented availability | `overviewKpis`, `workspaceDetails` | command-centre: figures match queries | Implemented |
| SCC-03 | §7 | Alerts from real conditions, deduplicated, audited lifecycle | `detectConditions`, `refreshPlatformAlerts`, `actOnAlert`, job `platform.alerts` | command-centre: alerts (2); e2e acknowledge | Implemented |
| SCC-04 | §8 | Component health with honest statuses | `systemHealth` | command-centre: NOT CONFIGURED | Implemented |
| SCC-05 | §9, §10 | Security and provisioning overviews | `securityOverview`, `provisioningOverview` | command-centre: counts | Implemented |
| SCC-06 | §11 | Email, SMS, OTP and channel metrics, secrets masked | `integrations` | command-centre: no key in output | Implemented (live sending awaits accounts) |
| SCC-07 | §12 | Automation monitoring on the existing engine | `automationOverview` | command-centre: run counts | Implemented (per-job pause not implemented) |
| SCC-08 | §13 | Audit metadata and recorded verification | `auditOverview`, `runAuditVerification` | command-centre; e2e verify | Implemented |
| SCC-09 | §14 | Measured infrastructure, Not available otherwise | `infrastructure` | command-centre: null availability | Implemented (history needs monitoring, #11) |
| SCC-10 | §15, §16 | Trends with period filter; module inventory from the catalogue | `activityTrends`, `moduleInventory`, `src/lib/modules.ts` | command-centre | Implemented (custom range not implemented) |
| SCC-11 | §17 | Per-account layout, validated, no injection | `dashboard_preferences`, `saveDashboardPrefs` | command-centre: per account; e2e layout | Implemented |
| SCC-12 | §18 | Developer & Design Studio, read-only stewardship | `/app/platform/studio`, `developerStudio`, `QUALITY_EVIDENCE` | e2e studio; axe | Implemented (GitHub feed not configured) |
| SCC-13 | §20, §24 | Navigation, responsive, accessible | nav, workspace config, shell | e2e axe, 390 px check, reflow spec | Implemented |
