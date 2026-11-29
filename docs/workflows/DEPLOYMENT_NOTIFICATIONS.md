# Operational deployment management and notifications

Decision: DEC-109. Code: `src/server/domain/deployments.ts`, hooks in `assignments.ts`, migration 027.

A deployment is the existing **administrative duty-area assignment**. It is separate from the Daily Incident Report:
it has its own records, permissions, templates, pages and audit actions. The two share only the notification engine.
Nothing tactical is recorded: no plan, route, position, VVIP schedule, vulnerability or protective intelligence.

## Types and default durations (calendar months, configurable)

| Type | Default | Setting |
|---|--:|---|
| Normal Platoon movement | 3 | `deployment.duration_months.PLATOON_MOVEMENT` |
| Presidential Duties assignment | 6 | `…PRESIDENTIAL_DUTIES` |
| Special Duties assignment | 6 | `…SPECIAL_DUTIES` |
| Mining security management services | 6 | `…MINING_SECURITY` |
| Other authorised operational assignment | 6 | `…OTHER_OPERATIONAL` |
| Extended assignment | 12 (12 or more required) | `…EXTENDED` |

- The expected completion date is the commencement date plus the duration in calendar months. A date that does not
  exist is clamped to the end of the month, so 31 January + 1 month is 28 or 29 February.
- The proposer may override the duration.
- Reaching the expected completion date **never** ends an assignment. Completion, extension and recall are recorded,
  authorised decisions.

## Lifecycle and notices

| Event | Notice to the officer | Also notified |
|---|---|---|
| Assignment proposed | DEPLOY_CREATED | Approvers (existing in-app notice) |
| Approved (officer selected) | DEPLOY_APPROVED, plus DEPLOY_COMMENCED if it starts today | — |
| 7, 3 and 1 days before commencement (`deployment.reminder_days`) | DEPLOY_REMINDER | — |
| Commencement (automatic on the date) | DEPLOY_COMMENCED | — |
| Expected completion within `deployment.completion_reminder_days` (14) | DEPLOY_COMPLETION_DUE | Holders of `assignment.renew` at the responsible unit |
| Renewal (extension by the duration) or later revised date | DEPLOY_EXTENDED | — |
| Earlier revised date | DEPLOY_REVISED | — |
| Completed (including "not renewed") | DEPLOY_COMPLETED | — |
| Released early | DEPLOY_RELEASED | — |
| Recalled | DEPLOY_RECALLED | — |
| Redeployed (transfer accepted) | DEPLOY_REDEPLOYED on the new assignment | Holders of `assignment.renew` at the new responsible unit |
| Cancelled before commencement | DEPLOY_CANCELLED | — |

- Notices go to the officer's personnel record, so an officer without an account still receives email and SMS (when
  enabled), plus the in-application notice when the officer has an account.
- Messages contain only the reference and a sign-in prompt. A test checks that they include no duty area, type or date.

## Rules kept from the assignment module

- **One current assignment per officer.** A conflicting assignment is refused unless an approved overlap exception
  exists.
- **Minimum tenure.** Release, completion before tenure and recall all need the minimum tenure to be met, or an approved
  early-release exception. A recall therefore cannot bypass tenure governance.
- **Approvals.** These need a delegation plus a business role (policy.approvalUnitFor). The proposer cannot approve
  their own proposal.
- **Revised dates.** Revising the expected completion date for unforeseen circumstances needs the same approval
  authority. Each revision is kept with its reason (`deployment_date_revisions`) and audited.
- **History.** Redeployment closes the previous assignment and preserves it, and the new assignment keeps the type and
  duration.
