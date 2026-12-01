# Final release audit — baseline (v0.24)

This records the repository state **before** any v0.24 change. All findings are based on commands actually run on
1 Dec 2026 against synthetic databases only. Severity follows the release-hardening directive.

## 1. Repository

| Item | Value |
|---|---|
| Branch audited | `main` |
| Commit | `bf56f4b3909d0103d6b9a04538c497d3bec7ff80`, identical to `origin/main` (v0.23.0 merge of PR #25) |
| Working copy | Clean: no uncommitted or untracked files |
| Tags | None. Releases have not been tagged so far |
| Other branches | `dev/v0.19-audit-notifications-dir`, `dev/v0.21-dir-full-delivery`, `dev/v0.22-officer-registration` and `dev/v0.23-account-management`, all merged; a local `master` branch also exists |
| Hardening branch | `release/v0.24-production-hardening`, created from `bf56f4b` |
| Application version | 0.23.0 (`package.json`) |

## 2. Size and structure

| Measure | Value |
|---|---|
| Source files under `src/` | 309 (307 TypeScript) |
| Lines of source | 37,328 |
| Pages (`page.tsx`) | 132 |
| Domain modules | 61 |
| Server-action modules | 27 |
| Database migrations | 32 (001–032) |
| Tables | 131, all InnoDB, `utf8mb4_unicode_ci` |
| Roles | 31, in four levels (DEC-072) |
| Permissions | 106 |
| Unit and integration test files | 49 (390 tests at v0.23.0) |
| Browser specs | 14 |

## 3. Continuous integration and GitHub

- **CI.** Every recent CI and CodeQL run on `main` and on PRs #21, #22, #24 and #25 succeeded. CI covers the type
  check, lint, unit and integration tests on MariaDB 10.4, `npm audit --omit=dev` and the production build.
- **Not in CI.** Browser tests, the route audit and the security probes ran only on a workstation.
- **Issues.** 19 are open: #3–#20 and #23. Two are closed: #1 and #2.
- **Pull requests.** None open. #21, #22, #24 and #25 are merged.

## 4. Initial static audit

| Check | Result |
|---|---|
| Committed secrets, current files and full history (live/test API keys, private keys, cloud tokens) | None found |
| Tracked environment files | `.env.example` only; `.env.local` is ignored and was never committed |
| Import cycles (`scripts/code-audit.mjs`) | 0 |
| Domain functions taking an actor without a recognised authorisation helper | 0 |
| Exports imported nowhere | 10, triaged in the defect register (D-01, D-02 and D-06) |
| Lockfile consistency (`npm ls --all`, package.json vs lock) | Consistent |
| `npm audit` | **Not run locally**: `registry.npmjs.org` did not resolve from the workstation (`ENOTFOUND`). CI runs it on every push |

## 5. Documented state at baseline

- **Readiness stage.** `src/server/lib/release.ts` records the stage as PRODUCTION_CANDIDATE, set on 27 Nov 2026.
  Every institutional decision is NOT_RECORDED or NOT_AUTHORISED.
- **Stale documents.** Several current documents describe older releases:
  - README: v0.9.0;
  - KNOWN_LIMITATIONS: v0.19.0;
  - DEPLOYMENT_READINESS: v0.9.0;
  - SECURITY_AUDIT: v0.9.0;
  - PRODUCTION_READINESS_REPORT: v0.11.0;
  - INSTITUTIONAL_APPROVAL_STATUS: v0.10.0;
  - PILOT_READINESS: v0.14.0.
- **Missing document.** `docs/KNOWN_ISSUES.md` did not exist.

## 6. External dependencies at baseline

These are carried into the final readiness assessment:

- Production infrastructure (#11).
- Official identifier formats (#10).
- Independent penetration test and DPIA (#13).
- Approved malware scanning (#12).
- Single sign-on and MFA (#9).
- Official establishment and personnel data (#8).
- Manual assistive-technology audit (#15).
- Excel verification (#14).
- Institutional approval (#16).
- Service decisions: #3–#7, #18, #19.
- Smartfore account configuration (#20).

## 7. Initial findings

| ID | Severity | Finding |
|---|---|---|
| B-1 | MEDIUM | DIR exemptions cannot be revoked from the interface: `revokeExemption` exists but nothing calls it |
| B-2 | MEDIUM | Technical appointments (DEC-094) can be recorded only by seed data: `appointTechnical` and `endTechnical` have no interface |
| B-3 | MEDIUM | `check:config` does not warn about the Employee Number format (v0.22), the secrets key in production, or database TLS |
| B-4 | MEDIUM | Browser regression and security probes are not run by CI |
| B-5 | LOW | Several current documents describe old releases; `KNOWN_ISSUES.md` is missing |
| B-6 | INFORMATIONAL | `npm audit` could not reach the registry from the workstation |
| B-7 | EXTERNAL DEPENDENCY | Smartfore account state unknown at baseline; checked live in Phase 5 |

Every finding is carried into [FINAL_DEFECT_REGISTER_v0.24.md](FINAL_DEFECT_REGISTER_v0.24.md) with its evidence,
correction and acceptance test.
