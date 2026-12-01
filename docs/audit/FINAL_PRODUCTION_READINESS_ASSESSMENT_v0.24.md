# Final production readiness assessment (v0.24)

Assessed 1 Dec 2026. **Readiness is reported in five separate categories, deliberately not as one percentage**: software
quality, operational readiness, security approval, institutional approval and deployment are different things, and
one figure would hide which of them is missing.

**The platform is not "100% production ready".** It is a **production candidate**:

- engineering evidence supports that stage;
- institutional approval has **not** been recorded;
- production deployment is **not authorised**.

## Summary

| Category | Position |
|---|---|
| **A. Engineering readiness** | **Production candidate, evidenced.** Every in-scope defect found by the audit is fixed with a regression test. The full regression passes on a production build (see the regression report). No open critical or high application defect. |
| **B. Operational readiness** | **Not ready.** It depends on infrastructure, accounts and procedures the Service has not yet provided: hosting, TLS, monitoring, off-host backups, SMS credits and sender ID, SMTP, malware scanner. |
| **C. Security and privacy approval** | **Not approved.** The engineering self-review found no critical or high issue. An independent penetration test, a DPIA and privileged MFA are outstanding. |
| **D. Institutional approval** | **Not recorded.** Every institutional decision is NOT_RECORDED or awaiting approval. Command structure, roles and several configuration items are synthetic or proposed. |
| **E. Deployment status** | **Not authorised.** No deployment to a Police environment has taken place, and none may take place without formal written authorisation. |

## A. Engineering readiness

| Criterion | Evidence | Met |
|---|---|---|
| Type check, lint and production build | `tsc --noEmit` and `eslint --max-warnings=0` clean; production build succeeds | Yes |
| Unit and integration suite | `npm test` on MariaDB 10.4 ([regression report](FINAL_REGRESSION_TEST_REPORT_v0.24.md)) | Yes |
| Browser regression on a production build | Full Playwright suite, `E2E_PROD=1` (regression report) | Yes |
| Security probes | 53 / 53 on the production build | Yes |
| Route audit | Every static page and representative record page, for every account: 0 server errors | Yes |
| Load baseline | 1, 10 and 25 concurrent users: 0 server errors; p95 903 ms at 10 users (budget 1,500 ms) | Yes (laptop baseline) |
| Accessibility and reflow | axe WCAG 2.2 A/AA; reflow at 320 px and 200 % zoom (D-05 fixed) | Yes (automated); manual audit open |
| Migrations | Fresh install and idempotent re-run certified; upgraded schema identical to a fresh install | Yes |
| Backup and restore | Drill: checksum verified, schema and all row counts identical, audit chain intact | Yes |
| Audit chain | `verify:audit`: 0 mismatches on the development, release and restored databases | Yes |
| Configuration guard | `check:config` refuses invalid production configuration (D-03 extended it) | Yes |
| CI | Type check, lint, tests, migration certification, dependency audit and build on every push; production-build browser regression and probes on PRs into `main` | Yes |
| Defects | [Defect register](FINAL_DEFECT_REGISTER_v0.24.md): D-01 to D-11 fixed; no open critical or high defect | Yes |

**Engineering gaps that remain:**

- the manual assistive-technology audit (#15);
- opening the `.xlsx` exports in licensed Excel (#14);
- load testing on the target infrastructure (NFR-002).

## B. Operational readiness

| Requirement | Status | Owner |
|---|---|---|
| Production hosting: long-running Node 22 process, reverse proxy with TLS and HSTS | Not provided | Infrastructure / #11 |
| Production database: least-privilege accounts, TLS, encryption at rest | Not provided (scripts ready) | Infrastructure / #11 |
| Off-host encrypted backups and retention schedule | Not provided | Infrastructure / #11, NFR-013 |
| Monitoring, central logging and NTP | Not provided (`/api/health` ready) | Infrastructure / #11 |
| **Smartfore SMS**: credits and an approved sender ID | **Account authenticates; 0 credits, no sender ID** (live check, 1 Dec 2026) | Platform owner / #20 |
| SMTP account for email | Not configured | Platform owner |
| Malware scanner for uploads | Not configured (uploads refused in production) | Service ICT / #12 |
| Official identifier formats (service number, Employee Number and others) | Not supplied (production refuses those registrations) | Service / #10 |
| Official establishment and personnel data (validated import) | Not supplied; synthetic only | Service / #8 |
| Trained administrators and runbook rehearsal | Runbook in the deployment guide; no rehearsal on target | Service |

## C. Security and privacy approval

| Requirement | Status |
|---|---|
| Engineering security review | Done: [security review](FINAL_SECURITY_REVIEW_v0.24.md), no critical or high finding |
| Independent penetration test of a production-configured deployment | **Outstanding** (#13) |
| Data Protection Impact Assessment | **Outstanding** (#13) |
| Privileged MFA and single sign-on | **Outstanding**: identity provider not approved (#9) |
| Classification policy for full DIR text by email and SMS | Proposed; awaits confirmation (DEC-111) |
| Information-security review of the liaison metadata boundary | Awaits the Service (DEC-073) |

## D. Institutional approval

Recorded in `src/server/lib/release.ts` and [INSTITUTIONAL_APPROVAL_STATUS.md](../final-delivery/INSTITUTIONAL_APPROVAL_STATUS.md):

| Item | State |
|---|---|
| Project proposal | Prepared; formal submission not recorded |
| Institutional review | Not recorded |
| Institutional approval | **Awaiting formal institutional approval** |
| Technical approval (Service ICT) | Not recorded |
| Production deployment authorisation | **Not authorised** |

**Service decisions still open:**

- #3–#7, #16, #18, #19;
- validation of the synthetic command structure (DEC-075);
- the bulk-SMS roles (DEC-110);
- the DIR classification labels (DEC-111);
- the registration and structure items (DEC-112 and DEC-113).

## E. Deployment status

- **No production deployment has been made.** The application runs only on the developer workstation and in CI,
  with synthetic data.
- **Deployment to any Police environment requires formal written authorisation.** It must be recorded in
  `RELEASE.institutional.deploymentAuthorisation`; `validateRelease` refuses the deployment stage without it.
- **Pilot.** A controlled pilot (Kamfinsa Mobile Unit, [PILOT_READINESS.md](../final-delivery/PILOT_READINESS.md))
  would need categories B to D to be at least partly satisfied for the pilot scope.

## Path to production

1. Institutional review and approval, then technical approval (D).
2. Infrastructure provisioned to the deployment guide; `check:config` clean on the target (B).
3. Smartfore credits and sender ID; SMTP account; live tests to a consenting test recipient (B, #20).
4. Penetration test and DPIA on the production-configured deployment; findings fixed (C).
5. Official data import through the controlled import; identifier formats set (B).
6. Formal deployment authorisation recorded (E), then the runbook is executed.
