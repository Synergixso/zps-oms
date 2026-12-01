# Final regression test report (v0.24)

**Environment.** Run on 1 Dec 2026:

- a 4-CPU, 8 GiB Windows 11 workstation;
- Node 22;
- XAMPP MariaDB 10.4.32;
- synthetic databases only.

**Build tested.** The browser, probe, route and load layers ran against a **production build**: `NEXT_DIST_DIR=.next-prod npm run build`, then `next start`. No test was skipped to make the run pass. Every failure found is recorded below with its fix.

## 1. Summary

| Layer | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit` | **Pass** (0 errors) |
| Lint | `npm run lint` (`--max-warnings=0`) | **Pass** |
| Production build | `NEXT_DIST_DIR=.next-prod npm run build` | **Pass** |
| Unit and integration | `npm test` (Vitest, MariaDB 10.4) | **Pass**: 395 / 395 tests in 50 files (390 at v0.23 + 5 release-hardening) locally; with the D-11 guard, 396 tests in CI (section 2a) |
| Browser suite (production build) | `E2E_PROD=1 npx playwright test` | **Pass**: 48 / 48 locally (Windows, Edge), first attempt (no retries configured, none flaky, none skipped); axe: no WCAG A/AA violations. **48 / 48 in CI (Linux Chromium) on the final commit**, after D-11. Reflow re-run locally after D-11: 440 checks, 0 overflow |
| Security probes | `scripts/security-probe.mjs` on `next start` | **53 / 53 passed** |
| Route audit | `npm run audit:routes` on `next start`, every active account | **Pass**: 140 routes for each of 74 active accounts, **0 server errors**; `/app/admin/technical` is open only to the two Superadmin accounts and refused to the other 72 |
| Load and page weight | `npm run test:load`, 1 / 10 / 25 concurrent users | **Pass**, 0 server errors |
| Migration certification | `scripts/verify-migrations.mts` | **Pass**: 32 / 14 applied; re-run 0 / 0; 0 unrooted |
| Backup and restore drill | mysqldump, SHA-256, restore, compare | **Pass**: schema and 131 table row counts identical |
| Audit chain | `npm run verify:audit` | **Pass**: 0 mismatches (development 50,582 events; release 5,941; restored copy 319) |
| Configuration guard | `ZPS_ENVIRONMENT=production npm run check:config` | **Refuses** the workstation configuration as production, exit 1: ERROR `DATABASE_NAME`, `DATABASE_USER`, `DATABASE_PASSWORD`; WARN on the identifier formats (including `employeeNumber`), `SECRETS_KEY`, `MALWARE_SCANNER`, `BACKUP_DIR`, `MYSQLDUMP`. The D-03 tests pass |
| Dependency audit | `npm audit --omit=dev --audit-level=high` | Not runnable locally (`ENOTFOUND`); **passed in CI run #26** on the release PR |

## 2. Failures found during the regression, and their fixes

| Run | Failure | Cause | Fix | Re-run |
|---|---|---|---|---|
| Full browser suite, production build, run 1 | 38 passed, **2 failed**, 8 did not run: `portfolios` Journey 5a and `reflow` Tier 1 ("network did not become idle") | Breadcrumb links to folders without a page left a production prefetch open (D-04) | `src/lib/routes.ts`; breadcrumbs show those folders as text | Same 2 failures on a controlled re-run (deterministic, not flaky) before the fix; both pass after it |
| Two specs after D-04 | 14 passed, **1 failed**: "Reflow evidence" | `/app/admin/registrations` 25 px overflow at 320 px (D-05) | Filters may shrink and truncate | Passes in the final full run |
| CI browser regression #2 and #3 (Linux) | "Reflow evidence" failed: three pages overflowed at 320 px with Linux fonts, which the local Windows run did not show | D-11: wrapping filter tabs; positioned scroll containers; word breaking in card headers and main content | **48 / 48 in run #4** |
| Backup drill, run 1 | `audit_events` count differed | The dump was taken from a database the running server was still writing to (a point-in-time snapshot), not a restore fault | Drill repeated on an idle database | Identical |

## 2a. Continuous integration on the release PR (#26)

| Workflow | Run | Result |
|---|---|---|
| CI (`ci.yml`): type check, lint, tests on MariaDB 10.4, migration certification, `npm audit --omit=dev`, build | #26, #27 | **Passed** |
| CI on the final commit `f3f51ec` | #28 | **Passed**: tests 396 / 396 (50 files); migration certification 32 applied, re-run 0, 0 unrooted units, 74 accounts rooted; `npm audit`: 0 vulnerabilities; build passed |
| Browser regression (`e2e.yml`) | #1 | Failed at browser installation: `ubuntu-latest` is Ubuntu 26.04, which Playwright 1.56.1 does not support (D-10) |
| Browser regression (`e2e.yml`), pinned to `ubuntu-24.04` | #2 | 47 passed, **1 failed**: "Reflow evidence". Three pages overflowed at 320 px under Linux Chromium fonts (D-11), which the Windows/Edge run did not show |
| Browser regression (`e2e.yml`), after the first D-11 fix | #3 | 47 passed, 1 failed: `/app/transfers` and `/app/stores/requisitions/new` fixed; `/app/platform` still overflowed by 29 px with no element box responsible |
| Browser regression (`e2e.yml`) on the final commit `f3f51ec` | #4 | **Passed**: Playwright **48 / 48** on a production build (Linux Chromium), security probes **53 / 53** |

## 3. Load baseline (production build, 300 requests per level)

| Users | Group | p50 ms | p95 ms | p99 ms | Errors |
|--:|---|--:|--:|--:|--:|
| 1 | app | 44 | 121 | 163 | 0 |
| 10 | app | 417 | 903 | 1,122 | 0 |
| 25 | app | 950 | 2,513 | 2,743 | 0 |
| 10 | health | 57 | 118 | 213 | 0 |

**Budget.** The development budget passes: p95 ≤ 1,500 ms for back-office pages and ≤ 500 ms for health checks at 10 users. These are laptop figures, not production capacity (NFR-002). Full table: `docs/evidence/load-test.md`.

## 4. Coverage of the v0.24 fixes

| Fix | Test |
|---|---|
| D-01 to D-04 | `tests/release-hardening.test.ts` (5 tests) |
| D-04, D-05 | `e2e/portfolios.spec.ts`, `e2e/reflow.spec.ts` on the production build |
| D-07, D-10 | `.github/workflows/e2e.yml` and the CI migration step, observed on the release PR (section 2a) |
| D-09 | `scripts/route-audit.mjs` refuses to run when a page is not in its list |

## 5. Limits of this regression

- **Smartfore and SMTP.** Only the live Smartfore authentication was exercised; sending was verified with mocked providers.
- **Accessibility.** Covered by automated axe checks only; no manual screen-reader audit.
- **Excel.** The `.xlsx` exports have not been opened in licensed Excel.
- **Scale.** The load figures come from a single laptop.
