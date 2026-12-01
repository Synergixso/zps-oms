# Known Limitations — ZPS-OMS v0.24.0 (local synthetic build)

Reviewed 1 December 2026, during the final release audit, against the code, the test evidence in `docs/evidence/` and `docs/audit/`. Open issues are listed separately in [KNOWN_ISSUES.md](KNOWN_ISSUES.md); the release status is in [audit/FINAL_PRODUCTION_READINESS_ASSESSMENT_v0.24.md](audit/FINAL_PRODUCTION_READINESS_ASSESSMENT_v0.24.md). Items are grouped by who can close them. "Resolved since v0.1" at the end records the earlier limitations that no longer apply, so readers of older copies can see what changed.

## 1. Awaiting Service decisions (not engineering)
- Nothing in this repository is institutionally approved: scope, establishment, the 27 roles, delegations, decision chains, report definitions, categories and thresholds are proposals (`DECISION_REGISTER.md`, `docs/governance/INSTITUTIONAL_DECISIONS_PACK.md`).
- Organisation names and reporting lines are synthetic and provisional; intermediate HQ positions are not modelled (DEC-004). Temporary attachments and acting arrangements are not implemented pending policy.
- Tenure, renewal and exception rules are proposed defaults (DEC-041); rank list, disposition labels and operational areas are synthetic configuration data.
- Sign-in is by username. Service-number sign-in needs user-to-personnel linking that has not been authorised; Government ID single sign-on and multi-factor authentication await an approved identity provider (DEC-039). There is no self-service password reset by design: temporary passwords are issued by the Platform Super Administrator.
- Data retention periods await an approved records schedule (NFR-013, DEC-019); only operational housekeeping (for example 30-day report deliveries) is applied.
- Administrative scheduling and correspondence are implemented (Modules 16 and 17, DEC-068). Correspondence documents are PDF only and structurally screened; production storage needs malware scanning and an information-security decision. Attachments elsewhere in the system are not supported.
- Exception and renewal decisions are single delegated decisions; multi-level chains exist for assignment approval and transfer release and can be extended if the Service requires it (KNOWN_ISSUES 3).
- Performance targets: the load baseline (`docs/evidence/load-test.md`) uses provisional development budgets; production p95 targets need the Service's load model and the target infrastructure (NFR-002). Availability targets need an infrastructure assessment (NFR-001).

