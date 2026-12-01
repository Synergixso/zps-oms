# Superadmin Command Centre — implementation and verification report (v0.25.0)

Run on 1 Dec 2026 on branch `feature/v0.25-superadmin-command-centre`, with synthetic databases only. Every result
below comes from a command that was actually run.

## 1. Test results

| Check | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit` | Pass |
| Lint | `npm run lint` (0 warnings allowed) | Pass |
| Unit and integration | `npm test` | **406 / 406** in 51 files (10 new in `tests/command-centre.test.ts`) |
| Production build | `NEXT_DIST_DIR=.next-prod npm run build` | Pass |
| Browser suite, production build | `E2E_PROD=1 npx playwright test` | **52 / 52** in 28.3 min (4 new in `e2e/command-centre.spec.ts`, including axe and a 390 px overflow check; reflow, accessibility and print specs reach the new pages) |
| Security probes, production server | `node scripts/security-probe.mjs` | **53 / 53** |
| Route audit, production server | `node scripts/route-audit.mjs` | **144 routes** for every account, **0 server errors**; `/app/platform/alerts` and `/app/platform/studio` open only to the 2 Superadmin accounts and HQ Technical Administration |
| Migration certification | `scripts/verify-migrations.mts` | 33 migrations and 14 seed steps; re-run 0 / 0; 0 unrooted units; 74 accounts rooted |
| Audit chain (development) | `npm run verify:audit` | 50,589 events, 0 mismatches |
| Production configuration guard | `ZPS_ENVIRONMENT=production npm run check:config` | Refuses the workstation configuration (exit 1), as designed |
| Phone review | `npm run review:mobile` | **Not run** in this cycle. Phone width is covered by the 390 px check in the new spec and the 320 px reflow spec |

**Fixed during verification:**

- **Sidebar highlighting.** "System health" was highlighted on nested platform pages, including the existing Email and
  SMS page.
- **Studio links.** Two links failed axe `link-in-text-block`; they are now underlined.
- **Sign-in chart.** It drew nothing for a single day; points are now marked.

## 2. Status by item

| Item | Status |
|---|---|
| Command Centre layout, KPIs, quick actions, 12 panels, separation notice | **Implemented and tested** |
| Chief Platform Custodian designation, descriptive only | **Implemented and tested** |
| Alerts: detection job, deduplication, audited lifecycle, incident log | **Implemented and tested** |
| System health with honest statuses | **Implemented and tested** |
| Security operations and account provisioning overviews | **Implemented and tested** |
| Email, SMS and OTP monitoring (metadata only, secrets masked) | **Implemented and tested**. Live provider state is **not configured**: no SMTP account; Smartfore has 0 credits and no sender ID (#20) |
| Automation monitoring on the existing engine | **Implemented and tested** |
| Audit and compliance counts; recorded **Verify audit chain** | **Implemented and tested** |
| Infrastructure, measured now | **Implemented and tested** |
| Availability % and metric history | **Awaiting external infrastructure** (monitoring service, #11) |
| Activity trends (24 h, 7, 30, 90 days); module inventory from the catalogue | **Implemented and tested**. Custom date range **not implemented** |
| Per-account dashboard layout (order, visibility, quick actions, density) | **Implemented and tested** |
| Developer & Design Studio (version, commit, quality evidence, release, tokens, documentation) | **Implemented and tested** |
| GitHub build, pull-request and issue feed | **Not configured** (no read-only token) |
| Per-job pause and resume | **Not implemented**: the engine has no per-job pause |
| Shared, application-wide design configurations with preview | **Not implemented**: design changes go through the repository by design (directive §3.3) |
| Production use | **Awaiting institutional approval**. Deployment is not authorised |

## 3. Security notes

- **No new or widened permission.** The catalogue is unchanged: 31 roles, 106 permissions.
- **Authorisation.** Every domain function checks `platform.view` or `platform.operate` on the server. The probes and
  the route audit confirm refusals for every other account.
- **No content leaves the module.** No audit details, DIR text, message bodies, personnel data or secrets are read
  for display. A test asserts that no API-key pattern appears in the integration output.
- **Layout preferences** are schema-validated JSON, keyed by the session's account, with no markup.
- **Audit trail.** Alert actions, audit verifications and layout changes are all audited.
