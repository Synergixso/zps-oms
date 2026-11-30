# Officer self-registration, organisational membership and technical officers (DEC-112)

Owner directive of 30 Nov 2026. Synthetic data only in development.

## 1. Organisational membership rooted at Service Headquarters

The organisation tree is stored as real relationships, not labels:

| Table | Role |
|---|---|
| `org_units` | Units with a type (`SERVICE_HQ`, `PROVINCIAL_DIVISION`, `DISTRICT`, `STATION`, `POST`, `FORMATION`, …) |
| `org_relationships` | Dated parent links (`REPORTS_TO`, or `ADMINISTERED_BY` for formations); the history is kept |
| `org_type_rules` | Which unit type may sit under which. A district is under a division, a station under a district, and a division under Service Headquarters |
| `org_unit_closure` | Ancestor and descendant pairs, used for scope (`UNIT`, `SUBTREE`, `NATIONAL`) |

The geographical chain is **Service Headquarters → Division → District Command → Police Station**.

- **Primary membership.** An officer's primary membership is the personnel record's home unit, with its history in
  `personnel_memberships`. `membershipPath()` walks the parent links. A path that does not end at Service Headquarters
  (an orphan or a cycle) is reported, not looped over. `membershipIntegrity()` checks every active unit and every active
  account. The tests assert that both lists of violations are empty in the seeded data.
- **Effective scope.** Scope comes only from role assignments. Having Service Headquarters as the root grants nothing:
  a station officer's scope is the station.
- **Formation membership** is a separate association in `personnel_formation_memberships`, with history. It is never
  made the parent of a district or station, and no reporting relationship is invented from it. The approved choices
  are the active `FORMATION` units that are not part of another formation.
- **Kept separate:** substantive rank (`personnel_records.rank_code`), position (`users.position_title`), command
  offices (`position_appointments`), technical posts (`technical_post_holders`), application roles (`role_assignments`)
  and delegations.
- **Postings.** A change of posting closes the current membership and opens a new one, with the reason and the officer
  who recorded it. Nothing is overwritten.

## 2. Self-registration

The sign-in page links to **Create an account (Officer Registration)** at `/register`. The form has the ten prescribed
fields, in this order:

1. Service Number
2. Rank
3. Full Names
4. Position
5. Division
6. Formation
7. Cellphone Number
8. Employee Number
9. Password
10. Confirm Password

"Where you work" (Service Headquarters, Division Headquarters, Police District Command or Police Station) decides which
location selectors appear:

| Where you work | Selectors shown |
|---|---|
| Service Headquarters | None. The membership is shown |
| Division Headquarters | Division |
| Police District Command | Division, then District Command (only those of that Division) |
| Police Station | Division, then District Command, then Police Station (only those of that District) |

The lists come from the organisation tree, so no organisational name can be typed or created. The server checks every
link again (`resolvePosting`) and refuses an invalid combination on the field concerned.

**Validation, on the server:**

- **Identifiers.** The Service Number and Employee Number use the configured formats (`ZPS_FORMAT_SERVICE_NUMBER`,
  `ZPS_FORMAT_EMPLOYEE_NUMBER` in production; `SYN-` patterns in development). They must differ.
- **Uniqueness.** Both numbers are unique across accounts, personnel records and open requests. Generated unique
  columns close the race between two simultaneous submissions.
- **Rank** must be in the rank catalogue.
- **Full names** must be names only. In development they must be clearly synthetic.
- **Position** must be 3–120 characters and is screened.
- **Cellphone number** must be a Zambian mobile number, normalised to `260` followed by 9 digits beginning with 7 or 9.
- **Password** follows the existing policy: at least 12 characters, three character classes, and not the Service
  Number. The confirmation must match and is never stored.
- **Acknowledgement.** The privacy and acceptable-use acknowledgement is required.
- **Throttling.** At most 10 attempts per device per hour (`registration_attempts`).

The request stores:

- the password as a scrypt hash only, removed when the request is decided;
- a status token, of which only the SHA-256 is stored. The token itself is in an httpOnly cookie scoped to `/register`;
- a comparison with the personnel register: `MATCHED`, `DIFFERENCES` or `NOT_FOUND`. Only reviewers see it.

**No account is created at submission.**

## 3. Verification and approval

