# Known issues — ZPS-OMS v0.24.0

Reviewed 1 Dec 2026 during the final release audit. This document lists **issues that exist today**: what they affect,
the workaround, and who can close them. Design limits and decisions that are not defects are in
[KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md). Earlier development notes are in
[development/KNOWN_ISSUES.md](development/KNOWN_ISSUES.md).

**No open CRITICAL or HIGH application defect.** Every defect found by the v0.24 audit within engineering control is
fixed and has a regression test ([FINAL_DEFECT_REGISTER_v0.24.md](audit/FINAL_DEFECT_REGISTER_v0.24.md)).

## 1. Integrations

| # | Issue | Impact | Workaround | Owner | Tracking |
|---|---|---|---|---|---|
| KI-1 | The Smartfore account holds **0 credits** and **no approved sender ID** (live check, 1 Dec 2026). | No SMS or OTP can be sent. DIR SMS copies and SMS notices are retried, and technical administrators are alerted. Nothing is reported as sent. | The DIR inbox and in-application notices still deliver. | Platform owner, with Smartfore: buy credits and have the sender name approved | #20 |
| KI-2 | No SMTP account is configured. | No email is sent. | In-application notices. | Platform owner | #20 / DEC-107 |
| KI-3 | No malware scanner is configured. | In production, correspondence uploads are refused, as designed. | Development accepts PDFs after structural screening only. | Service ICT (approved scanner) | #12 |

## 2. Environment

| # | Issue | Impact | Workaround | Owner |
|---|---|---|---|---|
| KI-4 | `npm audit` cannot reach the npm registry from the development workstation (DNS). | The dependency audit cannot run locally. | CI runs `npm audit --omit=dev --audit-level=high` on every push. | Developer workstation |
| KI-5 | Local MariaDB uses the XAMPP `root` account without a password. | Acceptable only for local synthetic data. | `db/admin/create_app_user.sql` creates least-privilege accounts. | Platform owner |
| KI-6 | `next dev` grows in memory over many hours of hot reloads (development only). | Slow route audits on the 8 GB laptop. | Restart the dev server before long runs. The production build is not affected. | — |

## 3. Verification gaps (not defects)

| # | Gap | Status |
|---|---|---|
| KI-7 | Manual screen-reader and keyboard-only audit by an assistive-technology user. | Automated axe checks pass. A manual audit is outstanding (#15). |
| KI-8 | The `.xlsx` exports have not been opened in a licensed Excel installation. | Validated structurally (ZIP, CRC, XML) (#14). |
| KI-9 | No independent penetration test or DPIA. | Required before production (#13). |
| KI-10 | Live SMS and email delivery have not been observed. | KI-1 and KI-2. The adapters are verified with mocked providers and a live authentication test. |
| KI-11 | Load figures come from a 4-CPU laptop. | Production targets need the Service's load model on the target infrastructure (NFR-002). |

## 4. Synthetic configuration awaiting validation

Command offices and relationships, role-to-office mappings, the formation reporting lines, station lists, the Employee
Number format, the DIR classification labels and policy, and the bulk-SMS roles are **synthetic or proposed**. They
must be validated by the Service before real use: DEC-075, DEC-111, DEC-112 and DEC-113, and issues #3–#8, #10, #18
and #19.