## 2. Production prerequisites (engineering, on the target infrastructure)
- The local database uses the XAMPP `root` account. `db/admin/create_app_user.sql` creates least-privilege application and read-only accounts; TLS to the database, encryption at rest and off-host backups are infrastructure work.
- Kamfinsa Mobile Unit: only the six Detachments stated in the 28 Nov 2026 directive are recorded as established; the full detachment and platoon establishment, and the exact KMU HQ office to which Company Commanders report, await the Project Manager (interim: Divisional Commander, Mobile Unit). Platoon attendance is an administrative status register only; it is not a roll-call or location system.
- Executive portfolios: medical and welfare administration is not implemented (clinical or personal health data needs a separate approved specification and security review); procurement and finance are outside the approved scope; DIG Administration sees aggregate workforce figures only until the H-3 decision (#6).
- Document uploads: structural PDF screening plus a malware-scanner interface; production refuses uploads until the Service's approved scanner is configured (issue #12).
- Controlled import (`/app/import`) accepts CSV only, at most 500 rows; sub-units whose parents are in the same file are imported in a second pass after the parents are approved.
- Content Security Policy: scripts are nonce-based (no `'unsafe-inline'`, DEC-067); since v0.12.0 production styles are also restricted to this origin (`style-src 'self'`). Development keeps `'unsafe-inline'` for the Next.js dev server.
- Rate limiting is applied in the application to sign-in (per account lockout and per-device throttling) and to the public contact form; general request rate limiting belongs at the reverse proxy, which does not exist locally.
- The audit hash chain detects tampering when verified (`npm run verify:audit`, restore drills); protection against an attacker who can rewrite the whole database needs external anchoring or WORM storage.
- No central logging/SIEM, host time synchronisation (NTP) or monitoring stack locally; the `/api/health` endpoint (readiness and liveness) is ready for one.
- The GitHub Actions workflow has not yet been observed running on GitHub (KNOWN_ISSUES 11).
- Penetration test and DPIA are outstanding (NFR-005).

## 2a. Communications and daily reporting (v0.19)
- **Email and SMS are disabled** until the platform owner configures a provider and enables each channel (DEC-107). Real delivery has not been tested: there are no provider credentials. Automated tests use mocked providers.
- **Sending costs money.** The code is free, but SMS and some SMTP services need a funded account (ZMW 0 rule: the owner's decision).
- **Africa's Talking coverage.** Its published network list has no Zambian network. Confirm coverage with the provider before choosing it.
- **At-least-once delivery.** If the process stops between a provider accepting a message and the acceptance being recorded, that message may be sent twice after recovery.
- **DIR format and deadline.** The official DIR format and submission time were not supplied. No mandatory categories were invented, and the deadline is empty, so no deadline reminders are sent until it is set.
- **DIR attachments.** Not available until an approved malware-scanning solution exists (#12); supporting reference numbers are allowed instead.
- **DIR routing for officers without an office.** These reports go to the configured receiving office, or else the head office of the nearest unit with offices. Where the Service wants a different office, configure it per unit.
- **Smartfore (DEC-110, DEC-114).** The live account authenticates (checked on 1 Dec 2026), but holds 0 credits and no approved sender ID, so no real SMS or OTP has been sent; message behaviour is verified with a mocked provider. Smartfore confirms network acceptance only, never handset delivery. Production activation is blocked until provider verification, sender-ID approval and institutional approval are recorded.
- **Full-content DIR delivery (DEC-111).** The classification labels and the default channel policy are proposals awaiting the Service's confirmation. Full DIR text by email or SMS passes through the mail server and Smartfore, outside ZPS-OMS: the Service must confirm this is acceptable for the classifications it permits. Credit estimates follow Smartfore's published rule (ASCII-only counted as plain, so they may over-estimate); the provider's own figure is recorded after sending. Smartfore offers no lookup by reference, so the one at-least-once case of DEC-107 (a crash between acceptance and recording) can still send one SMS twice. Not yet tested against the live provider.
- **Officer self-registration (DEC-112).** Pending confirmation: the production Employee Number format (`ZPS_FORMAT_EMPLOYEE_NUMBER`; registration is refused in production until it is set), who besides personnel verifiers in scope may approve registrations, an approved catalogue of position titles (position is free text, screened and confirmed by the reviewer), registration at Police Post level, and how formation members whose duty location is not geographical choose their posting. SMS verification of registrations has not been tested against the live provider. The status page is tied to the browser that registered (a cookie); otherwise the applicant quotes the reference to the personnel office.
- **Officer account management and official structure (DEC-113).** Only the published Police Districts were loaded; station lists per district, specialised formations' reporting lines and their sub-units (beyond the existing Mobile Unit structure) are not published on the pages read and await official data. Ranks: the Inspector General and Deputy Commissioner of Police have no rank record, while Sub-Inspector and Chief Superintendent are not on the pages read; the existing records are kept pending review. The Terms of Use and Data Policy pages describe current behaviour and await the Service's approved text. The hero photograph is taken from the approved reference image (512 px wide); a full-resolution original is needed.
- **Bulk SMS roles.** `comms.bulk.send` is granted to Commissioner – Operations HQ, Formation Commanding Officer and OC District pending the Service's confirmation.
- **Privileged MFA.** SMS OTP is not an approved factor on its own for privileged roles. Multi-factor authentication for privileged accounts (authenticator app or hardware key) is not implemented and awaits an institutional decision.
- **One sender ID.** A single sender ID setting serves the primary and fallback providers.
- **Domain functions without a page.** `training.trainingHistory` exists in the domain layer but is not yet exposed in the interface. Technical appointments (appoint and end) now have a page, `/app/admin/technical` (v0.24, D-02).
- **Hosting model (v0.24).** The automation scheduler runs inside the application process, so ZPS-OMS needs a long-running Node.js server; a serverless platform would not run its jobs. Multiple instances are safe (MariaDB named lock).

## 3. Quality and testing gaps
- Accessibility: automated WCAG 2.2 A/AA rules pass (axe-core, `docs/evidence/accessibility.md`) and pages reflow at 320 px and 200 % zoom (`docs/evidence/reflow.md`). A manual audit with keyboard-only use and a screen reader, and user testing with representative roles (NFR-007), are still required.
- Exported .xlsx files are validated structurally (ZIP, CRC and XML checks) but have not yet been opened in a licensed Excel installation (KNOWN_ISSUES 6).
- Tablet layouts (768 px and 1024 px) and A4 print output are now tested automatically (`e2e/reflow.spec.ts`, `e2e/print.spec.ts`); the print test covers the roster print view, one report, the dashboard and four public pages, not every page, and checks layout rather than a physical printer.
- The route audit verifies the status and access decision of every static page and representative record pages for every account (it refuses to run if a static page is missing from its list, v0.24), not every button on every page; the Playwright journeys cover the main workflows.
- The load test runs on a single developer machine against the local database; it is a baseline, not a capacity test.
- Single language (English), as NFR-012 specifies "English first".

## Resolved since v0.1
| v0.1 limitation | Now |
|---|---|
| Authentication was a role simulator | Username and password sign-in with scrypt hashes, account lockout, device throttling, forced password change, session revocation and context switching (`src/server/domain/auth.ts`, `sessions.ts`) |
| Workflow definitions read-only | Assignment and transfer decision chains are configurable and versioned (`decision-chains.ts`, v0.6.0) |
| No scheduler; reminders on dashboards only; effective-dated changes applied on request | Automation engine with 14 jobs: effective-dated organisation changes, assignment time events, review, contribution, maintenance and custody reminders, overdue approvals, access expiry, unusual access, stores reorder, scheduled reports, backup monitor, restore drill, housekeeping (`src/server/jobs/engine.ts`) |
| PDF via browser print only; Excel as CSV | Server-side roster PDF (pdfkit, free) and a dependency-free .xlsx writer (`src/server/lib/xlsx.ts`) |
| No backup automation | Verified mysqldump backups, backup monitor and periodic restore drills that check schema version and the audit chain (`platform.ts`, DEC-060) |
| No Playwright E2E, no axe-core scan, no zoom testing | 8 Playwright journeys, axe-core scan (62 page views), reflow at 320 px and 200 % zoom, phone review of all 27 dashboards |
| No load test | Dependency-free load and page-weight baseline (`npm run test:load`) |
| CSP allowed inline scripts | Per-request nonce policy with `'strict-dynamic'` (DEC-067) |
| Tablet and print checked by design only | Automated tablet-width and A4 print tests |
| No scheduling or correspondence (later phase) | Modules 16 and 17 implemented (v0.9.0, DEC-068) |
| No session list or sign-in history | Active sessions, per-session revocation and sign-in / account history (v0.9.0) |
| Synthetic-only rules everywhere | Environment-based rules; production baseline and first-account setup (v0.9.0, DEC-069) |
| No dependency scanning | `npm audit` for production packages in CI |
| Browser tests and probes run only on a workstation | Production-build Playwright suite and security probes in CI (`e2e.yml`, v0.24); migration certification in CI |
