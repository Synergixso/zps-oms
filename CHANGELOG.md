# Changelog

All notable changes to ZPS-OMS. Dates are Africa/Lusaka.

## [Unreleased] — Public website search engine optimisation (DEC-116)
Branch `feature/v0.26-public-seo`. No migration, catalogue unchanged (31 roles, 106 permissions).
- **Public pages only.** `/`, `/about`, `/features`, `/technical-team`, `/how-it-works`, `/contact`, `/terms` and `/data-policy` have their own titles (template "%s · ZPS-OMS"), descriptions taken from each page's text, canonical URLs, Open Graph and Twitter card metadata, and `index, follow` robots.
- **Social card.** `/social-card.png` (1200x630 PNG, built at build time, referenced by each page's Open Graph and Twitter metadata) with the unaltered crest file and the green/white/blue band.
- **Structured data.** Home-page JSON-LD (GovernmentOrganization + WebSite) using only facts on the site, escaped, with the request CSP nonce.
- **robots.txt and sitemap.xml.** Public pages allowed and listed; `/app`, `/api`, `/setup`, `/register/status` and `/maintenance` disallowed and never listed.
- **Never indexed.** Every route other than the public pages sends `X-Robots-Tag: noindex, nofollow` (proxy for pages, `next.config.ts` for the API) and a noindex robots meta tag (root-layout default). `/login` and `/register` are noindex.
- **Configuration.** The canonical origin is `ZPS_PUBLIC_BASE_URL`, else the `notify.app_base_url` setting; with neither, nothing is indexable (fail closed). Never taken from the request.
- **Tests.** `tests/seo.test.ts` (12) and `e2e/seo.spec.ts` (4, production build).

## [0.25.0] — 2026-12-01 — Superadmin Command Centre, Chief Platform Custodian, Developer & Design Studio (DEC-115)
Branch `feature/v0.25-superadmin-command-centre`. Migration 033 (additive). Catalogue unchanged (31 roles, 106 permissions).
- **Command Centre** (`/app`, Superadmin only): eight real KPIs (availability shown Not available: no monitoring source), configurable quick actions, and twelve panels — alerts and incidents, system health (ONLINE / DEGRADED / OFFLINE / NOT CONFIGURED / NOT VERIFIED from recorded checks), security operations with a 30-day sign-in chart, account provisioning, email / SMS / OTP, automation, audit and compliance (counts only), measured infrastructure, activity trends (24 h, 7, 30, 90 days), system usage, module inventory (derived from the catalogue), workspace and release status. Separation-of-duties notice. Other role dashboards unchanged.
- **Chief Platform Custodian** designation for the platform owner: descriptive only, no permission or rank.
- **Platform alerts** (`/app/platform/alerts`): derived from real technical conditions by the new `platform.alerts` job in the existing engine; deduplicated with occurrences; audited lifecycle (acknowledge, assign to a technical administrator, investigate, resolve with a note, close once the condition has cleared, reopen); acknowledging never resolves; a recurrence reopens.
- **Verify audit chain** on request, recorded with the requesting administrator (`audit_verifications`).
- **Developer & Design Studio** (`/app/platform/studio`): version, commit, recorded quality evidence (never shows a missing run as a pass), release status, design tokens (read-only), documentation links, and the account's own Command Centre layout (order, visibility, quick actions, density).
- **Fixes.** The sidebar no longer highlights System health on nested platform pages; the module list is a shared catalogue (`src/lib/modules.ts`).
- **Records.** `docs/superadmin/SUPERADMIN_COMMAND_CENTRE.md` and the gap analysis; tests `command-centre` (10) and `e2e/command-centre.spec.ts` (4).

## [0.24.0] — 2026-12-01 — Final codebase audit, defect resolution and production-readiness hardening (DEC-114)
Branch `release/v0.24-production-hardening`. No rebuild, no applied migration changed, no new migration, catalogue unchanged (31 roles, 106 permissions).
- **D-01 DIR exemptions.** The office that recorded an exemption can now list and revoke it on `/app/dir/coverage` ("Explanations recorded by this office"); the officer returns to outstanding and the revocation is audited.
- **D-02 Technical appointments.** New page `/app/admin/technical` for national access administrators (`grant.assign`): technical posts, current holders, appoint with an authorising reference, end with a reason (history kept). Candidates hold technical roles only (DEC-094).
- **D-03 Configuration check.** `check:config` now warns in production about a missing Employee Number format, a missing `ZPS_SECRETS_KEY`, and a remote database without TLS.
- **D-04 Breadcrumbs (HIGH).** Breadcrumbs no longer link to route folders that have no page (`src/lib/routes.ts`, test-enforced). In a production build those links left a background prefetch open and the page never settled; a click led to a 404.
- **D-05 Reflow.** The registration dashboard filters no longer overflow at 320 px (WCAG 1.4.10).
- **D-06 Housekeeping.** An unused registration helper removed; remaining unused exports triaged.
- **D-07 CI.** New "Browser regression" workflow (`e2e.yml`): the full Playwright suite against a production build plus the security probes, on PRs into main, weekly and on demand. `ci.yml` adds migration certification (`scripts/verify-migrations.mts`: fresh install, idempotent re-run, organisational integrity). Playwright gains a production mode (`E2E_PROD=1`).
- **D-09 Route audit.** Four pages added since v0.19 are now audited, and the audit refuses to run if a static page is missing from its list.
- **D-11 Reflow on Linux.** Found by the new CI browser run: filter tabs on transfers, tasks and contributions now wrap, and every scroll container is a positioning context so screen-reader captions and labels no longer widen the page (`/app/platform`, `/app/transfers`, `/app/stores/requisitions/new` at 320 px). Guard test added.
- **D-10 CI runner.** The browser regression job is pinned to `ubuntu-24.04`: `ubuntu-latest` (26.04) has no Playwright 1.56 Chromium build.
- **Integration verification.** Live Smartfore check: authentication passed, 0 credits and no approved sender ID, so no live SMS was sent (DEC-114). SMTP not configured.
- **Documents.** Final audit pack in `docs/audit/` (release audit, defect register, security review, database and migration audit, regression report, integration verification, production readiness assessment); new `docs/KNOWN_ISSUES.md`; README, KNOWN_LIMITATIONS, deployment guide (hosting model, database TLS, CI) and readiness documents updated.
- **Status.** Production candidate. Institutional approval not recorded. Production deployment not authorised.

## [0.23.0] — 2026-11-30 — Officer account management, administrator-assisted registration and the official structure (DEC-113)
- **Authority.** Only the Superadmin and System Administrators review, approve, activate and create officer accounts (new permissions `account.registration.review`, `account.create`; national for Superadmin and HQ Tech, within scope for Division/Unit, District and Station System Administrators). Command and personnel roles no longer approve registrations. Server-side checks on every operation; no self-decision or self-creation.
- **Lifecycle.** Approved (identity verified, personnel record confirmed) and Activated (account created, no role) are separate; Rejected with reason; Suspended remains the account status.
- **Create Officer Account** (`/app/admin/registrations/new`): administrator-assisted registration for senior officers and officers who cannot use the portal — verification method and note, administrator acknowledgement (terms never attributed to the officer), one-time temporary password (hash only, change at first sign-in).
- **Dashboard** (`/app/admin/registrations`): overview (total, pending verification, pending approval, approved, activated, rejected, suspended, administrator-created), review queue with search and filters, correction, approval, activation, rejection, grant of the requested role through the standard grant (four-eyes).
- **Registration page** "Create ZPS-OMS Account": the 12 prescribed fields in order with icons, searchable Rank and hierarchical Station (only the chosen Division's units; formations never get a General Duties district), restricted Role, password visibility toggles, consent linked to new `/terms` and `/data-policy` pages (pending approval), hero with officers in the official uniform (from the approved reference), four feature blocks.
- **Official structure.** The 36 published Police Districts of the ten Provincial Divisions with grade (A/B) and commanding appointment, loaded by an idempotent reference sync in every environment; the three synthetic placeholder districts took their official names; no duplicates. Ranks: the existing 12 records only. Discrepancies documented in `docs/workflows/OFFICIAL_STRUCTURE.md`.
- **Records.** Migration 032; `db/official-structure.ts`; corrections page moved to `/app/personnel/corrections`; tests `registration` (20); browser specs updated.

## [0.22.0] — 2026-11-30 — Officer self-registration and Service Headquarters–rooted membership (DEC-112)
- **Membership.** `membershipPath` and `membershipIntegrity` check that every active unit and officer account resolves through the organisation tree to Service Headquarters (no orphans or cycles). Formation membership is a separate, dated association (`personnel_formation_memberships`). New `personnel_records.employee_number` (unique, distinct from the Service Number).
- **Registration.** `/register` (linked from the sign-in page): the ten prescribed fields in order, work-location selectors narrowed to the real tree (HQ, Division, District, Station), rank and formation lists, password guidance and show/hide, Zambian mobile validation, privacy acknowledgement, per-device throttling. No account is created on submission; the applicant gets a reference and a status page (`/register/status`) with optional SMS verification through the provider OTP.
- **Review and activation.** `/app/personnel/registrations` for officers holding personnel verification over the posting: search, register comparison, organisational path, correction with reason, approve or reject with reason, history. Approval confirms the personnel record (new record, or Employee Number, posting transfer with history, formation) and creates an ACTIVE account with the officer's own password and no role. Self-decision refused; sign-in stays Service Number + password.
- **Profile.** Verified service identity, membership path, formation, offices, technical appointments, posting history; correction requests decided by personnel administration.
- **Technical officers.** Registered as serving officers; technical roles remain separate from rank and posting and scoped to their Division, District or Station (tests 18–22). No new role or permission.
- **Records.** Migration 031; `domain/registration.ts`, `actions/registration.ts`, `components/registration-form.tsx`; template AUTH_ACCOUNT_APPROVED; tests `registration` (15) and `e2e/registration.spec.ts`; `docs/workflows/OFFICER_REGISTRATION.md`.

## [0.21.0] — 2026-11-30 — Full-content Daily Incident Report delivery by DIR inbox, email and SMS (DEC-111)
- **One message, three channels.** A DIR sent to an office is composed once (`daily_report_messages`, SHA-256) and the same complete text reaches each office holder in the DIR inbox (with a full-text notice), by email and by Smartfore SMS. SMS is multipart and never shortened or replaced by a sign-in notice. Each channel has its own delivery row (new `IN_APP` channel), attempts, retry and audit; one failing never stops another.
- **Classification policy.** Reports carry a classification (Unclassified, Restricted, Confidential; existing reports Restricted). The platform owner decides on the DIR settings page which classifications may use email or SMS; a refused channel is recorded as `WITHHELD` with the reason and audited. Optional maximum SMS parts and OTP-verified numbers only. Labels and default policy pending confirmation.
- **Cost before sending.** The report page shows recipients and channels, characters, encoding, SMS parts and credits, the last known balance and the exact message; the sender confirms the credits before submitting.
- **Send-time check.** Before each email or SMS: recipient still active and holding the office, policy still permitting, text unchanged (hash), address read again from the personnel record. SMS provider reference `<delivery>.<attempt>`.
- **Status and retry.** "Delivery by channel" on the report page (inbox, email, SMS; provider reference, attempts, last attempt, reason). Smartfore acceptance shown as "accepted by the network (no handset receipt)". The sender or the platform owner retries one failed channel only.
- **Fixes.** SMS part counting now uses 153/67 characters per part once a message is split (bulk SMS estimates were low for long messages); `notification_events.sms_text` widened to MEDIUMTEXT so long SMS are never cut by the column. CI: the callback test now points the application pool at the test database (87a23e7).
- **Records.** Migration 030; `domain/dir-delivery.ts`, `lib/sms-segments.ts`; tests `dir-delivery` (16); browser spec updated; docs: DIR workflow section 8, notification engine, Smartfore section 8a.

## [0.20.0] — 2026-11-29 — Smartfore Lending Bulk SMS and OTP (DEC-110)
- **Gateway.** Smartfore adapter written to the published API (send, balance, send status, cancel, OTP send/verify/status); provider-independent gateway with a fallback provider on account- or service-level failure. Statuses are network acceptance only (SUBMITTED, PROVIDER_ACCEPTED, FAILED, CANCELLED, UNKNOWN), never DELIVERED.
- **Credentials.** Encrypted secrets store (AES-256-GCM, master key in `ZPS_SECRETS_KEY`); API key entry with masked hint; approved sender IDs enforced from the provider's list; connection and balance test; last success and error; rate-limit headers; delivery statistics; configuration history; production activation checklist.
- **OTP.** Phone verification on the profile page and a reusable step-up check; the provider keeps the code, so ZPS-OMS never stores it; application throttling; five wrong attempts lock a code.
- **Templates.** Account-security (7) and administrative (11) templates, plus a DIR submission confirmation; platform-owner overrides without code changes. Notices added for access granted or revoked, suspension, temporary password, sessions ended, request approval flow, appointments, acting expiry, transfers, training decisions, meeting and fleet reminders.
- **Bulk SMS.** `/app/communications/bulk`, permission `comms.bulk.send` (roles pending confirmation): scope, approved purpose, preview, exact-count confirmation, batches of at most 1,000, send status, cancel, daily limit, audit.
- **Jobs and records.** Smartfore send-status polling, bulk-status refresh, hourly low-credit check, OTP expiry; alerts to technical administrators on provider account failures. Migration 029; `docs/integrations/SMARTFORE_BULK_SMS.md`; `tests/smartfore.test.ts` (11 tests).

## [0.19.0] — 2026-11-29 — Codebase audit, documentation, email/SMS notifications, Daily Incident Report, deployment notifications
Branch `dev/v0.19-audit-notifications-dir` (owner directive of 29 Nov 2026).
- **Audit (Phase 1).** `docs/audit/CODEBASE_AUDIT_v0.19.md`, with findings by area and severity. `scripts/code-audit.mjs` found 0 import cycles and, after manual review, 0 domain entry points without an authorisation guard. `npm audit`: 0 vulnerabilities. The schema has 110 InnoDB tables, all with primary keys, and all 228 foreign keys are indexed. Closed issues #1 and #2 were re-verified.
- **Documentation (Phase 2).** File headers for the security-critical core and every server-action module; a misleading sign-in comment corrected (Service Number, DEC-096); README section 10 corrected; Division name drift fixed in 13 documents; new conventions and troubleshooting guides.
- **Email and SMS (Phases 3–5, DEC-107, supersedes DEC-013).** SMTP (nodemailer 10.3.1, pinned), Beem Africa and Africa's Talking adapters written to the published APIs, and a unified engine: transactional outbox, one email and one SMS per event, independent channels, back-off retries, crash recovery, delivery receipts (Beem polled; Africa's Talking callback with secret token), masked delivery log, owner-only configuration with secrets in the environment only, and a template library (24 templates). Both channels ship disabled. Migrations 025 and 028.
- **Daily Incident Report (Phase 6, DEC-108).** Daily reporting from the grassroots to the Inspector General (final destination), routed by offices and relationships, never by rank: one record per officer per day; acknowledge, comment, return, resubmit, forward, escalate (urgent) and close; accountability per office with explanations (exemptions); IG Service-level view; configurable deadline (empty until confirmed) and reminders (Africa/Lusaka); pages `/app/dir`. Migration 026.
- **Deployment notifications (Phase 7, DEC-109).** Deployment types with calendar-month defaults (Platoon movement 3, standard 6, extended 12+); expected completion with no automatic termination; recall (same tenure rule as a release); revised dates with history; 7/3/1-day and completion reminders; notices on every authorised transition, including to officers without an account. Migration 027.
- **Security (Phase 9).** Callback authentication; separation of Superadmin, Technical Services and command authority for reports and configuration.
- **Fixes found during the work.** The `.gitignore` rule `coverage/` also hid the DIR coverage page (now anchored to the root). Deleting notifications was blocked by notification events (migration 028); the beta reset now removes removed accounts' notification data. A roster browser test race was fixed. The DIR id prefix was changed to `dyr_`, avoiding a clash with directives (`dir_`).
- **Tests.** 46 unit and integration files; new: notification-engine (14), daily-reports (14), deployments (7), security-communications (5); browser spec `e2e/daily-reports.spec.ts`.

## [0.18.2] — 2026-11-29 — Placement of the Police Training Schools and College; beta account deletion
- Lilayi Police College is placed under Service Headquarters and headed by a Commandant; the School of Public Order Maintenance (SPOM) is a component of Kamfinsa Mobile Unit Division and Geoffrey Mukuma Paramilitary Training School (Sondela, "PABTA City") a component of the Paramilitary Battalion. Each Division has three components: Central Administration, its school, and Operations (DEC-105; migration 024, seed step 023).
- "Mobile Unit Division / SPOM, Kamfinsa" is renamed Kamfinsa Mobile Unit Division; the training institutions take the official names and Sondela is added; the recruits register finds schools by their head office.
- Pending (#19): the superior office of each school head (existing lines kept, marked pending confirmation), the SPOM and Sondela head titles, and which Mobile Unit units belong to which component.
- Beta accounts (DEC-106): on the owner's instruction the 113 synthetic accounts listed on the sign-in page and the 74 old removed accounts were permanently deleted with the records that depended on them; the platform owner and 34 office-only accounts remain. The synthetic account list and the `ZPS_SHOW_DEMO_ACCOUNTS` setting are removed from the code.

## [0.18.1] — 2026-11-29 — Official names of the Training Wing schools
- The three schools carry their official names and administrative bases (owner instruction, DEC-104): Lilayi Police College (Lusaka); School of Public Order Maintenance (SPOM) (Kamfinsa, Kitwe); Geofrey Mukuma Paramilitary Training School (Sondela) (Kafue, Lusaka). Migration 023 and seed step 022; Commanding Officer office titles follow. The common Second-in-Command question stays pending (#19).

## [0.18.0] — 2026-11-29 — Beta environment reset, platform owner, Service Number categories, Technical Services support
Beta environment reset, fresh user provisioning and role-based testing directive of 29 Nov 2026 (DEC-099 … DEC-103).
### Added
- **Protected primary platform owner** (Superadmin): one owner account, a platform identity outside the Police command and Technical Services structures; signs in with its owner login identifier; nobody else can change its status, credentials, sessions or access, and Superadmin cannot be granted. Local `npm run owner -- bootstrap | recover` (audited; recovery never creates a second account).
- **Beta reset** `npm run beta:reset -- --confirm-beta-reset`: removes every existing beta account (non-login historical references kept for audit) and provisions fresh synthetic accounts for every command office, every Technical Services post (added for every Province, Formation, District and Station; titles proposed) and every login-eligible role, with unique random temporary passwords in a private, git-ignored, access-restricted manifest. Committed coverage matrix `docs/presentation/BETA_ACCOUNT_MATRIX.md` (no passwords, no service numbers).
- **Service Number categories** (nine, in Senior Officer and Subordinate Officer groups; names and formats pending confirmation) and **effective-dated Service Number history** with an authorised change on the officer record.
- **Technical support requests** (`/app/support`): routed to the nearest Technical Services post, taken, actioned, escalated, resolved and closed; never a command report or approval.
- Employment statuses Deceased and Dismissed; exit statuses deactivate the account and end all access, suspension suspends it.
- `tests/beta-reset.test.ts` (13 tests).
### Changed
- Accounts removed in a reset are not listed as accounts; the owner is excluded from access reviews; the organogram shows platform ownership separately.
### Removed
- Old database backup files and copies (project `backups/`, temporary scratch dumps) and two obsolete v016 test databases.

## [0.17.0] — 2026-11-29 — Outstanding-issue resolution: service-number sign-in, escalation controls, pending decisions
Outstanding-issue resolution, security hardening and institutional validation directive of 29 Nov 2026 (DEC-096 … DEC-098).
### Security
- **Self-appointment refused**: the holder of command-structure authority could appoint itself to any office, including Inspector General. Self-acting appointments and changes to the reporting lines of an office one holds are refused too. Refusals are audited.
- **Disguised identifiers**: request identifiers are resolved to the stored id before every self-check (MySQL ignores case and trailing spaces; `U_PLAT` had passed the "not your own account" check on account status).
- **Four-eyes on account control**: the administrator who created an account or issued its temporary password cannot grant it operational access, and the reverse; officers are notified of every temporary password.
- Access and offices only for accounts linked to a serving officer's record; unlinked accounts cannot sign in or use a session.
### Changed
- **Sign-in by service number for every account**, technical administrators and Superadmin included; the username sign-in is removed. Account provisioning requires the officer's service number (the form never sent it before).
- Provisional arrangements are marked pending in data and in the organogram (migration 021, seed step 022): Training School names, the common Second-in-Command, the Section Commanders' superior line, technical post titles.
- e2e and unit tests sign in by service number.
### Added
- `tests/escalation.test.ts` (18 tests): service-number sign-in, unlinked and suspended accounts, provisioning, self-appointment, disguised identifiers, proxy accounts, technical scopes (HQ, Division, Formation, District, Station), direct requests for operational records, Service-decision states, functional Section workspaces.

## [0.16.0] — 2026-11-28 — Updated organogram: Mobile Unit Sections, Section Commander, Training Wing, officer records
Organogram directive and the organisational structure, police personnel and technical administration clarification of 28 Nov 2026 (DEC-089 … DEC-095).
### Added
- **Mobile Unit Sections branch** (DEC-089): Technical Services, Signals, Police Band and Training Wing Sections, each with a Head of Section, Deputy Head and Section Administrator, directly under Staff II and parallel to the Company Commanders; a Company Administrator in each Company.
- **Functional and operational Sections** (DEC-093, migration 020): Sections classified FUNCTIONAL (Technical Services, Signals, Police Band, Training Wing) or OPERATIONAL (B/Mountain, Mindolo, 16 Feet, SAFF, Mopani); a Detachment's geographical District recorded separately from its Company.
- **Section Commander** (DEC-090): Platoon-level operational office of each operational Section under the Area Commander, peer of the Platoon Commander, outside every Company; Platoon-level field functions ("Platoon / operational section command"). **Functional Section workspace** (`/app/command/section`) for Heads of Section, Deputies and Section Administrators.
- **Technical Services and System Administration structure** (DEC-094, seed step 021): technical posts at Headquarters, Division, Formation, District and Station under the Director – Technical Services (pending confirmation); technical administrators linked to officer records; technical appointment panel on their dashboard; separate technical tree in the organogram.
- **Separation of duties** (DEC-094): technical and operational roles never combined in one account; technical accounts can never hold or act in command offices.
- **DIG Administration — Technical Services and Training Wing** (DEC-091): Commissioner and Deputy Commissioner – Administration, Director and Deputy Director – Technical Services, three Training School Commanding Officers, one common Second-in-Command, Staff Operations I–III with Deputies, Training Officer and Deputy. School names are placeholders until the Service supplies them.
- **Recruits register** (`/app/recruits`, migration 019): Training Wing schools only; recruits have no personnel record, office or account.
- **Officer records** (DEC-092): serial number, official e-mail, phone, and the current office on the officer record; accounts linked to one serving officer (`users.personnel_id`).
- **Dynamic organogram** (`/app/organogram`): built live from offices, holders and relationships; branch, office-type, search and vacant filters; administrative vs operational offices drawn differently and labelled; the common Second-in-Command drawn once; parallel reporting noted; Superadmin shown outside the chain; recruit counts apart.
### Changed
- **Sign-in:** an officer signs in with the service number of the linked record (username kept for technical and unlinked accounts). Role, scope and office are still resolved after sign-in.
- Staff I now reports to the Deputy Commanding Officer, Kamfinsa Mobile Unit (the earlier line is end-dated); the Mobile Unit's top offices are titled Division Commander and Deputy Commanding Officer.
- **Area Commander** (DEC-095): holds the office by appointment; the synthetic account no longer holds a Company Commander role.
- Named MariaDB locks are per database. Organogram filters and tree reflow at 320 px.
- e2e: Journey 5 (training chain) split into four serial stages with their own budgets; first accessibility spec budget measured and raised.

## [0.15.0] — 2026-11-28 — Executive portfolios: training, operations administration, coordination; presentation readiness
Final master development directive of 28 Nov 2026 (Parts A–N).
### Added
- **Executive hierarchy and appointments** (DEC-088): the IG has no superior; DIG Operations, DIG Administration and DIG Special Duties / State House report directly to the IG and never instruct one another. DIG Administration and DIG Special Duties appointees hold their own office without a new application role (the catalogue stays at 31 roles).
- **Differentiated executive dashboards**: IG oversight of the three portfolios; DIG Operations operations administration; DIG Administration training and aggregate workforce strength; DIG Special Duties coordination.
- **Training and professional development** (`/app/training`, migration 018, DEC-086): needs, institutions, course catalogue, sessions and capacity, nominations, recommendation by a different officer, approval by the DIG Administration office, attendance, results, certificates and renewal; oversight by Division; SPOM / Mobile Unit delivers without administrative subordination.
- **Operations administration** (`/app/operations`, DEC-087): public-order and illegal-mining administrative register with progress, resource requests, outcome and post-event review; **mining security services** (`/app/operations/security-services`): partners, agreements on duty areas, officers required vs assigned, service reports.
- **Inter-office coordination** (`/app/coordination`): restricted requests between executive offices (DIG Operations ↔ DIG Special Duties / State House, DIG Administration ↔ DIG Operations); the receiver acts; protection and movement terms refused.
- Navigation group "Portfolios"; help text; seed step 019 (synthetic portfolio data); e2e `portfolios` journeys; portfolio coverage matrices, Special Duties coordination specification, presentation runbook, account matrix, data catalogue and readiness report (`docs/portfolios/`, `docs/presentation/`).
### Changed
- Company Commander reporting route: Company Commander → Staff II → Staff I → Divisional Commander, Mobile Unit, as stated by the stakeholders (issue #2; seed step 018 end-dates the interim direct line).
- Permissions: `training.*`, `opsadmin.*`, `secservice.*` granted to existing roles (102 permissions × 31 roles).
### Fixed
- Migrations test: targeted 120 s budget for the one test that provisions a complete database twice (measured ~19 s unloaded, ~34 s under load); the suite default is unchanged.
- e2e network-idle waits now fail with the list of still-open requests instead of timing out silently (`e2e/settle.ts`).

## [0.14.0] — 2026-11-28 — GitHub issue resolution: controlled import, scanner interface, configuration check, negative tests
Master execution instruction of 28 Nov 2026 (issues #1–#17).
### Added
- **Controlled data import** (`/app/import`, issue #8, DEC-082): validate a CSV, review every row, import all or nothing; personnel rows follow the registry rules and scope (synthetic only outside production); establishment rows become organisation change proposals approved by a different officer; duty station and record basis on CREATE_UNIT; audited with the file fingerprint.
- **Malware scanner interface** (issue #12, DEC-083): ClamAV `clamd` adapter (free, no dependency); production refuses uploads until a scanner is configured; correspondence uploads are scanned and the outcome audited.
- **Deployment configuration check** (issue #11, DEC-084): `npm run check:config`, also logged at start-up; deployment runbook (TLS, release, rollback, logging) in DEPLOYMENT_GUIDE.
- Official public references for the national structure (`command-architecture/OFFICIAL_PUBLIC_REFERENCES.md`), DPIA preparation pack (#13), SSO integration design (#9), assistive-technology audit plan (#15), DEC-075 review updated with directive-confirmed items and required signatories (#7).
### Fixed
- Personnel registered and units created in **production** were flagged as synthetic (`synthetic = 1`); they are now Service records.
- The synthetic Area Commander account also held the A Company Commander office (v0.13.0), so its report form defaulted to the wrong office; the Area Commander is again a distinct appointment (seed step 017, DEC-085).
- DIG Special Duties office title corrected to "Special Duties / State House"; Divisional / Deputy Divisional Commander rank labels follow the published structure.
### Security
- Negative tests: DIG Administration cannot reach Operations records by list, id, workspace or personnel register (H-3 pending, #6); report recipients cannot be added or hijacked; a junior office cannot decide a conflict (#5); expired acting authority stops at once. Security probes for the import page.
### Documentation
- Organisational model rewritten (established vs synthetic records); Mobile Unit reporting structure extended to Companies and Detachments; DEC-081 confirmed (issue #1 closed).

## [0.13.0] — 2026-11-28 — Kamfinsa Mobile Unit established structure and field command
Institutional compliance directive of 28 Nov 2026 (Technical Services Section, Kamfinsa Mobile Unit). Plan: `docs/MASTER_DEVELOPMENT_PLAN.md`.
### Added
- **Established Kamfinsa Mobile Unit structure** (DEC-078): HQ, A, B, C and D Companies; HQ 5 (Kitwe), B4 (Sikanze Police Camp, Lusaka), A2 (Kabwe), A4 (Mansa), D3 (Mufulira) and D4 (Choma) Detachments under their stated Companies, recorded as established (not synthetic) with the directive as source. New `org_units.duty_station` (migration 016) — the administrative base, never a tracked position. Organisation directory and unit pages show the duty station and the record basis (established or synthetic). Provincial Divisions and the named formations are recorded as established coverage.
- **Company, Deputy Company and Detachment Commander offices** (DEC-079): Detachment Commander → Company Commander (primary) and Deputy (parallel recipient); Deputy → Company Commander; Company Commander → Divisional Commander, Mobile Unit (interim, to be confirmed). The Deputy assumes duties only through a dated acting appointment.
- **Platoon command** (`/app/command/platoon`, DEC-080): for the Platoon Commander, directly in charge of the officers on the ground — field chain, platoon officers and availability, daily attendance register (migration 017: one status per officer, complete, correctable for 7 days, delegable as *Record platoon attendance*, audited), instructions and reports.
- **Area command** (`/app/command/area`): platoon attendance as counts only, both reporting channels, reports awaiting the office, reports submitted with each recipient's status, and the partner-organisation engagement register (metadata only; delegable as *Record partner-organisation engagements*).
- **Company / detachment command** (`/app/command/company`): Detachments or Platoons with duty stations, commanders, strength and the latest report addressed to the office.
- **Accountability record** on every directive (§13.4): originating officer, issuing authority (acting reference), responsible officer, parent unit, acknowledgement, latest progress, completion, escalation history and audit trail.
- Navigation entries per office type; help text; breadcrumbs.
### Security
- Six new security probes (43 in development): foreign offices are a neutral 404; the Area Commander never receives individual attendance or personnel; a Detachment cannot open another Company. Refusals are SECURITY audit events.
### Changed
- Office label "Platoon Commander (Section/Platoon Commander)". Status register gains 13 criteria (K-01 … K-13).
### Referred to the Project Manager
- Role catalogue reference (27 vs the approved 31, DEC-081); the KMU HQ superior of Company Commanders; the full detachment list; Area Commander role (M-3); CF-1, H-3, C-18; external dependencies.

## [0.12.0] — 2026-11-28 — Personnel availability in scheduling, strict style policy, CI observed
### Added
- **Personnel availability in the administrative calendar** (Module 16, M16-2): current availability of serving personnel in the user's personnel scope, grouped as available, in the assignment process, on assignment or unavailable, derived from disposition status; changes between those groups on the day they took effect (one line per day and home unit, linking to the unit's personnel register); approved assignments due to commence. Scoped by `personnel.view` and `assignment.view`; an administrative status only, never a location.
### Security
- **Production `style-src 'self'`** (KNOWN_ISSUES 14): the 14 inline style attributes became literal utility classes (`src/components/sizing.ts` for widths, heights and tree indentation; class lists for chart colours, grid lines and hero positions; a stylesheet for the last-resort error page). Development keeps `'unsafe-inline'` for the Next.js dev server. New security probes check the production policy and that 11 public and back-office pages send no inline styles (39 probes).
### Changed
- CI uses `actions/checkout@v5` (Node.js 24); v4 raised GitHub's Node.js 20 deprecation warning.
### Verified
- GitHub Actions observed for the first time from this environment: runs #1–#7 all successful (KNOWN_ISSUES 11, X-07).
- Full local run: type check and lint clean; 191/191 unit and integration tests; Playwright 30/30; route audit 0 server errors; production build 0 warnings; security probes 39/39. Status register: implemented 88.8 %, verified 88.4 % (baseline 64.0 % / 63.1 %).

## [0.11.0] — 2026-11-27 — Institutional command hierarchy, directives and status reporting
### Added
- **Development status report** (`COMPLETE_ZPS_OMS_DEVELOPMENT_STATUS_REPORT.md`, `UPDATED_IMPLEMENTATION_PERCENTAGES.md`), generated from a weighted requirement register (`scripts/status-register.mts`, `npm run docs:status`): baseline 64.0 % implemented / 63.1 % verified; current 88.4 % / 87.6 % after the DEC-075 sign-off was added as a blocked criterion (remaining work is mostly blocked by external dependencies).
- **Command and Reporting** (DEC-074): command offices separate from ranks and roles; dated appointments; typed reporting relationships (primary command, primary reporting, parallel reporting, administrative coordination) with loop prevention; the IG as the highest authority with no superior; directives issued only downward to the office directly below, acknowledged, assigned onward level by level, progressed, completed and closed with consolidated status; status reports routed automatically to the designated superior and parallel recipients as **one report with one recipient record per office**, with acknowledgement, review, return, resubmission, forwarding and closure; acting appointments with delegated actions and expiry (DEC-077); conflicting tasking referred to the nearest common superior, never decided automatically; integration with manpower requests, assignments and transfers within the issuer's scope.
- Mobile Unit structure (synthetic, DEC-075): Constable → Sergeant → Inspector → Section/Platoon Commander → Area Commander; the Area Commander's channel A (Kitwe District coordination and parallel reporting) and channel B (Staff II → Staff I → Divisional Commander → Commissioner → DIG Operations → IG).
- Pages: `/app/command` (overview), directives received/issued/new/detail, reports received/submitted/new/detail, acting appointments, conflicts, structure; a command panel on the dashboard of every office holder; appointment-only dashboard for ranks without an application role (DEC-076).
- Automation: `command.acknowledgement-reminders`, `command.report-reminders` (with escalation to the next superior), `command.acting-expiry`.
- Migration 014; seed step 014 (development only): 28 offices, 29 relationships, five new synthetic accounts.
- **DEC-076 governed** (owner direction): appointment-only command access for Sergeant and Constable offices only (explicit list, never derived from an undecided mapping); changed only on the platform console with a reason, and in production with a Service decision reference; audited before and after; *Users & access* lists appointment-only accounts with whether the policy gives them access; account pages show command offices; scoped technical administrators can support appointment-only accounts within their office's unit.
- **DEC-075 advisory validation review** (`docs/command-architecture/DEC-075_VALIDATION_REVIEW.md`, not an institutional validation): Area Commander → Company Commander mapping withdrawn (migration 015); open questions listed for decision; sign-off sheet.
- Tests: `command` (13, Tests A–J), `appointment-access` (6), Playwright `command.spec.ts` (5), 10 new HTTP security probes; `docs/command-architecture/` (8 documents) and `COMMAND_AND_REPORTING_TEST_RESULTS.md`.

## [0.10.0] — 2026-11-27 — Final system completion: 31-role catalogue and restricted liaison workspaces
### Added
- **31-role catalogue in four levels** (Tier 1: 7, Tier 2: 12, Tier 3: 11, Tier 4: 1; DEC-072), numbered 1–31 in the directive's order. Codes unchanged; former roles 7–17 are now 8–18 and 18–27 are 20–29.
- **Four Police Intelligence Officer roles** (07 National, 19 Division, 30 District, 31 Section/Police Station) with their own dashboards, navigation (page names per tier), figures, quick actions, activity chart, help and notifications. They hold only the restricted `liaison.*` template (DEC-073).
- **Liaison administration** (`/app/liaison`: register, assigned references, submission status, receiving and review queue, acknowledgements, report reference tracking, organisational routing, history, record and detail pages). Metadata only: generated `LIA-` reference, document reference number, offices, dates, responsible officer, administrative classification, status, approval reference and routing history. There is no content field, and reference fields refuse free text and excluded terms. Drafts are need-to-know; only the receiving office's officer records receipt, acknowledges, closes or routes onward; routing follows the line of command to an office with an assigned liaison officer.
- **Safe role migration**: any role outside the catalogue is retired, its permissions removed, its live assignments revoked (history kept) and recorded in `role_reassignments` with no guessed replacement. Unreferenced rows are deleted. An authorised grant resolves the flag, and *Users & access* lists open flags within the administrator's scope.
- Migration 013 (additive): `role_reassignments`, `liaison_records`, `liaison_routing`. Seed step 013 (development only): six synthetic liaison officers and five example records.
- Tests: `liaison` (8), `role-migration` (2); Playwright `liaison.spec.ts` (5: all four liaison roles, free-text refusal, routing, cross-Province 404, denied registers, axe scan); 13 new HTTP security probes. Reflow is now split per tier.
- Documents: `FINAL_CODEBASE_AUDIT`, `ROLE_DEPRECATION_AND_MIGRATION_REPORT`, `ALL_17_MODULES_COMPLETION_REPORT`, `MULTI_TENANT_SECURITY_REPORT`, `INTELLIGENCE_LIAISON_SCOPE_AND_ACCESS_CONTROLS`, `END_TO_END_TEST_RESULTS`; generated `UPDATED_31_ROLE_CATALOGUE`, `UPDATED_PERMISSION_MATRIX` and the four tier verification documents (replacing `ALL_27_ROLES_VERIFICATION`).
### Fixed
- The dashboard module panel said "15 active · 2 planned" and called Modules 16 and 17 "planned for a later phase", although both shipped in v0.9.0.
- Liaison step confirmations were lost when a successful step removed its form; steps now return to the record with a confirmation banner.
- Breadcrumbs for the liaison routes.
- The reflow browser test could exceed its 30-minute limit on a cold build cache; it now runs one test per tier.
### Changed
- The excluded-term screen used by correspondence, calendar, manpower, stores and assets also refuses *informer* and *covert*.
- CLAUDE.md states the liaison boundary; documentation generators derive role counts, tiers and numbers from the catalogue.

## [0.9.1] — 2026-11-27 — Master final engineering directive: integrity, paging, lint, verification
### Fixed
- Ten registers (requests, manpower, vehicles, maintenance, assets, store items, requisitions, transfers, correspondence, users) stopped silently at 300–500 rows: now paged with true totals (`domain/paging.ts`, `components/pager.tsx`). The rosters index, audit explorer and security events are paged too (the audit explorer showed only the latest 200).
- Dashboard figures and queues (overdue requests, staff workspace lists, open and validated maintenance, service overdue, assets by status, stores queues, failed sign-ins in 24 h) are counted or filtered in SQL over the whole scope instead of being derived from capped lists.
- Refused reads of personnel records are now audited with the record reference, as in every other module.
- Nine React-hook findings (sidebar storage and drawer state, contact form counter, chart offsets) rewritten.
### Added
- Audit events for assignment decisions, transfer release, decline and cancellation, and personnel corrections record before/after values, the authorising unit and the delegation reference (`policy.delegationReference`).
- Navigation pending indicator on sidebar links and error boundaries (`app/app/error.tsx`, `app/global-error.tsx`); sort control on the requests register. A route-level `loading.tsx` was removed during final regression because streaming turned out-of-scope 404 responses into 200.
- Route audit counts a not-found page served with status 200 as an error.
- ESLint with a zero-warning gate in CI (`npm run lint`, DEC-070).
- Tests: `paging`, `transactions` (injected database failures roll back; audit values; disposition refusals).
- `docs/final-delivery/`: existing-system audit, requirements matrix, all-17-modules and all-27-roles verification (generated), workflow test results, cybersecurity verification, beta testing report, production readiness, institutional approval status, execution register, final delivery report.

## [0.9.0] — 2026-11-27 — Full-system completion directive: Modules 16 and 17, production readiness
### Added
- **Module 16 — administrative scheduling** (`/app/calendar`): non-sensitive events (meetings, deadlines, review appointments, administrative training, records inspections) with no location field and operational-term screening; month agenda merging events with assignment review dates, contribution deadlines, own tasks and correspondence follow-ups, all scoped server-side; reminders and outcome tasks (job `schedule.event-reminders`).
- **Module 17 — administrative correspondence** (`/app/correspondence`): incoming/outgoing register with `CORR-` references, duplicate check, assignment to officers of the unit or below, status flow to filing, follow-up dates, RESTRICTED handling, full history; PDF documents with a structural screen (scripts, launch actions, embedded files, encryption, compressed streams), SHA-256 integrity and audited sandboxed download; follow-up reminders and retention-review flags (job `correspondence.follow-ups`). Migration 012; permissions `schedule.*`, `correspondence.*` (DEC-068).
- **Module 02 — sessions and sign-in history** on the profile and account pages; per-session revocation.
- **Release lifecycle and institutional status** (`src/server/lib/release.ts`, platform console, `/api/health` stage): eight stages; approvals cannot be recorded without evidence; institutional approval shown as *Awaiting Formal Institutional Approval* (DEC-069).
- **Environments** (`ZPS_ENVIRONMENT`): labels from configuration; production refuses synthetic identifiers and accepts only the Service's configured formats; production seeds the reference baseline only; first Superadmin via token-protected `/setup`.
- Reports: `FINAL_COMPLETION_AUDIT`, `PRODUCTION_READINESS_REPORT`, `FULL_MODULE_COMPLETION_MATRIX`, `ROLE_DASHBOARD_COMPLETION_MATRIX` and `PERMISSION_VERIFICATION_REPORT` (generated, `npm run docs:completion`), `SECURITY_AUDIT`, `END_TO_END_TEST_RESULTS`, `DEPLOYMENT_READINESS`, `INSTITUTIONAL_APPROVAL_STATUS`.
- Tests: `scheduling-correspondence`, `account-activity`, `release`, `identifiers`, `production-setup`; Playwright `admin-records`, `public-site`.
### Changed
- Public website: the Modules page is removed and `/modules` redirects permanently to `/features`; navigation is Home, About, Features, Technical Team, How It Works, Contact, Login. Public text corrected to describe what is implemented (no "real-time operations", tracking, fuel, leave or training claims; role panel shows the three-tier structure).
- Hard-coded "synthetic"/"prototype" labels replaced by environment-driven labels; outputs (print, PDF, exports) carry the synthetic stamp only while synthetic data is present.
### Fixed
- A fresh production database would have been seeded with synthetic accounts (S1); application-created accounts were always flagged synthetic (S2); the demo account list could be forced on in production (S3); the page CSP replaced the stricter download policy (S5) (`SECURITY_AUDIT.md`).

## [0.8.3] — 2026-11-27 — Nonce CSP, A4 print and tablet tests
### Security
- Content Security Policy now uses a fresh nonce per request with `'strict-dynamic'`; `'unsafe-inline'` removed from `script-src` (DEC-067, THREAT_MODEL T21). API responses get `default-src 'none'`. All pages render per request so their scripts carry the nonce; measured cost is within the DEC-066 budget.
- `tests/csp.test.ts` and `e2e/csp.spec.ts`: nonce uniqueness, policy text, per-request nonce, no violations on normal pages, and a stored-XSS simulation (inline script and `onerror` handler in the server HTML) that the browser refuses.
### Added
- `e2e/print.spec.ts`: A4 print check of the roster print view, a report, the dashboard and four public pages (layout at the 180 mm printable width, chrome hidden, nothing cut off, PDF is A4 portrait); report `docs/evidence/print.md`.
- Reflow test also covers tablet portrait (768 px) and landscape (1024 px, sidebar shown).
### Fixed (found by the print check)
- Public pages printed the site navigation; it is now hidden on paper.
- Tables inside sideways-scrolling regions were cut off on paper (modules catalogue); scroll regions now print in full and tables wrap to the page width.
- Text shortened with an ellipsis on screen (dashboard activity) was cut off on paper; it now prints in full.

## [0.8.2] — 2026-11-26 — Reflow, performance baseline, limitations refresh
### Added
- `e2e/reflow.spec.ts`: WCAG 2.2 SC 1.4.10 / 1.4.4 check of 8 public pages and 107 distinct back-office pages (from every role's navigation) at 320 px and 640 px; report `docs/evidence/reflow.md`.
- `scripts/load-test.mjs` (`npm run test:load`): dependency-free load and page-weight baseline across 27 signed-in roles at 1, 10 and 25 concurrent users, with provisional budgets (DEC-066); report `docs/evidence/load-test.md`.
### Changed
- Notifications centre is paged (50 per page, newest first, filters kept, out-of-range pages clamped) instead of rendering up to 300 at once (`listNotifications`, test `tests/notifications.test.ts`).
- `docs/KNOWN_LIMITATIONS.md` rewritten for v0.8.2: it still described v0.1 (no real sign-in, no scheduler, CSV only, no E2E). It now separates Service decisions, production prerequisites and testing gaps, and lists what was resolved.
### Fixed (found by the reflow check: 5 pages scrolled sideways at 320 px)
- Form controls never grow wider than their container (long option labels); filter-bar fields may shrink.
- Card headers wrap their actions below the title on narrow screens (areas, requests, stores).
- Search bar input may shrink; technical-team service cards use a smaller tile and wrap long titles on phones.

## [0.8.1] — 2026-11-26 — Accessibility (WCAG 2.2 AA automated rules)
### Added
- `e2e/accessibility.spec.ts`: axe-core scan of 8 public pages and the dashboard and Help page of every role (62 page views), WCAG 2.0/2.1/2.2 A and AA; report in `docs/evidence/accessibility.md`; fails on any violation. Dev dependency `@axe-core/playwright` 4.14.1 (owner-approved, DEC-065).
### Fixed (found by the scan; 126 violations of 4 rules on the first run, all in shared components)
- Label in name: the public header logo link, the account-menu button and the notifications bell now expose their visible text as (the start of) their accessible name.
- ARIA: the footer colour swatches are a labelled image, not a labelled plain element.
- Contrast: system-status pills use darker green and amber (≥ 4.5:1 for white text).
- Keyboard access: wide tables that scroll sideways are focusable, named regions.

## [0.8.0] — 2026-11-26 — Handover readiness: Help centre, UAT pack, decisions pack
### Added
- **Role-aware Help centre** (`/app/help`): explains the signed-in officer's own workspace — its pages with a plain-language purpose, the approval authority actually recorded for them, the role's limits, and who gives account support — derived from the enforced configuration.
- **UAT pack** (`docs/uat/`): test plan, one generated script per role (27) and a sign-off register; `npm run docs:uat` regenerates the scripts from the configuration and synthetic accounts.
- **Institutional decisions pack** (`docs/governance/INSTITUTIONAL_DECISIONS_PACK.md`): every open decision with owner, provisional setting and recommendation, in three priority bands.
- `KPI_LABELS` (tile labels), kept equal to the dashboards by a test.
### Changed
- README, traceability matrix, testing strategy and RBAC documentation brought up to date (27 roles, v0.7 operations); the Phase 2 roles document marked superseded.

## [0.7.0] — 2026-11-26 — Operations: restore drills, health, CI, strict SQL
### Added
- Backup restore drills (migration 010): manual *Run restore drill* on System health and an automated drill every `backup.restore_drill_days` (default 7); restores into a scratch database, checks core tables, schema version and the audit hash chain, then drops it; failures notify technical operators.
- `GET /api/health` (readiness, 503 when degraded) and `?probe=live` (liveness) for uptime monitoring; no sensitive data.
- GitHub Actions CI (`.github/workflows/ci.yml`): type check, tests on MariaDB 10.4, production-dependency audit, build.
### Fixed
- **Audit chain forks under concurrency**: appends are now serialised through `audit_chain_head` (migration 011) inside the caller's transaction, so concurrent requests can no longer chain onto the same predecessor.
- **Audit records truncated after hashing**: values are fitted to their columns before hashing (full action kept in details). Found because strict SQL mode turned the silent truncation into an error.
- `scripts/verify-audit-chain.mjs` (`npm run verify:audit`): independent read-only verifier reporting content and link breaks separately.
### Changed
- Every database connection runs in strict SQL mode (XAMPP's default is non-strict), so over-long or invalid values are rejected instead of truncated.
- Production build is warning-free: dynamic file access for migrations, backups and tools is excluded from build-time tracing.

## [0.6.0] — 2026-11-26 — Stores reporting, scheduled delivery, decision chains, Excel
### Added
- Stores reports: stock position, movements (90 days), requisitions by store / requesting unit / status.
- Automation job `stores.reorder-and-requisitions`: reorder tasks for store keepers, overdue-decision tasks for delegated approvers (never the requester) and overdue-issue tasks for store keepers; tasks close automatically once resolved.
- Scheduled report delivery (`reports.scheduled-delivery` job; migration 008): daily / weekly / monthly, in-application only, owner-only audited downloads, automatic suspension when the role context or permission is gone.
- Configurable, versioned approval chains for assignment approval and transfer release (migration 009), published on the Workflow definitions page; level shown on the decision cards; inboxes and notifications follow the current level.
- Native Excel (.xlsx) export for management reports and rosters (dependency-free writer).
- Tests: `report-schedules`, `decision-chains`, `xlsx`, stores reports / job / HQ technical operations (121 tests).
### Fixed
- `platform.operate` was defined but not enforced: HQ Tech could not run jobs or backups. Job runs and backups now require `platform.operate`; settings and maintenance mode remain `platform.configure`.

## [0.5.2] — 2026-11-26 — Context switcher browser test
### Added
- Playwright journey for context switching (menu state, scope shown, records of the other context not disclosed, no switcher for single-assignment users).
### Fixed
- After switching context the account menu and notice could show the previous context until the next full load (client router cache); the layout is now revalidated on switch. Server-side checks were already correct.

## [0.5.1] — 2026-11-26 — Phone-width review of the 27 role dashboards
### Added
- `scripts/mobile-review.mjs` (`npm run review:mobile`): opens every role's dashboard at 375 × 812, records horizontal overflow and saves screenshots (`docs/evidence/mobile/`).
- Scoped "Key activity" figures for stores, transport, armourer and local technical roles.
### Changed
- Phones: short prototype notice; quick actions and tasks before the charts; only the modules the role can open; tables of up to three columns wrap instead of scrolling.
- Working panels use their own heading instead of repeating the back-office name.

## [0.5.0] — 2026-11-26 — Three-tier 27-role institutional back offices
### Added
- **27-role catalogue** in three tiers (HQ 6, Division/Formation 11, District/Station 10) with tier, number, back-office name, organisational context, assignable unit types and scoped permissions; the only active configuration (DEC-049).
- **Role-specific back offices** from one central configuration (`workspace-config.ts`): back-office name, purpose line, navigation sections, headline figures and quick actions per role; dedicated working panels for stores roles and local technical administrators (DEC-050).
- **Context switching** for users with several assignments: account-menu switcher, `sessions.active_assignment_id`, re-validated on every request, refused and audited for foreign or invalid assignments (DEC-051).
- **Scoped technical administration** for Division/Unit, District and Station system administrators: scoped user list and account support (temporary password, unlock, end sessions); `user.support`, `health.view`, `platform.operate` (DEC-052).
- **General stores**: store items, append-only stock ledger (receipt, issue, return, adjustment), requisitions to own or higher store with STORES-delegated approval and issue by the store keeper; pages under `/app/stores` (DEC-053).
- Migration 007; seed step 003 (re-map, new synthetic accounts for roles 07, 18, 23, 24, 27, synthetic stores delegations and stock); role documentation set under `docs/role-architecture/` (partly generated by `npm run docs:permissions`); `docs/development/ROLE_BACKOFFICE_DEVELOPMENT_STATUS.md`.
- `tests/three-tier-roles.test.ts` (13 tests); route audit covers the stores routes (81 routes).
### Changed
- The 41 earlier roles are RETIRED (history kept; no permissions); synthetic accounts re-mapped with revocation reasons.
- Inspector General sees national summary figures without access to individual records.
- HQ Tech supports accounts nationally; only Superadmin configures the platform and tenants.
### Security
- Retired role assignments are ignored by `loadActor` (deny by default).
- Local technical administrators cannot act on accounts outside their unit or on other technical administrators (escalated to HQ Tech).

## [0.4.0] — 2026-11-26 — Master Execution Prompt: audit, architecture, automation and administration (Phases 0–1, 9–15)
### Added
- Phase 0 audit (`docs/development/CODEBASE_AUDIT.md`), Phase 1 architecture set (`docs/architecture/*`), development status, roadmap, generated 41-role catalogue, module catalogue, testing strategy, migration history, known issues.
- **Automation engine**: ten scheduled jobs (organisation effective dates, assignment commencement and review flags, contribution reminders and overdue tracking, tenure-review reminders, overdue-approval escalation, temporary-access expiry, fleet service and document reminders, asset inspection and custody reminders, backup monitoring, housekeeping) with retries, run log, named lock and manual runs.
- **Platform administration**: verified `mysqldump` backups with SHA-256 re-verification, migration history, automation runs, error log, maintenance mode, editable non-policy settings, version information.
- **Tasks and notifications**: notification categories and preferences, de-duplicated reminders, My tasks (open / overdue / completed) closed automatically when the matter is resolved.
- **Configurable manpower approval chains**: versioned, 1–3 levels, pinned per request, published by the HQ Operations Coordinator (`workflow.configure`).
- **Tenant management** page and formation-tenant provisioning (`tenant.view`, `tenant.manage`).
- Contribution deadlines; user (`USR-`) and roster (`RST-`) references.
- Seven reports: personnel by unit, disposition summary, manpower contributions, assignments by area, tenure bands, transfers, approval activity.
- Record history for auditors (workflow, disposition, personnel changes, exports); authentication history, lockouts and session ending for security administrators.
- Operational-area profile, editing and province / status filters; duplicate and incomplete-record review.
- Least-privilege database account script `db/admin/create_app_user.sql`.
- Finer action permissions `assignment.transfer` and `assignment.renew` (separate from `assignment.propose`); `tenant.view`, `tenant.manage`, `workflow.configure`.
- Server-generated A4 roster PDF (pdfkit, MIT) with crest, grouping, page numbers and audit; print view keeps browser printing.
- Unusual-access flags job (repeated denials or failed sign-ins notify security administrators once per day, audited).
- Asset reconciliation (stock-take) with found / damaged / missing findings recorded against each asset.
- Saved custom reports: choose approved columns and sort order, preview, save, export; never wider than the user's report access.
- Migration 006 (asset reconciliation, saved reports).
- Migrations 004 and 005; tests for Test H (reassignment revokes access), Test J (reports equal database counts), the automation engine, platform and backups, workflow chains, tenants, areas, reports and history. **91 unit/integration tests, 7 end-to-end journeys, route audit 74 routes × 48 users with 0 server errors.**
### Changed
- Migration checksums tolerate line-ending conversion; `.gitattributes` keeps migration bytes unchanged.
- Route audit retries transient resets, records persistent failures as ERR, and runs against a production build (configurable concurrency).
### Security
- Client forms declare `method="post"`, so a submission before hydration can never place field values (including passwords) in the URL.

## [0.3.0] — 2026-11-26 — Personnel, manpower, rosters, assignments and password sign-in (Phase 3, stages 4–8)
### Added
- Official **System Login** page to the owner's design; username + password sign-in (scrypt), 5-failure lockout for 15 minutes, per-device throttling, Remember me, temporary passwords issued by the Platform Super Administrator with forced change, change-password on the profile.
- **41-role catalogue** (Directive §11) with UNIT / SUBTREE / NATIONAL coverage via the closure table; hierarchical delegation-based approval (DEC-038).
- **Personnel registry**: canonical records with unique service numbers, similar-name confirmation, effective-dated home-unit membership, verification by a second officer, modification history, scoped searchable/filterable/sortable/paginated register and audited CSV export.
- **Manpower requests**: create, submit, review, recommend, return/resubmit, approve/reject (delegation), contribution requirements routed to units, unit contributions selected from eligible registry personnel, recall/revise, accept/return, reuse of earlier lists with revalidation.
- **Roster builder**: consolidation from accepted contributions, grouping by unit/rank/contributor, duplicate / conflict / eligibility / outdated-record detection, manual authorised adjustments, review → approval → finalisation, immutable versions with amendments, print view (browser PDF) and audited CSV export; finalising creates the duty-area assignments.
- **Operational areas, assignments, transfers, tenure and renewals**: one current assignment per officer, 365-day minimum tenure calculation, early release only with an approved exception (Misconduct always available), two-stage transfers (releasing approval, receiving acceptance) that close the old and open a new assignment atomically, renewals that preserve the continuous start date, full disposition history.
- Role dashboards for district, station, unit (post to section), operations staff, personnel administration, assignment administration and management, plus personnel/manpower panels on the national, provincial and formation dashboards; manpower and assignment queues on Approvals.
- Migration 002; incremental synthetic seed step 002 (28 new role accounts, 260 synthetic officers, six duty areas, assignment, transfer, renewal, exception and manpower history) (DEC-040).
- 27 new Vitest tests (69 total) and Playwright end-to-end tests (`npm run test:e2e`, Microsoft Edge, dedicated `zps_oms_e2e` database).
- Modules restored to the public menu (DEC-035).
### Changed
- The synthetic role simulator is retired; the sign-in page lists synthetic accounts only in development.

## [0.2.0] — 2026-11-26 — MySQL data layer and organisational hierarchy (Phase 3, stages 3–4)
### Changed
- Data layer moved from SQLite (`node:sqlite`) to MySQL/MariaDB (XAMPP) via `mysql2` with raw parameterised SQL (DEC-030). Every domain function, page and server action is now async.
- Versioned SQL migrations (`db/migrations/001_core_schema.sql`) with checksum-verified `schema_migrations`; the server migrates on start and seeds the synthetic dataset only when the database has no users (guarded by a MySQL named lock).
- Nested transactions use savepoints, so a failed inner operation rolls back only its own writes.
- SQLite date arithmetic replaced by application helpers (`addDays`, `addMonths`); `julianday` ageing and approval-time figures computed in code; history ordering uses explicit `seq` columns.
- `npm run db:reset` now drops and recreates the local `zps_oms_*` database and requires `--confirm-synthetic`; it refuses any other database name.
- Route-audit script reads the MySQL database. Access matrix unchanged from the SQLite build (20 users × 40 routes, 0 server errors).
### Added
- Tenants (national, ten provincial, Mobile Unit formation); every organisation unit, vehicle, asset, administrative and maintenance request records its tenant.
- Organisation types District Command, Police Station, Police Post, Department, Company, Detachment, Platoon and Section, with configurable parent/child type rules and a synthetic sample hierarchy (Kitwe, Mufulira and Lusaka Central commands; Mobile Unit companies down to sections).
- `org_unit_closure` ancestry table, rebuilt after approved structural changes; re-parenting a unit under its own subordinate is refused.
- Tests run against `zps_oms_test` (recreated once per run, each test in a rolled-back transaction): 42 tests, including hierarchy/tenant consistency, migration idempotency, checksum drift and reset safeguards.
### Removed
- `src/server/db/schema.ts` (SQLite schema) and `scripts/reset-db.mjs`.

## [0.1.14] — 2026-11-26 — Kamfinsa technical structure
### Changed
- Technical Team page, Kamfinsa Mobile Unit structure: "Engineering & Mechanical Services (MTU)" and "Information Technology & Communications (Technical Services Section and Signals Sections)".
- IT & Communications card now states ICT is provided for the entire Kamfinsa Mobile Unit Division (previously "for the School").

## [0.1.13] — 2026-11-26 — Technical Team leadership
### Changed
- Technical Team page, Published Leadership Positions: "Deputy Officer-in-Charge – Tech" added at the top of the Kamfinsa Mobile Unit (Technical Services) list.

## [0.1.12] — 2026-11-26 — Armoured vehicle photo; menu always visible
### Changed
- Home page call-to-action photograph replaced with the owner-supplied armoured vehicle (`public/hero/cta-vehicle.webp`, 1200×800), shown in full on desktop and phone.
- Public main menu is now visible on every screen size: inline beside the brand from 1024 px (compact until 1280 px), and as an always-visible row of links beneath the brand on tablets and phones. The drop-down menu button was removed.

## [0.1.11] — 2026-11-26 — Contact details
### Changed
- Contact page details (owner instruction): phones +260 972 194 188 / +260 953 489 727; email zps-oms@zambiapolice.org.zm; technical support support@zambiapolice.org.zm; website https://zps-oms.zambiapolice.org.zm; office address Technical Services Section, Kamfinsa Mobile Unit Division Headquarters, Box 21691, Kamfinsa, Kitwe, 10101, ZAMBIA.

## [0.1.10] — 2026-11-26 — How It Works page
### Added
- How It Works page (`/how-it-works`) to the owner-approved design with the shared approved hero: five-step Operational Flow (Initiate, Review, Approve, Implement, Report & Monitor), Institutional Workflow Across Zambia (Service Headquarters, Provincial Police Divisions, Divisional Units & Formations), What ZPS-OMS Manages, and Key Benefits for Operations. Added to the public menu.

### Changed
- Public menu: Home · About · Features · Technical Team · How It Works · Contact. The full menu shows from 1280 px; narrower screens use the menu button so the header never wraps.
- Home page call-to-action image now centre-crops, ready for the armoured-vehicle photograph at `public/hero/cta-vehicle.webp`.

## [0.1.9] — 2026-11-25 — Official title
### Changed
- The national office is named "Deputy Inspector General of Police - Operations (DIG Operations)" everywhere: Service HQ record (shown on sign-in, breadcrumbs and dashboards), public pages and project documents (DEC-027).
- Migration 003 renames the Service HQ record in existing databases; migrations can now carry one-off data changes.

## [0.1.8] — 2026-11-25 — Contact page with working message form
### Added
- Contact page implemented to the owner-approved design: shared approved photo hero ("GET IN TOUCH / Contact ZPS-OMS"), Contact Information cards (phone, email, technical support, website — clickable tel/mailto/web links), Our Office, working "Send Us a Message" form, "For Faster Assistance" note and topic links (Enquiries, Support, Access, Feedback) that pre-select the form subject.
- Messages are validated on the server, stored with a reference (CON-YYYY-NNNNNN), audited, and protected by a honeypot and a per-email hourly limit (5).
- Back-office **Contact messages** inbox (`/app/messages`) for the HQ Operations Coordinator and Platform Administrator, with New/Handled filters and "Mark as handled". New permissions `contact.view`, `contact.manage`.
- Database migration 002 (`contact_messages`); existing databases upgrade automatically without re-seeding.
- 6 new tests (contact submission, validation, honeypot, rate limit, access control, v1→v2 upgrade).

### Changed
- One headquarters-photo slot (`public/brand/hq-building.webp`) now serves both the About and Contact pages.
- Our Office names the "Deputy Inspector General of Police - Operations (DIG Operations)", matching the owner's correction on the About page.

## [0.1.7] — 2026-11-25 — Technical Team page
### Added
- Technical Team page (`/technical-team`) implemented to the owner-approved design with the shared approved hero; replaces Modules in the public menu (the Modules page remains available at `/modules`).

## [0.1.6] — 2026-11-25 — Features page to the approved design
### Added
- Features page implemented to the owner-approved "ZPS-OMS Modules" design: shared approved photo hero ("SYSTEM MODULES / ZPS-OMS Modules"), nine Core System Module cards with coloured accents and icon tiles, and the "Module Access by Role" strip (Superadmin, CRM Administrator, Divisional Commander, Division Staff Ops, General User) exactly as designed.

## [0.1.5] — 2026-11-25 — About page to the approved design
### Added
- About page implemented to the owner-approved "About ZPS-OMS" design: approved photographic hero ("About the Platform"), Our Purpose with image, Our Mission and Our Vision cards, five Objectives, and five Core Values (Integrity, Service, Professionalism, Accountability, Security).
- Our Purpose names the "Deputy Inspector General of Police - Operations (DIG Operations)" (owner wording).
- Shared `PhotoHero` component (`src/components/photo-hero.tsx`) so the landing and About pages use the same approved hero.

### Notes
- The headquarters-building photograph in the design could not be extracted (the design file was not available on disk). `public/about/purpose.webp` currently holds a crop of the approved hero photography; replace it with the building photograph at the same path.

## [0.1.4] — 2026-11-25 — Footer copyright
### Added
- Footer copyright line on public pages and on every signed-in back-office page: "© <current year> Zambia Police Service. All rights reserved. Designed and developed by SPOM Technical Services Section Team." The year is rendered in the browser so pre-built pages always show the current year.

## [0.1.3] — 2026-11-25 — Landing page implemented to the approved design
### Changed
- Landing page now matches the owner-approved design in wording, figures, icon colours and composition (DEC-025): approved hero strapline and trust markers, capability card wording, "8 Integrated Operations" figure, CTA vehicle photograph and footer tagline.
- Hero photograph is a true background on screens 1024 px and wider, tuned per breakpoint so faces never sit behind text; "Illustrative imagery" label and the extra role-workspaces section removed.
- Footer rebuilt to the design (centred crest and service name); removed a sub-pixel line above the footer wave.

## [0.1.2] — 2026-11-25 — Photographic hero
### Changed
- Landing-page hero uses the owner-supplied images with a responsive layout (photo right on wide screens, stacked on tablets and phones), slow cross-fade that respects reduced motion, and an "Illustrative imagery" label (DEC-024).
- New role-based workspaces section showing the interface preview and the dashboards from the role catalogue.

## [0.1.1] — 2026-11-25 — Public site aligned to A4 reference design
### Changed
- Public header, navigation (active underline, mobile menu), landing page (hero, capabilities, figures band, call to action) and footer rebuilt after the supplied landing-page reference; secondary public pages share a navy hero with the green-white-blue wave.
- Departures from the reference (no fabricated photography/insignia, no real-time/readiness/tracking claims, labelled configured figures) recorded in `docs/UI_UX_DESIGN_SYSTEM.md`.

## [0.1.0] — 2026-11-25 — Local synthetic prototype
### Added
- Repository placed under git; Phase 1 documentation packages preserved unchanged.
- Domain core: schema v1 (22 tables), RBAC + organisational-scope policy engine, delegation-based approvals, hash-chained append-only audit, server-side sessions, synthetic seed driven through the real services.
- Modules: organisation registry with effective-dated change control; identity & access (provisioning, role + scope assignments, delegations, suspension/deactivation, access reviews); administrative request workflow (multi-level, return/resubmit, cancel, close, controlled reopen); fleet register & maintenance lifecycle with service history; general asset register with custody/transfer/inspection/disposal; reports with audited CSV export; audit explorer & evidence export; security events; platform health; in-app notifications.
- 13 role-specific dashboards including the dedicated **Division Staff Ops** workspace.
- Public pages: Landing, About, Features, Modules, Contact, Secure sign-in (synthetic role simulator).
- Tests: 34 Vitest tests incl. mandated scenarios TS-01…TS-15; route-audit script (all roles × all routes).
- Documentation set required by the master prompt (Part S) plus `PHASE2_ASSESSMENT.md` and generated permission matrix.

### Fixed during verification
- Form input no longer cleared when the server returns a validation/authorisation error.
- No page-level horizontal scrolling at 375 px width.
