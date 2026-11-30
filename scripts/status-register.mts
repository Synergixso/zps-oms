/**
 * Evidence-based requirement register for the development status report (owner directive 27 Nov 2026, Part 3).
 *
 * Every approved requirement is broken into acceptance criteria with a weight (3 critical · 2 standard · 1 minor)
 * and two statuses: `baseline` (as audited at the start of the command-and-reporting directive, v0.10.0) and
 * `current` (after the work recorded since). Status codes:
 *   V        implemented, connected and passing automated tests (and browser/route-audit evidence where applicable)
 *   I        implemented and connected, not yet covered by a passing test
 *   P:a[:b]  partially implemented: fraction a of the criterion is implemented, fraction b of it verified (b defaults to a)
 *   N        not developed
 *   B        blocked by an external dependency (counts as not implemented; the blocker is named)
 * `validate: true` marks a criterion whose implementation is complete but whose institutional values (allocations,
 * policies, relationships) still need formal validation by the Service. It counts as implemented and verified.
 * Percentages: Σ(weight × implemented fraction) / Σ(weight) and Σ(weight × verified fraction) / Σ(weight), over ALL
 * approved criteria including blocked ones (so blocked work lowers the figure honestly).
 */
export type Status = "V" | "I" | "N" | "B" | `P:${string}`;
export interface Criterion {
  id: string; area: string; criterion: string; weight: 1 | 2 | 3;
  baseline: Status; current: Status; evidence: string; blocker?: string; validate?: boolean; roles?: string;
}

const M = (n: number, name: string) => `${String(n).padStart(2, "0")} ${name}`;
const m1 = M(1, "National Organisation and Multi-Tenant Management");
const m2 = M(2, "User, Roles and Access Management");
const m3 = M(3, "Central Personnel Registry");
const m4 = M(4, "Manpower Request and Contribution Management");
const m5 = M(5, "Personnel Roster Builder");
const m6 = M(6, "Operational Area Administration");
const m7 = M(7, "Field Assignment and Disposition Management");
const m8 = M(8, "Transfer, Tenure and Renewal Management");
const m9 = M(9, "Administrative Approval and Workflow Engine");
const m10 = M(10, "Fleet and Transport Administration");
const m11 = M(11, "General Asset and Equipment Accountability");
const m12 = M(12, "Management Dashboards and Reporting");
const m13 = M(13, "Notifications, Tasks and Reminders");
const m14 = M(14, "Audit and Compliance Management");
const m15 = M(15, "Platform Administration and System Monitoring");
const m16 = M(16, "Administrative Scheduling and Availability");
const m17 = M(17, "Administrative Correspondence Management");
export const MODULES = [m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11, m12, m13, m14, m15, m16, m17];
export const CMD = "Command and Reporting (new direction)";
export const KMU = "Kamfinsa Mobile Unit structure and field command (directive 28 Nov 2026)";
export const PORT = "Executive portfolios: IG, DIG Operations, DIG Administration, DIG Special Duties (final directive 28 Nov 2026)";
export const ORG = "Updated organogram: Mobile Unit Sections, Section Commander, Training Wing, officer records (directive 28 Nov 2026)";
export const XC = "Cross-cutting: security, quality, operations";
export const ROLES_AREA = "31 role back offices";

const c = (id: string, area: string, criterion: string, weight: 1 | 2 | 3, baseline: Status, current: Status, evidence: string, extra: Partial<Criterion> = {}): Criterion =>
  ({ id, area, criterion, weight, baseline, current, evidence, ...extra });