| Status | Meaning |
|---|---|
| `PENDING_VERIFICATION` | The cellphone must be confirmed by an SMS code. This applies when OTP is available (Smartfore OTP configured) and `registration.require_phone_otp = 1` |
| `PENDING_APPROVAL` | With the reviewers. They also get a task |
| `APPROVED` | The account exists and is `ACTIVE` |
| `REJECTED` | Not approved. The applicant sees the reason on the status page |
| `WITHDRAWN` | Withdrawn |

Accounts are then `ACTIVE` or `SUSPENDED` as before.

**SMS codes** use the provider-managed OTP (`POST /otp/send`, `POST /otp/verify`). The code is never stored or logged.
Throttling is the same as for signed-in OTP: one code every 30 seconds, at most 3 in 10 minutes, a daily cap, and a
lock after 5 wrong attempts. Expiry is enforced.

**Reviewers** are officers holding `personnel.verify` covering the posting unit, at `/app/personnel/registrations`.
They can search by Service Number, Employee Number or reference. Reviewers:

- see the organisational path, the formation, the phone verification and the register comparison;
- can **correct** an open application (rank, names, position, Employee Number, posting, formation), with a recorded
  reason. A wrong Service Number is a different officer, so it is rejected instead;
- **approve** or **reject**, with a recorded reason.

**Approval rules:**

- Nobody decides a registration that carries their own Service Number or Employee Number.
- Differences in rank, names, Employee Number or employment status block approval until they are corrected.
- A posting that differs from the register is recorded as a **transfer** with history. It needs `personnel.edit`
  over both units.
- An officer not in the register needs `personnel.register` in scope. The record is created as `VERIFIED` by the
  reviewer.
- The account is created `ACTIVE`, with the officer's own password, **no application role** and `provisioned_by` set to
  the reviewer.

**Roles** are granted afterwards through the existing access workflow: `grant.assign`, separation of duties, and
four-eyes. Because of four-eyes, the approver cannot also grant the account an operational role. Rank and position
never grant access.

**Sign-in** stays Service Number + password, with the existing lockout, throttling and sessions. After sign-in, the
dashboard follows the officer's active role assignment (`workspaceFor`). An account without a role sees the general
dashboard and its profile.

**Audit:**

- `registration.submit`, `registration.otp.request`, `registration.otp.verify`, `registration.correct`,
  `registration.approve` and `registration.reject`, with denials recorded as security events;
- the request history is kept in `officer_registration_events`;
- the officer receives the `AUTH_ACCOUNT_APPROVED` notice (in the application, and by email or SMS when configured).

## 4. The officer's profile

`/app/profile` shows the verified service identity: Service Number, Employee Number, rank, names, position, the
organisational membership path, formation, command offices, technical appointments and posting history.

Verified details are not edited by the officer. The officer sends a **correction request**, and personnel
administration of the home unit (`personnel.edit`) records the outcome. The change itself is made through personnel
administration, with its history.

## 5. Technical officers

Technical officers are serving Police officers. They register like every officer: substantive rank, Service Number,
Employee Number and posting. Their technical responsibility is a **role** and, where confirmed, a **technical post**
(DEC-094). It is never a rank. There is no "ICT Officer" or "Technical Officer" rank.

| Assignment | Support scope (`user.view`, `user.support`, `support.handle`, `health.view`) |
|---|---|
| `UNIT_TECH_ADMIN` at a Division | That Division and its districts and stations |
| `DISTRICT_TECH_ADMIN` at a District Command | That District and its stations |
| `STATION_TECH_ADMIN` at a Police Station | That station |

- Support elsewhere needs an explicit additional assignment. It never changes the officer's primary membership.
- Technical roles carry no command authority, no personnel, DIR or intelligence access, and never Superadmin.
- A technical account cannot also hold an operational role or a command office (separation of duties, DEC-094).
- Tests 18–22 check all of this for officers registered at Division, District and Station.

## 6. Settings

| Setting | Default | Meaning |
|---|---|---|
| `registration.enabled` | `1` | The registration page is open |
| `registration.require_phone_otp` | `1` | Require SMS verification when OTP is available |

## 7. Pending institutional confirmation

- The official Employee Number format, for production (`ZPS_FORMAT_EMPLOYEE_NUMBER`).
- Whether reviewers other than personnel verifiers in scope should approve registrations: for example, a dedicated
  registration officer per unit.
- An approved catalogue of position titles. Today the position is free text, screened and confirmed by the reviewer;
  none was available in the repository.
- Whether officers at Police Posts register at Post level. Today they choose their station; the Post can be recorded by
  personnel administration.
- How formation members whose duty location is not geographical choose "Where you work". Today the reviewer confirms
  the posting.
