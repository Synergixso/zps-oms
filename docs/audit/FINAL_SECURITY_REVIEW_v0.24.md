# Final security review (v0.24)

**What this is.** An engineering self-review, run on 1 Dec 2026 against a **production build** (`next start`,
`ZPS_ENVIRONMENT` production rules for headers and CSP) with synthetic databases only.

**What it is not.** It is **not** an independent penetration test and **not** a DPIA. Both remain required before
production (#13). No secret, password or service number appears in this report.

## 1. Summary

| Area | Result |
|---|---|
| Critical or high security defects found | **None** |
| HTTP security probes (`scripts/security-probe.mjs`, production build) | **53 / 53 passed** |
| Authorisation and scope unit tests | Pass (see the regression report) |
| Committed secrets (current tree and full history) | None found |
| Production configuration refusal (`check:config`) | Refuses insecure production settings; three missing warnings added (D-03) |
| Dependency audit | Runs in CI on every push (`npm audit --omit=dev --audit-level=high`); it cannot run locally (registry unreachable, KI-4) |

## 2. Authentication and sessions

- **Passwords.** scrypt hashes. Per-account lockout and per-device throttling. Forced change after a temporary
  password. No self-service reset, by design.
- **Session cookie.** `httpOnly`, `SameSite=Strict`, and `Secure` in production. The production configuration
  refuses `ZPS_INSECURE_COOKIE=1`. The token is stored only as its SHA-256. Sessions can be revoked one by one.
- **Registration status cookie.** `httpOnly`, `SameSite=Strict`, path `/register`; only its hash is stored.
  Registration is throttled per device, and throttled attempts are audited as SECURITY events.
- **OTP.** The provider holds the code (ZPS-OMS never stores it). Throttled. Five wrong attempts lock the code. SMS is
  not accepted as a sole factor for privileged roles.
- **Gap (institutional).** No single sign-on or MFA for privileged accounts: it awaits an approved identity provider
  (#9, DEC-039).

## 3. Authorisation (RBAC and scope)

- **Where checks happen.** Every domain function takes the actor and checks permission, scope (UNIT, SUBTREE through
  the closure table, NATIONAL) and delegation itself. Pages and actions never authorise alone. The code audit found
  **0 domain functions that take an actor without a recognised authorisation helper**.
- **Out-of-scope reads.** They return 404, so the existence of a record is not disclosed. The probes cover:
  - correspondence, calendar, liaison, directives, reports, company offices and operations records across divisions;
  - id-injection strings (`../`, `' OR 1=1--`).
- **Liaison boundary (DEC-073).** Liaison roles are refused personnel, manpower, assignments, audit and
  correspondence. Non-liaison roles are refused liaison. Probes pass.
- **Executive portfolio boundaries (DEC-086–088).** DIG Administration is refused the operations register and
  Operations↔Special Duties requests. DIG Special Duties is refused training. Probes pass.
- **v0.24 additions keep the model.**
  - `/app/admin/technical` requires `grant.assign` at national scope (D-02 test: refused to a district technical
    administrator and to an operational commander).
  - Exemption listing and revocation require the recording office's `REVIEW_REPORT` authority (D-01 test).
- **No RBAC weakening.** The catalogue is unchanged (31 roles, 106 permissions). No permission was widened.

## 4. Web security

**Headers observed on the production server** (`curl -I /login`):

- `Content-Security-Policy`:
  - `default-src 'self'`;
  - script nonce with `'strict-dynamic'`;
  - `style-src 'self'`;
  - `object-src 'none'`;
  - `frame-ancestors 'none'`;
  - `form-action 'self'`;
  - `base-uri 'self'`.
- `X-Frame-Options: DENY`.
- `X-Content-Type-Options: nosniff`.
- `Referrer-Policy: no-referrer`.
- `Permissions-Policy` denying camera, microphone, geolocation and payment.
- `Cross-Origin-Opener-Policy: same-origin`.
- No `X-Powered-By`.

**Other controls:**

- **HSTS** is set at the TLS reverse proxy (deployment guide); there is no TLS locally.
- **CSRF.** Server actions check Origin and Host. CSV and other POST route handlers check same-origin explicitly.
- **Inline styles.** The probe checks 11 pages for inline styles in production: none.
- **XSS.** A reflected search string is escaped (probe).
- **SQL injection.** All SQL is parameterised (`mysql2` placeholders). Identifier probes with SQL fragments return
  404.
- **Path traversal.** File download ids with `../` return 404. Documents are addressed by id, never by path.
- **Uploads.** PDF only, structurally screened. In production they are refused until an approved malware scanner is
  configured (#12).

## 5. Secrets and privacy

- **No secrets in the repository.** No credential is committed. `.env.local` is git-ignored and was never committed.
  The secret scan of the current tree and history was clean.
- **Smartfore API key.** Read only through the application configuration (environment, or the AES-256-GCM encrypted
  store keyed by `ZPS_SECRETS_KEY`). Only a hint is ever displayed. The live test output contained no key material.
- **Logs and audit.** No passwords, tokens or OTP codes are written to logs or audit details. Form values from
  registration are never logged.
- **Synthetic data only.** All databases used in this review hold `demo.` accounts, "Demo" names and `SYN-`
  references.

## 6. Audit integrity

- **Hash-chained audit with a row lock on the chain head.** `verify:audit` results:

  | Database | Events | Mismatches |
  |---|---|---|
  | Development | 50,582 | 0 content, 0 link |
  | Release, after the probes, load test and route audit | 5,941 | 0 content, 0 link |
  | Restored drill copy | 319 | 0 content, 0 link |

- **Limitation (unchanged).** The chain detects tampering when it is verified. Resistance to an attacker able to
  rewrite the whole database needs external anchoring or WORM storage (KNOWN_LIMITATIONS §2).

## 7. Configuration guard

`npm run check:config` with `ZPS_ENVIRONMENT=production` exits 1 on insecure or missing settings. v0.24 adds warnings
for:

- `FORMAT_employeeNumber`;
- `SECRETS_KEY`;
- `DATABASE_TLS` (a remote database host with no `ssl` parameter).

Each is covered by `tests/release-hardening.test.ts` D-03.

## 8. Residual risks and required actions before production

| Risk | Required action | Owner |
|---|---|---|
| No independent security assessment | Penetration test of a production-configured deployment, and a DPIA | Service / #13 |
| No privileged MFA or SSO | Approved identity provider | Service / #9 |
| No malware scanning | Approved scanner (clamd) | Service ICT / #12 |
| Full DIR text by email or SMS leaves ZPS-OMS | Confirm the classification policy (DEC-111) | Service |
| Database credentials and transport | Least-privilege accounts (`db/admin/create_app_user.sql`) and database TLS | Infrastructure / #11 |
| Central logging, SIEM and monitoring | Production infrastructure | Infrastructure / #11 |