export const CRITERIA: Criterion[] = [
  // ── 01 Organisation and tenants ──
  c("M01-1", m1, "Hierarchy HQ → Divisions/Formations → Districts → Stations/Posts → Departments, Companies, Detachments, Platoons, Sections, with closure table", 3, "V", "V", "`org.ts`; `access-control`, `seed` tests"),
  c("M01-2", m1, "Tenants over sub-trees; tenant isolation server-side", 3, "V", "V", "`tenants.ts`; `access-control`; security probes"),
  c("M01-3", m1, "Effective-dated structure changes with approval and automation", 2, "V", "V", "`org.effective-changes` job; `automation-platform`"),
  c("M01-4", m1, "Organisation directory and unit pages", 2, "V", "V", "`/app/org`; route audit"),
  c("M01-5", m1, "Authoritative national establishment loaded (all Districts, Stations, Posts)", 3, "B", "B", "synthetic establishment only (3 Districts, 4 Stations, 2 Posts)", { blocker: "Signed establishment from the Service (DEC-004)" }),
  c("M01-6", m1, "Controlled establishment import: CSV validated in full, each unit a WF-03 proposal approved by a different officer, duty station and record basis, audited with file fingerprint", 2, "N", "V", "`data-import.ts`; `/app/import`; `data-import` test; e2e; security probe (issue #8)"),
  // ── 02 Users, roles, access ──
  c("M02-1", m2, "Individual accounts, provisioning, suspension, deactivation; no self-registration", 3, "V", "V", "`iam.ts`; `auth-scope`"),
  c("M02-2", m2, "Exactly 31 roles in four levels; obsolete roles retired safely with reassignment flags", 3, "V", "V", "`three-tier-roles`, `role-migration`", { validate: true }),
  c("M02-3", m2, "Role + organisational scope + validity; deny by default; NATIONAL only at HQ", 3, "V", "V", "`policy.ts`; `auth-scope`; route audit"),
  c("M02-4", m2, "Delegations of approval authority; separation of duties", 3, "V", "V", "`policy.approvalUnitFor`; `workflows`, `decision-chains`", { validate: true }),
  c("M02-5", m2, "Sign-in security: hashing, lockout, throttling, sessions, revocation, history", 3, "V", "V", "`auth-scope`, `account-activity`"),
  c("M02-6", m2, "Access recertification reviews; scoped technical administration", 2, "V", "V", "`three-tier-roles`"),
  c("M02-7", m2, "Context switching between assignments", 2, "V", "V", "`three-tier-roles`; browser journey"),
  c("M02-8", m2, "Single sign-on and multi-factor authentication", 3, "B", "B", "SSO button present, disabled", { blocker: "Approved identity provider (DEC-039, X02)" }),
  c("M02-9", m2, "Police rank, organisational position and command appointment recorded separately from the application role", 3, "P:0.3", "V", "baseline: rank on personnel records only; now `command_positions` and `position_appointments`, separate from roles; Test I", { validate: true }),
  // ── 03 Personnel ──
  c("M03-1", m3, "One canonical identity per officer, duplicate check", 3, "V", "V", "`personnel.ts`; criterion B"),
  c("M03-2", m3, "Register, correct (with before/after history), verify, home-unit membership history", 3, "V", "V", "`personnel-assignments`, `transactions`"),
  c("M03-3", m3, "Search, filter, sort, paging; export (audited)", 2, "V", "V", "`paging`; route audit"),
  c("M03-4", m3, "Disposition history", 2, "V", "V", "criterion F"),
  c("M03-5", m3, "Production service-number format", 2, "B", "B", "format refused until configured", { blocker: "Service identifier formats (DEC-069, X05)" }),
  c("M03-6", m3, "Controlled personnel import: all-or-nothing, registry rules and scope per row, synthetic-only outside production, at most 500 rows, audited with file fingerprint; production records not flagged synthetic", 2, "N", "V", "`data-import.ts`; `registerPersonnel` synthetic flag fixed; `data-import` test; e2e (issue #8)"),
  // ── 04 Manpower ──
  c("M04-1", m4, "Request lifecycle: create, submit, review, recommend, approve, return, close", 3, "V", "V", "`manpower` tests; roster journey"),
  c("M04-2", m4, "Contribution requirements routed to units; contributions validated, returned, resubmitted", 3, "V", "V", "`manpower`"),
  c("M04-3", m4, "Contribution reminders (automation)", 2, "V", "V", "`manpower.contribution-reminders`"),
  c("M04-4", m4, "Configurable approval chains with versioning", 2, "V", "V", "`workflows`", { validate: true }),
  // ── 05 Rosters ──
  c("M05-1", m5, "Roster compiled from registry records and accepted contributions (no retyping)", 3, "V", "V", "`manpower`; roster journey"),
  c("M05-2", m5, "Duplicate, membership, eligibility and conflicting-assignment checks", 3, "V", "V", "criteria C–E"),
  c("M05-3", m5, "Versions, approval, finalisation", 2, "V", "V", "`manpower`"),
  c("M05-4", m5, "Print (A4), PDF, CSV, .xlsx (audited)", 2, "V", "V", "`extensions`, `xlsx`; A4 print test"),
  c("M05-5", m5, ".xlsx opened in licensed Microsoft Excel", 1, "P:1:0", "P:1:0", "file generated and parsed by tests, including integrity checks (formula-like text kept as text, column widths, frozen header, schema order, Unicode, sheet-name limit); not opened in licensed Excel (issue #14)"),
  // ── 06 Areas ──
  c("M06-1", m6, "Administrative duty-area directory (no locations)", 3, "V", "V", "`/app/areas`; `personnel-assignments`"),
  c("M06-2", m6, "Create, edit, close areas; scoped", 2, "V", "V", "route audit"),
  // ── 07 Assignments ──
  c("M07-1", m7, "Assignment proposal → decision chain → commencement", 3, "V", "V", "criterion F; assignment journey"),
  c("M07-2", m7, "Disposition changes with history and refusals", 3, "V", "V", "`transactions`"),
  c("M07-3", m7, "Time events (commencement, review) automation", 2, "V", "V", "`assignment.time-events`"),
  // ── 08 Transfers, tenure, renewals ──
  c("M08-1", m8, "365-day tenure, review dates, reminders, exceptions incl. misconduct", 3, "V", "V", "criteria H, I", { validate: true }),
  c("M08-2", m8, "Renewal: same area keeps commencement; new area new commencement", 3, "V", "V", "renewal journey"),
  c("M08-3", m8, "Transactional transfer with release chain and acceptance; history kept", 3, "V", "V", "criterion G; `transactions`; transfer journey"),
  // ── 09 Approvals and workflow ──
  c("M09-1", m9, "Configurable approval chains; delegation + business role; no rank authority; no self-approval", 3, "V", "V", "`decision-chains`, `workflows`"),
  c("M09-2", m9, "Deadlines and overdue escalation", 2, "V", "V", "`workflow.overdue-approvals`"),
  c("M09-3", m9, "Administrative requests lifecycle", 2, "V", "V", "`workflows`; route audit"),
  c("M09-4", m9, "Formal acting appointments (original holder, acting holder, position, scope, authoriser, dates, delegated actions, history)", 3, "N", "V", "baseline: approval delegations only; now `acting_appointments`; Test G"),
  // ── 10 Fleet ──
  c("M10-1", m10, "Vehicle register, documentation, service history (no GPS or movement)", 3, "V", "V", "`fleet.ts`; route audit"),
  c("M10-2", m10, "Maintenance workflow and reminders", 2, "V", "V", "`fleet.maintenance-reminders`"),
  c("M10-3", m10, "Production registration format", 1, "B", "B", "format refused until configured", { blocker: "Service identifier formats (X05)" }),
  // ── 11 Assets and stores ──
  c("M11-1", m11, "General asset register, custody, inspection, disposal, reconciliation", 3, "V", "V", "`extensions`; route audit"),
  c("M11-2", m11, "General stores: items, ledger, requisitions, approval, issue, reorder automation", 3, "V", "V", "`three-tier-roles` (stores)"),
  // ── 12 Dashboards and reports ──
  c("M12-1", m12, "31 role-specific dashboards with live, scoped SQL figures", 3, "V", "V", "tier verification documents; `three-tier-roles`"),
  c("M12-2", m12, "Reports: figures equal SQL; saved views; schedules; CSV, .xlsx, PDF", 3, "V", "V", "`reports`, `report-schedules`"),
  c("M12-3", m12, "Command and reporting dashboards for the command chain (Part 8)", 3, "N", "V", "command panel on every office holder's dashboard; `/app/command` overview; browser"),
  // ── 13 Notifications ──
  c("M13-1", m13, "In-application notifications, preferences, tasks; 16 reminder jobs", 3, "V", "V", "`notifications`, `automation-platform`"),
  c("M13-2", m13, "Directive and report notifications and reminders (Part 12)", 2, "N", "V", "notifications on issue, receipt, return, forward, closure and conflicts; three reminder jobs; Tests C, H, J"),
  c("M13-3", m13, "Email and SMS channels: unified engine, outbox, independent channels, retries, delivery receipts, owner-only configuration (DEC-107)", 3, "N", "V", "`notification-engine` 14 tests (mocked providers); channels disabled until configured; real delivery untested (no credentials)"),
  c("M13-4", m13, "Daily Incident Report from the grassroots to the IG: submission, routing, review actions, accountability, reminders (DEC-108)", 3, "N", "V", "`daily-reports` 14 tests; `e2e/daily-reports.spec.ts`; format and deadline pending the Service"),
  c("M13-5", m13, "Deployment notifications: types, calendar-month durations, recall, revised dates, reminders (DEC-109)", 2, "N", "V", "`deployments` 7 tests"),
  c("M13-6", m13, "Smartfore Lending Bulk SMS gateway, OTP, encrypted credentials, bulk SMS, configurable templates (DEC-110)", 3, "N", "V", "`smartfore` 11 tests (mocked provider); real SMS/OTP untested pending provider verification, sender ID and credits; production activation blocked pending approvals"),
  // ── 14 Audit ──
  c("M14-1", m14, "Hash-chained append-only audit; verification", 3, "V", "V", "`audit-chain`; `npm run verify:audit`"),
  c("M14-2", m14, "Before/after values, approval references, refused access audited", 3, "V", "V", "`transactions`"),
  c("M14-3", m14, "Audit explorer, record history, security events (paged)", 2, "V", "V", "`paging`"),
  c("M14-4", m14, "Off-host / WORM audit storage and central logging", 2, "B", "B", "", { blocker: "Production infrastructure (X01)" }),
  // ── 15 Platform ──
  c("M15-1", m15, "Health, settings, jobs console, backups with tamper detection, restore drills", 3, "V", "V", "`automation-platform`"),
  c("M15-2", m15, "Environments, production baseline seed, first-Superadmin setup, release record", 3, "V", "V", "`release`, `production-setup`, `identifiers`"),
  c("M15-3", m15, "Production hosting, TLS, least-privilege DB account, monitoring", 3, "B", "B", "`DEPLOYMENT_READINESS.md`", { blocker: "Production infrastructure (X01)" }),
  c("M15-5", m15, "Deployment configuration check (database account, Secure cookies, production build, setup token, identifier formats, scanner, backups) without exposing secrets; runbook with TLS requirements and rollback", 2, "N", "V", "`config-check.ts`; `npm run check:config`; logged at start-up; `config-check` test; DEPLOYMENT_GUIDE runbook (issue #11)"),
  // ── 16 Scheduling ──
  c("M16-1", m16, "Non-sensitive administrative events; derived dates; tasks; reminders", 3, "V", "V", "`scheduling-correspondence`; admin-records journey"),
  c("M16-2", m16, "Personnel availability shown in scheduling (derived from disposition)", 2, "P:0.5", "V", "baseline: disposition status in the registry only; now the calendar shows current availability by group, availability changes by day and unit, and approved assignments due to commence, within personnel and assignment scope (v0.12.0); `scheduling-correspondence` test; browser"),
  // ── 17 Correspondence ──
  c("M17-1", m17, "Register, assign, progress, file; RESTRICTED handling; history", 3, "V", "V", "`scheduling-correspondence`, `transactions`"),
  c("M17-2", m17, "PDF documents with structural screening; download sandboxed", 2, "V", "V", "security probes; `scheduling-correspondence`"),
  c("M17-3", m17, "Malware scanning before production document storage", 2, "B", "B", "", { blocker: "Scanner and information-security decision (DEC-068, X04)" }),
  c("M17-4", m17, "Malware scanner interface (ClamAV INSTREAM, free) and fail-closed production policy: uploads refused while no scanner is configured; infected or unscannable files refused and audited", 2, "N", "V", "`malware-scan.ts`; wired into correspondence uploads; `malware-scan` test with the EICAR test string (issue #12)"),

  // ── Command and reporting (new direction, Parts 4–13) ──
  c("C-01", CMD, "IG represented as the highest command authority; DIG Operations reports to the IG; other DIG offices subordinate and outside the Operations chain", 3, "P:0.2", "V", "`command.ts` (no superior for IG; downward-only rule); Test A; `e2e/command.spec.ts`", { roles: "IG, DIG Operations" }),
  c("C-02", CMD, "Command positions separate from roles; appointments of users to positions with history", 3, "N", "V", "`command_positions`, `position_appointments` (dated, authorised, history); `appoint`; Test I", { validate: true }),
  c("C-03", CMD, "Configurable reporting relationships (primary command, primary reporting, parallel reporting, administrative coordination) with dates, authorising reference and history", 3, "N", "V", "`reporting_relationships` with four types, dates, channel, authorising reference, end records; structure page", { validate: true }),
  c("C-04", CMD, "Reporting-loop prevention", 2, "N", "V", "`addRelationship` loop check; Test I (loops)"),
  c("C-05", CMD, "Directives: authority validated against the command relationship; downward only; unique reference; categories distinct", 3, "N", "V", "`issueDirective` / `instructionChannel`; four categories with distinct rules; Tests A, B"),
  c("C-06", CMD, "Directive lifecycle: acknowledge, assign/forward to the next level, progress, completion reported, consolidated status, closure, history", 3, "N", "V", "`forwardDirective`, `directiveStep`, consolidated tree; Test B; browser"),
  c("C-07", CMD, "Status reports upward to the designated superior: submit, acknowledge, review, return, resubmit, forward, close", 3, "N", "V", "`submitReport`, `acknowledgeReport`, `reviewReport`, `forwardReport`, `closeReport`; Test C"),
  c("C-08", CMD, "Parallel reporting: one report, one reference, several recipients with separate acknowledgement and review records", 3, "N", "V", "`report_recipients` (one row per office); Test E; browser (four-row recipients table)"),
  c("C-09", CMD, "Mobile Unit chain Constable → Sergeant → Inspector → Chief Inspector (Section/Platoon Commander) → Area Commander, and the Area Commander's two channels", 3, "N", "V", "seed step 014; `commandChain`; Tests B, C, D, E, F", { validate: true }),
  c("C-10", CMD, "Acting appointments and delegated authority with expiry restoring ordinary authority", 3, "N", "V", "`acting_appointments`, `authorityFor`; Test G"),
  c("C-11", CMD, "Conflicting tasking flagged and referred to the common superior; decision recorded; no automatic precedence", 3, "N", "V", "`flagConflict`, automatic detection, `commonSuperior`, `resolveConflict`; Test H"),
  c("C-12", CMD, "Command pages and dashboards for the roles in Part 8", 3, "N", "V", "`/app/command/*` (12 routes), dashboard command panel, navigation for office holders; browser; route audit"),
  c("C-13", CMD, "Automations: routing, reminders, overdue escalation, acting expiry", 2, "N", "V", "jobs `command.acknowledgement-reminders`, `command.report-reminders`, `command.acting-expiry`"),
  c("C-14", CMD, "Security: visibility limited to issuer/recipient chain; technical and liaison roles excluded; refusals audited", 3, "N", "V", "visibility by office chain; refusals audited; technical and liaison accounts hold no office; Test I; 10 security probes"),
  c("C-15", CMD, "Integration: directives and reports referencing manpower requests, assignments and transfers without exposing sensitive data", 2, "N", "V", "related manpower request, assignment or transfer references checked against the issuer's scope; Test J"),
  c("C-16", CMD, "Tests A–J", 3, "N", "V", "`tests/command.test.ts` 13/13; `e2e/command.spec.ts` 5/5"),
  c("C-17", CMD, "Access for appointment holders without an application role (Inspector, Sergeant, Constable, Area Commander)", 2, "N", "V", "governed policy (platform console, reason, production reference, audit), explicit office types (Sergeant, Constable), Users & access listing, scoped support; `appointment-access` 6/6; browser (DEC-076, owner direction 27 Nov 2026)", { validate: true }),
  c("C-18", CMD, "Institutional validation of the command structure, channels, conflict referral and office-to-role mappings (DEC-075 sign-off)", 3, "B", "B", "advisory review and sign-off sheet: `docs/command-architecture/DEC-075_VALIDATION_REVIEW.md`; Area Commander mapping withdrawn (migration 015)", { blocker: "Signatures of authorised Service officers (DEC-075 §6)" }),

  // ── Kamfinsa Mobile Unit structure and field command (institutional compliance directive, 28 Nov 2026) ──
  // Baseline N: these requirements were introduced by the directive; the institutional facts themselves are confirmed.
  c("K-01", KMU, "Five established Companies (HQ, A, B, C, D) under Kamfinsa Mobile Unit, recorded as established", 3, "N", "V", "seed step 016; `kmu-structure` test; organisation directory and unit page (record basis); browser"),
  c("K-02", KMU, "Six established Detachments under their stated Companies with duty stations (HQ 5 Kitwe, B4 Sikanze, A2 Kabwe, A4 Mansa, D3 Mufulira, D4 Choma)", 3, "N", "V", "migration 016 (`duty_station`); seed step 016; `kmu-structure` test; route audit"),
  c("K-03", KMU, "Provincial Divisions and named formations recorded as established coverage, not provisional", 2, "N", "V", "seed step 016; `kmu-structure` test"),
  c("K-04", KMU, "Company Commander, Deputy Company Commander and Detachment Commander offices; Detachment → Company Commander (primary) and Deputy (parallel); Company Commander → Staff II → Staff I → Divisional Commander, Mobile Unit (route stated by the stakeholders, #2)", 3, "N", "V", "office types in `command.ts`; seed steps 016 and 018; `kmu-structure` test (routing, downward-only instructions, cross-company refusal)", { validate: true }),
  c("K-05", KMU, "Deputy Company Commander assumes duties only through a dated acting appointment with recorded authority and actions", 2, "N", "V", "acting appointments (DEC-077); `kmu-structure` test"),
  c("K-06", KMU, "Platoon Commander workspace: direct responsibility for the officers on the ground (field chain, personnel, availability, instructions, reports)", 3, "N", "V", "`field-command.ts` `platoonWorkspace`; `/app/command/platoon`; `field-command` test; browser; route audit"),
  c("K-07", KMU, "Daily platoon attendance register: one status per officer, complete, correctable 7 days, delegable to an acting holder, audited", 2, "N", "V", "migration 017; `recordMuster`; `field-command` test; browser"),
  c("K-08", KMU, "Area Commander workspace distinct from the Platoon Commander: platoon attendance as counts only, both reporting channels, reports awaiting the office", 3, "N", "V", "`areaWorkspace`; `/app/command/area`; `field-command` test; security probes; browser"),
  c("K-09", KMU, "Partner-organisation engagement register for Area Commanders (metadata only, no content field)", 2, "N", "V", "migration 017; `recordEngagement`; `field-command` test (no content column, excluded terms refused); browser"),
  c("K-10", KMU, "Company / Detachment Commander workspace: units, duty stations, commanders, strength, reports addressed to the office", 2, "N", "V", "`companyWorkspace`; `/app/command/company`; `field-command` test; browser"),
  c("K-11", KMU, "Accountability record for each instruction (§13.4): originating officer, issuing authority, responsible officer, parent unit, acknowledgement, progress, completion, escalation history, audit", 2, "N", "V", "`directiveAccountability`; directive page; `command-accountability` test"),
  c("K-12", KMU, "Field command security: office-based access, neutral 404 for foreign offices, no individual records to the Area Commander", 3, "N", "V", "6 security probes (43/43); `field-command` test"),
  c("K-13", KMU, "Complete Kamfinsa Mobile Unit Detachment and Platoon establishment", 2, "B", "B", "only the six Detachments stated in the directive are recorded as established", { blocker: "Full detachment list from the Service (Project Manager issue)" }),

  // ── Executive portfolios (final master directive, 28 Nov 2026, Parts B–E; DEC-086 … DEC-088) ──
  c("P-01", PORT, "IG is the highest office; DIG Operations, DIG Administration and DIG Special Duties / State House report directly to the IG and never instruct the IG or one another", 3, "N", "V", "`portfolios` test; `command` Test A"),
  c("P-02", PORT, "Executive appointments for DIG Administration and DIG Special Duties without a new application role (own office only)", 2, "N", "V", "`EXECUTIVE_APPOINTMENT_TYPES`; `portfolios`, `command-negative` tests", { validate: true }),
  c("P-03", PORT, "Differentiated executive dashboards for the IG, DIG Operations, DIG Administration and DIG Special Duties", 3, "N", "V", "`portfolio.ts`, `portfolio-panel.tsx`; smoke check; e2e `portfolios`"),
  c("P-04", PORT, "Training needs assessment: units submit, DIG Administration decides", 2, "N", "V", "`training.ts`; `/app/training`; `portfolios` test"),
  c("P-05", PORT, "Training institutions and course catalogue (eligibility, certification, renewal)", 2, "N", "V", "migration 018; `portfolios` test"),
  c("P-06", PORT, "Training sessions: plan, capacity, calendar, delivery status", 2, "N", "V", "`createSession`, `setSessionStatus`; `portfolios` test"),
  c("P-07", PORT, "Nomination, recommendation by a different officer, approval within capacity, rejection and withdrawal with reasons", 3, "N", "V", "`portfolios` test; e2e `portfolios` journey 5"),
  c("P-08", PORT, "Attendance, results, certificates and renewal dates recorded by the delivering unit", 2, "N", "V", "`recordAttendance`, `recordResult`; `portfolios` test"),
  c("P-09", PORT, "Training oversight by Division / formation (counts), capacity utilisation, renewals due", 2, "N", "V", "`trainingOverview`; `portfolios` test"),
  c("P-10", PORT, "SPOM / Mobile Unit training delivery coordinated with DIG Administration without administrative subordination", 2, "N", "V", "delivering-unit authority; coordination TRAINING_SUPPORT; `portfolios` test", { validate: true }),
  c("P-11", PORT, "Public-order administrative register (authority, unit, dates, personnel count, progress, resources, outcome, post-event review)", 3, "N", "V", "`ops-admin.ts`; `/app/operations`; `portfolios` test"),
  c("P-12", PORT, "Illegal-mining enforcement administrative register with coordinating unit", 3, "N", "V", "`ops-admin.ts`; `portfolios` test; e2e journey 3"),
  c("P-13", PORT, "Mining security services: partners, agreements on duty areas, officers required vs assigned, service reports", 3, "N", "V", "`ops-admin.ts`; `/app/operations/security-services`; `portfolios` test"),
  c("P-14", PORT, "DIG Operations ↔ DIG Special Duties coordination: restricted recipients, receiver acts, protection and movement terms refused", 3, "N", "V", "`coordination.ts`; `portfolios` test; e2e journey 4"),
  c("P-15", PORT, "DIG Administration access to individual personnel and Operations records", 2, "B", "B", "restricted; aggregate workforce counts only", { blocker: "Service decision H-3 (issue #6)" }),
  c("O-01", ORG, "Mobile Unit line: Division Commander → Deputy Commanding Officer → Staff I → Staff II (earlier line end-dated)", 3, "V", "V", "seed step 020; `organogram` test 1"),
  c("O-02", ORG, "Company Commanders and Heads of Sections as parallel branches under Staff II; Company Administrators; Deputy Heads and Section Administrators", 3, "V", "V", "`organogram` tests 2–4"),
  c("O-03", ORG, "Detachments, Company route and Area / Platoon Commander arrangements preserved", 3, "V", "V", "`organogram` test 5; `kmu-structure`, `field-command` tests"),
  c("O-04", ORG, "Section Commander of each operational Section: Platoon-level peer of the Platoon Commander under the Area Commander, outside every Company, distinct from Head of Section", 3, "V", "V", "`organogram` tests 6–8; `structure-separation` tests 2–3"),
  c("O-05", ORG, "Operational superior of each Section Commander confirmed by the Service", 2, "B", "B", "Area Commander configured", { blocker: "Service confirmation (GitHub issue)" }),
  c("O-06", ORG, "DIG Administration → Commissioner → Deputy Commissioner → Director / Deputy Director Technical Services → three School COs → common 2IC → Staff Ops I–III → Training Officer → Deputy", 3, "V", "V", "`organogram` tests 9–14"),
  c("O-07", ORG, "Official names of the three Training Schools", 1, "B", "V", "Lilayi Police College; School of Public Order Maintenance (SPOM), Kamfinsa; Geoffrey Mukuma Paramilitary Training School (Sondela), Kafue (owner, 29 Nov 2026, DEC-104; migration 023)"),
  c("O-08", ORG, "Recruits register under the Training Wing; no account path for recruits", 3, "V", "V", "`recruits.ts`; `organogram` tests 15–16"),
  c("O-09", ORG, "Officer record: serial and service number, rank, name, office, e-mail, phone; one account per serving officer", 3, "V", "V", "migration 019; `organogram` test 17"),
  c("O-10", ORG, "Service number as the sign-in identifier; role, scope and office resolved after sign-in", 3, "V", "V", "`authenticate`; `organogram` test 18"),
  c("O-11", ORG, "Dynamic organogram with filters, administrative vs operational distinction, Superadmin outside the chain, recruits apart", 3, "V", "V", "`/app/organogram`; `organogram` tests 19–21; route audit"),
  c("O-12", ORG, "Functional vs operational Sections classified (database CHECK); five operational Sections; geographical District separate from Company affiliation", 3, "V", "V", "migration 020; `structure-separation` tests 1, 2, 13"),
  c("O-13", ORG, "Head of Section and Section Commander get different workspaces and permissions", 3, "V", "V", "`/app/command/section`; `structure-separation` test 5; browser"),
  c("O-14", ORG, "Area Commander holds the office by appointment and does not inherit Company Commander permissions", 3, "V", "V", "`structure-separation` test 6"),
  c("O-15", ORG, "Technical Services structure under the Director – Technical Services at HQ, Division, Formation, District and Station; technical administrators are linked officer records; scoped technical access", 3, "V", "V", "seed step 021; `technical.ts`; `structure-separation` tests 7–8, 11; browser"),
  c("O-16", ORG, "Separation of duties: no command authority through a technical role; no technical access for commanders; refusals audited", 3, "V", "V", "`structure-separation` tests 9–10, 12, 14"),
  c("O-18", ORG, "Service-number sign-in for every account (technical and Superadmin included); unlinked accounts blocked; provisioning requires a serving officer", 3, "V", "V", "`escalation` tests 1–6"),
  c("O-19", ORG, "No self-appointment, self-acting or change to one's own reporting lines; disguised identifiers resolved; four-eyes on account control; refusals audited", 3, "V", "V", "`escalation` tests 7–12"),
  c("O-20", ORG, "Technical workspaces by scope (HQ, Division, Formation, District, Station); no operational records by direct request", 3, "V", "V", "`escalation` tests 13–14"),
  c("O-21", ORG, "Unconfirmed arrangements held provisional and configurable (schools, common Second-in-Command, Section Commander superior, technical titles, dual role)", 3, "V", "V", "migration 021; `escalation` tests 15–17"),
  c("O-22", ORG, "Protected primary platform owner outside the Police and Technical Services structures; Superadmin not grantable; local bootstrap and recovery", 3, "V", "V", "`beta-reset` tests 8–9"),
  c("O-23", ORG, "Beta reset: old accounts removed (historical references only), fresh synthetic accounts for every office, technical post and role, private credential manifest", 3, "V", "V", "`beta-reset` tests 1–7; `npm run beta:reset`"),
  c("O-24", ORG, "Nine Service Number categories (two groups) and effective-dated Service Number history; officer lifecycle revokes access", 3, "V", "V", "migration 022; `beta-reset` tests 6, 12–13"),
  c("O-25", ORG, "Technical Services support requests routed and escalated through the Technical Services structure; no command authority", 3, "V", "V", "`beta-reset` tests 10–11"),
  c("O-26", ORG, "Official Service Number category names, prefixes, formats and category-to-rank rules confirmed by the Service", 1, "B", "B", "categories recorded as placeholders pending confirmation", { blocker: "Service confirmation (GitHub issue)" }),
  c("O-27", ORG, "Placement of the Training Schools and College and the three components of Kamfinsa Mobile Unit Division and the Paramilitary Battalion", 1, "B", "V", "Lilayi under Service HQ (Commandant); SPOM under Kamfinsa MU Division; Sondela under the Paramilitary Battalion; Central Administration and Operations components (owner, 29 Nov 2026, DEC-105; migration 024)"),
  c("O-28", ORG, "Superior office of each school head, SPOM and Sondela head titles, and which Mobile Unit units belong to which component", 1, "B", "B", "existing lines kept and marked pending confirmation; nothing moved into a component", { blocker: "Service to confirm (GitHub #19)" }),
  c("O-17", ORG, "Technical post titles and the dual-role question confirmed by the Service", 1, "B", "B", "posts marked pending confirmation", { blocker: "Service confirmation (GitHub issue)" }),

  // ── Cross-cutting ──
  c("X-01", XC, "Server-side authorisation and scope in every domain function; route audit with 0 server errors", 3, "V", "V", "route audit"),
  c("X-02", XC, "CSP with per-request nonce, secure headers, CSRF via server actions, injection-safe SQL", 3, "V", "V", "`csp` tests; security probes"),
  c("X-03", XC, "Accessibility WCAG 2.2 AA automated rules on every role's dashboard, Help and v0.9/v0.10 pages", 2, "V", "V", "`e2e/accessibility*.spec.ts`"),
  c("X-04", XC, "Manual accessibility audit with assistive technology", 1, "N", "N", "not performed; plan and record sheet prepared (`docs/evidence/ASSISTIVE_TECHNOLOGY_AUDIT_PLAN.md`, issue #15)"),
  c("X-05", XC, "Reflow 320–1024 px for every page in every role's navigation", 2, "V", "V", "`e2e/reflow.spec.ts`"),
  c("X-06", XC, "Load baseline on the production build within provisional budgets", 2, "V", "V", "`npm run test:load`"),
  c("X-07", XC, "CI: type check, lint, tests on MariaDB, dependency audit, build", 2, "P:1:0.5", "V", "observed on GitHub 28 Nov 2026: runs #1-#7 all succeeded; run #7 (v0.11.0) passed type check, lint, tests on MariaDB 10.4, dependency audit and build; checkout action moved to v5 (Node.js 20 deprecation warning)"),
  c("X-08", XC, "Independent penetration test and DPIA", 3, "B", "B", "", { blocker: "Assessor and production-configured environment (X03)" }),
  c("X-09", XC, "Liaison updates refuse a lost concurrent update (no orphan history)", 2, "P:0.8:0.8", "V", "baseline: version condition present but row count not checked; fixed 27 Nov (`guarded`), `liaison` › concurrency test"),
  c("X-10", XC, "Institutional approval and deployment authorisation", 3, "B", "B", "`INSTITUTIONAL_APPROVAL_STATUS.md`", { blocker: "Service decision (X06)" }),
  c("X-11", XC, "Negative command and permission tests: DIG Administration has no route into Operations records (H-3 pending), recipients cannot be chosen or hijacked, a junior office cannot decide a conflict, expired acting authority stops at once", 3, "N", "V", "`command-negative` test (issues #5, #6)"),
];

/** Roles in the command chain that the directive gives command pages (Part 8). */
export const COMMAND_ROLES = ["INSPECTOR_GENERAL", "DIG_OPERATIONS", "COMMISSIONER_OPS_HQ", "DEPUTY_COMMISSIONER_OPS_HQ", "DIVISION_STAFF_I", "DIVISION_STAFF_II",
  "FORMATION_COMMANDING_OFFICER", "DEPUTY_DIVISION_COMMANDER", "FORMATION_OPS_STAFF_ADMIN", "OC_DISTRICT", "OPS_OFFICER_DISTRICT", "DEPUTY_OC_DISTRICT", "OIC_STATION_GD",
  "STATION_INSPECTOR_GD", "STATION_ADMIN_STORES"];
