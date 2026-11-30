# Officer registration and account management (DEC-112, revised by DEC-113)

Owner directives of 30 Nov 2026. Synthetic data only in development. The official organisational data is described in
[OFFICIAL_STRUCTURE.md](OFFICIAL_STRUCTURE.md).

## 1. Who manages officer accounts

**Only the Superadmin and System Administrators** review, verify, approve, activate and create officer accounts.

There are two permissions:

- `account.registration.review`: review, correct, approve, activate and reject;
- `account.create`: administrator-assisted creation.

| Role | Scope |
|---|---|
| Superadmin | National |
| System Administrator – HQ Tech | National |
| Divisional/Unit System Administrator | Their Division or formation, and the units under it |
| District System Administrator | Their District and its stations |
| Police Station System Administrator | Their station |

**Command and personnel roles hold neither permission**, whatever the rank or office. This covers the IG, the DIGs,
Divisional Commanders and staff, Officers Commanding, Officers in Charge and every other officer. Every protected
operation checks the permission over the officer's posting on the server.

**Limits on administrators:**

- Nobody decides, activates or creates an account for themselves.
- System Administrators cannot grant themselves Superadmin.
- The Superadmin role cannot be assigned through the application (DEC-099).
- A technical account never holds an operational role (DEC-094).

## 2. Method 1: self-registration (`/register`)

The page is **"Create ZPS-OMS Account"**, linked from the sign-in page. It has:

- a hero with officers in the official uniform: plain black beret, three stars and "ZP" on black epaulettes, plain
  collar and the national flag patch;
- the registration card;
- four feature blocks;
- the public footer.

The **twelve fields**, in this order:

1. Service Number
2. Rank: searchable; the existing rank records only
3. Full Names
4. Employee Number: unique, and different from the Service Number
5. Position: the appointment; not a rank, grants nothing
6. Division: Service Headquarters, the ten Provincial Divisions, or a specialised Division or formation
7. Phone Number: a Zambian mobile number
8. Station: searchable and hierarchical; only the chosen Division's headquarters, Police Districts, Stations, Posts or
   units
9. Email Address
10. Role: restricted; only roles that exist at the chosen Station's level, or "no additional system role". Superadmin,
    HQ Tech and the liaison roles are never offered
11. Create Password, with a visibility toggle
12. Confirm Password, with a visibility toggle

The officer must tick the consent box: *"I confirm that the information provided is accurate and I agree to the ZPS-OMS
Terms of Use and Data Policy"*. It links to `/terms` and `/data-policy`, both pending the Service's approval.

**Lifecycle:**

| Status | Meaning |
|---|---|
| Submitted → `PENDING_VERIFICATION` | The phone is verified by an SMS code, when OTP is available and required |
| `PENDING_APPROVAL` | Waiting for a System Administrator. Each one in scope gets a task |
| `APPROVED` | Identity and posting verified, and the personnel record created or confirmed. No account yet |
| `ACTIVATED` | The account is created `ACTIVE`, with the officer's own password and no role |
| `REJECTED` | A recorded reason, which the applicant sees on the status page |
| `WITHDRAWN` | Withdrawn |

A **suspended** account is `users.status = SUSPENDED`, managed in Users & access. Submitting a form never gives
access; an account exists only after activation.

## 3. Method 2: administrator-assisted registration ("Create Officer Account")

The page is `/app/admin/registrations/new`, for the Superadmin and System Administrators within scope. It is for
senior and superior officers, officers who cannot use the portal, and officers who need assistance.

- **Fields.** The same ten officer fields (no password fields), with the same checks as self-registration: formats,
  duplicates, the Division and Station from the tree, the requested role, and the personnel register.
- **Verification record.** The administrator records how the identity was verified (in person with documents,
  personnel file, written confirmation by the command, ZPS-OMS register, or other) with a note, and acknowledges
  registering on the officer's behalf.
- **Terms.** The officer is **not** recorded as having accepted the terms: `terms_accepted_at` stays empty, and the
  administrator's acknowledgement is recorded instead.
- **What is recorded.** The registration is created, approved and activated in one step. The record shows who created
  it (`submitted_by`), when, the verification method, the approval and the activation.
- **Credential delivery.** A one-time **temporary password** is shown once to the administrator, to give to the
  officer through the approved channel. It is stored only as a scrypt hash, and the officer must change it at first
  sign-in. It never appears in audit records or administration pages.
- **No duplicates.** No self-registration is needed, and a pending self-registration for the same numbers blocks a
  duplicate.

## 4. The account-management dashboard (`/app/admin/registrations`)

- **Overview:**
  - total requests;
  - pending verification;
  - pending approval;
  - approved and awaiting activation;
  - activated;
  - rejected;
  - suspended accounts;
  - accounts created by administrators.
- **Review queue:** filter by status and method; search by Service Number, Employee Number, name or reference.
- **Each application shows:**
  - the full details and the organisational path;
  - phone verification;
  - the comparison with the personnel register;
  - the history;
  - the account state.
- **Actions on an application:** correct (with a reason), approve, approve and activate, activate, or reject (with a
  reason).
- **Grant the requested role.** This goes through the standard grant with four-eyes, so an administrator who created
  the account cannot also grant it operational access.
- **Managing activated accounts.** Done in Users & access, unchanged: credential reset, unlock, suspend or reactivate,
  roles, history.
- **Audit:**
  - `registration.submit`, `registration.admin_create`, `registration.correct`, `registration.approve`,
    `registration.activate` and `registration.reject`, plus the OTP events;
  - denials are recorded as security events;
  - the request history is kept in `officer_registration_events`.

## 5. Organisational assignment rules

- **Primary membership.** The officer's primary membership is the posting unit (the personnel home unit, with
  history). Its path must reach Service Headquarters; `membershipIntegrity` checks every unit and account.
- **Posting changes.** When a posting differs from the register, approval records a transfer: the previous membership
  is closed and the new one opened. Approving it needs scope over both units.
- **Specialised formations.** An officer of a specialised Division is placed in that formation's own structure and
  recorded with a formation membership. They never get a General Duties district.
- **Rank, position and role stay separate.** Rank comes from the existing records, position is free text, and the
  system role is granted only through access administration.

## 6. Officers' profile and corrections

`/app/profile` shows the verified service identity and organisational path. To change a verified detail, the officer
sends a correction request. Personnel administration of the home unit decides it at `/app/personnel/corrections`.

## 7. Settings

| Setting | Default | Meaning |
|---|---|---|
| `registration.enabled` | `1` | The registration page is open |
| `registration.require_phone_otp` | `1` | Require SMS verification when OTP is available |

## 8. Pending institutional confirmation

- **Employee Number format.** The production format (`ZPS_FORMAT_EMPLOYEE_NUMBER`).
- **Approved wording.** The Terms of Use and Data Policy text.
- **Position titles.** Whether a catalogue of position titles should replace free text.
- **Official structure.** The station lists per district, the reporting lines of the specialised formations, and the
  discrepancies in [OFFICIAL_STRUCTURE.md](OFFICIAL_STRUCTURE.md).
- **Hero photograph.** A full-resolution original of the officers photograph. The page uses the image from the
  approved reference, which is 512 px wide.
