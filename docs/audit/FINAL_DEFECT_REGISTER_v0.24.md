# Final defect register (v0.24)

Every finding from the v0.24 audit is listed here with its evidence, correction, regression test and status, including
findings outside the developer's control. Synthetic data only.

**Severity.**

- **CRITICAL / HIGH:** a security, data-integrity or release-blocking fault.
- **MEDIUM:** a functional, accessibility or operational gap.
- **LOW:** housekeeping.
- **EXTERNAL DEPENDENCY:** needs the Service, the platform owner or a provider.

**Status.**

- **FIXED:** corrected and verified by a regression test.
- **ACCEPTED:** recorded and tracked; no code change is required for this release.
- **OPEN (external):** cannot be closed by engineering.

**No CRITICAL defect was found.**

## 1. Defects corrected in v0.24

| ID | Severity | Area | Finding | Correction | Regression evidence | Status |
|---|---|---|---|---|---|---|
| D-01 | MEDIUM | DIR coverage | A DIR exemption (leave, course, sick) could be recorded but never revoked from the interface. `revokeExemption` existed, but nothing called it, so a wrong exemption stayed until it expired (baseline B-1). | `exemptionsRecordedBy` (domain; requires `REVIEW_REPORT` authority over the recording office). New card "Explanations recorded by this office" on `/app/dir/coverage`, with a Revoke button that asks for confirmation. | `tests/release-hardening.test.ts` D-01:<br>• only the recording office lists and revokes;<br>• another office is refused;<br>• the officer returns to OUTSTANDING;<br>• the revocation is audited. | FIXED |
| D-02 | MEDIUM | Technical posts (DEC-094) | Technical appointments could only be created by seed data. `appointTechnical` and `endTechnical` had no interface, so a real System Administrator appointment could not be recorded or ended (baseline B-2). | `technicalAppointments` (domain; `grant.assign` at national scope). New page `/app/admin/technical`: posts, current holders, appoint with an authorising reference, end with a reason (history kept). Added to the navigation, workspace, breadcrumbs and Help. Candidates are only accounts that hold technical roles alone (separation of duties). | D-02 test:<br>• a district technical administrator and an operational commander are refused;<br>• candidates are technical only;<br>• appoint and end work;<br>• the ended row is kept. | FIXED |
| D-03 | MEDIUM | Configuration | `npm run check:config` did not warn about three settings in production: the Employee Number format (v0.22), a missing `ZPS_SECRETS_KEY`, and a remote database without TLS (baseline B-3). | `config-check.ts`: `employeeNumber` added to the identifier formats; WARN `SECRETS_KEY` and WARN `DATABASE_TLS` in production. A local database host is exempt from the TLS warning. | D-03 tests:<br>• all three warnings are raised;<br>• each clears once configured. | FIXED |
| D-04 | **HIGH** | Navigation / production build | Breadcrumbs linked to route folders that have no page (`/app/admin`, `/app/training/sessions` and six others). In a production build the browser's background prefetch of those links stayed open and the page never became network-idle, and a click led to a 404. Found by the full production-build browser run: `portfolios` Journey 5a and `reflow` Tier 1 failed identically on two runs. | `src/lib/routes.ts` lists the eight page-less folders. The breadcrumb shows them as plain text, not links. | D-04 test walks `src/app` and fails if the list and the real folders ever disagree. Both specs pass on the production build (see the regression report). | FIXED |
| D-05 | MEDIUM | Accessibility (WCAG 1.4.10 Reflow) | `/app/admin/registrations` overflowed by 25 px at 320 px wide: the status filter select did not shrink. | The filter labels and controls may shrink and truncate (`min-w-0`, `max-w-full`, `w-full`). | `e2e/reflow.spec.ts` "Reflow evidence" (production build, 320 px) and `docs/evidence/reflow.md`. | FIXED |
| D-06 | LOW | Code hygiene | Leftover unused exports: `canManageRegistrations` (removed), `PublicHero`, `SectionTitle`, `btnDanger`, `canRegister`, `TemplateCode`, `trainingHistory`, `smartforeOtpStatus`. | `canManageRegistrations` removed. The others are design-system components, a documented type, or adapter functions kept for the provider API surface. They are harmless and listed in `docs/audit/static-code-audit.md`. | Code audit: 0 cycles, 0 unguarded domain functions. | FIXED (one) / ACCEPTED (rest) |
| D-07 | MEDIUM | CI | Browser regression and security probes ran only on a workstation (baseline B-4). Migration fresh-install certification was not automated. | `.github/workflows/e2e.yml`: full Playwright run on a **production build** plus the security probes, on PRs into `main`, weekly and on demand. `ci.yml`: new "Migration certification" step running `scripts/verify-migrations.mts` (fresh install, idempotent re-run, organisational integrity). | The workflows run on the release PR (see the regression report for the observed result). | FIXED |
| D-08 | LOW | Documentation | Current documents described old releases (README v0.9, KNOWN_LIMITATIONS v0.19, DEPLOYMENT_READINESS v0.9, SECURITY_AUDIT v0.9, PRODUCTION_READINESS_REPORT v0.11, INSTITUTIONAL_APPROVAL_STATUS v0.10, PILOT_READINESS v0.14). `docs/KNOWN_ISSUES.md` was missing (baseline B-5). | README, KNOWN_LIMITATIONS, the deployment guide and the readiness documents updated or given a v0.24 status header pointing to the final assessment. New `docs/KNOWN_ISSUES.md`. | Document review. | FIXED |
| D-09 | MEDIUM | Route audit | The route audit uses a fixed list of routes, and four pages added since v0.19 were missing: `/app/admin/registrations`, `/app/admin/registrations/new`, `/app/admin/technical` and `/app/personnel/corrections`. Their access decisions were not audited for every account. | Pages added to the list, plus a registration detail page when one exists. The script now walks `src/app/app` and refuses to run if any static page is missing from its list. | Route audit on the production build: 140 routes for each of 74 accounts, 0 server errors; `/app/admin/technical` is open only to the two Superadmin accounts. | FIXED |
| D-10 | MEDIUM | CI | The first run of the new browser regression workflow on PR #26 failed at "Install the Playwright Chromium browser": `ubuntu-latest` now resolves to Ubuntu 26.04, and Playwright 1.56.1 has no Chromium build for it. | The job is pinned to `ubuntu-24.04`, with a comment to move forward once Playwright supports 26.04. `ci.yml` needs no browser and stays on `ubuntu-latest`. | The workflow re-runs on PR #26 (result recorded in the regression report). | FIXED |
| D-11 | MEDIUM | Accessibility (WCAG 1.4.10 Reflow) | Found by the browser regression in CI (Linux Chromium, run #2 on PR #26), not by the Windows/Edge run: `/app/platform` (29 px), `/app/transfers` (26 px) and `/app/stores/requisitions/new` (7 px) overflowed at 320 px. Two causes: (1) the transfer, task and contribution filter tabs could not wrap; (2) scroll containers were not positioned, so absolutely positioned screen-reader content inside them (table captions, per-row labels) escaped the container and widened the page. | Filter tab rows wrap (`flex-wrap`). All seven scroll containers, including the shared `Table`, are `relative`. (3) `/app/platform` still overflowed in CI (run #3) with no element box responsible, meaning text spilled out of its box. Card titles and subtitles may break long words, and the main content area uses `overflow-wrap: break-word`. The exact text did not reproduce on Windows. The reflow spec now names overflowing text in future failures. | New unit guard (release-hardening D-11): it fails if any scroll container is not a positioning context, and was shown to fail without the fix. Measured 0 overflow at 320, 300, 290 and 280 px on the three pages; full reflow spec 440 checks, 0 overflow; CI browser regression #4 on Linux: **48 / 48**. | FIXED |

## 2. Findings that are not application defects

| ID | Classification | Finding | Evidence | Status |
|---|---|---|---|---|
| E-01 | EXTERNAL DEPENDENCY | **Smartfore account.** The account authenticates, but holds **0 credits** and **no approved sender ID**, so live SMS and OTP cannot be sent. | Live `GET /balance` on 1 Dec 2026 01:57 UTC: HTTP 200, `ok: true`, balance 0, sender IDs empty ([integration verification](FINAL_INTEGRATION_VERIFICATION_v0.24.md)). | OPEN (provider account, #20) |
| E-02 | EXTERNAL DEPENDENCY | **SMTP.** No SMTP account is configured, so no live email test was possible. | `smtp.host` empty. | OPEN (platform owner) |
| E-03 | INFORMATIONAL | `npm audit` cannot reach `registry.npmjs.org` from the workstation (DNS `ENOTFOUND`). | CI runs `npm audit --omit=dev --audit-level=high` on every push; result recorded in the regression report. | ACCEPTED |
| E-04 | EXTERNAL DEPENDENCY | Institutional decisions and infrastructure: #3–#11, #13–#16, #18, #19. | [Production readiness assessment](FINAL_PRODUCTION_READINESS_ASSESSMENT_v0.24.md), categories B–E. | OPEN (external) |
| E-05 | DECISION | **Registration form fields.** The v0.24 directive's field list (F1) conflicted with the 12 fields of DEC-113. The owner chose on 1 Dec 2026 to **keep the v0.23 12-field form**. | DEC-114. | RESOLVED by owner decision |

## 3. Verification of fixes

| Fix | Unit test | Production-build browser test |
|---|---|---|
| D-01 | `release-hardening` D-01 | — |
| D-02 | `release-hardening` D-02 | Covered by the route audit (page renders for `grant.assign` holders and is refused to others) |
| D-03 | `release-hardening` D-03 (×2) | — |
| D-04 | `release-hardening` D-04 | `portfolios.spec.ts`, `reflow.spec.ts` |
| D-05 | — | `reflow.spec.ts` "Reflow evidence" |
| D-11 | `release-hardening` D-11 | `reflow.spec.ts` in CI (Linux Chromium) |

The test counts and run results are in [FINAL_REGRESSION_TEST_REPORT_v0.24.md](FINAL_REGRESSION_TEST_REPORT_v0.24.md).
