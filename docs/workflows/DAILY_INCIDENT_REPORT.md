# Daily Incident Report (DIR) workflow

Decision: DEC-108. Code: `src/server/domain/daily-reports.ts`, pages under `/app/dir`, migration 026.

DIR means **Daily Incident Report**: a daily report from an officer to the immediate supervisory office, forwarded
upward through the authorised Police command hierarchy. **The Inspector General of Police is the final destination.**
The report never goes outside the Police Service command structure.

## 1. Who reports

Any active account linked to a **serving** officer record. Two groups do not report:
- The platform owner, who is not a Police officer.
- Accounts whose only roles are the Police Intelligence Officer liaison roles. These hold administrative metadata only
  and may carry no free-text content (DEC-073).

## 2. Where a report goes

Rank is never used to route a report (DEC-074). The recipient depends on the officer:

| Officer | Receiving office(s) |
|---|---|
| Holds an office (including the appointment-only Constable, Sergeant and Inspector offices) | The office's designated recipients: the primary reporting superior, else the primary command superior, plus any authorised parallel recipients |
| Holds no office | The receiving office configured for the nearest unit in the officer's unit line (`/app/dir/settings`). If none is configured, the head office of the nearest unit that has offices: an office whose own superior sits outside that unit |

The seeded chain shows the conceptual path working through configured relationships:

```mermaid
flowchart LR
  C[Constable] --> S[Sergeant] --> I[Inspector] --> P[Platoon Commander] --> A[Area Commander] --> S2[Staff II] --> S1[Staff I]
  S1 --> DDC[Deputy Division Commander] --> DC[Division Commander] --> CO[Commissioner – Operations] --> DIG[DIG Operations] --> IG[Inspector General]
```

## 3. One record, many acknowledgements

- Each officer has one report per reporting date (enforced by a unique key). The report is never duplicated.
- Each receiving office has its own row (`daily_report_recipients`): **PRIMARY**, **PARALLEL**, **FORWARDED** or
  **ESCALATED**.
- Every action is an event (`daily_report_events`) and an audit entry.

| Step | Who | Effect |
|---|---|---|
| Submit | The reporting officer | Status SUBMITTED; one row per receiving office; notices to the office holders |
| Acknowledge | A holder of the receiving office (or an acting officer delegated ACKNOWLEDGE) | The office's row is ACKNOWLEDGED; the officer is notified |
| Comment | The receiving office, after acknowledging | Recorded in the history |
| Return for correction | The reporting line only (not a parallel recipient) | Report RETURNED; the officer corrects it and resubmits, and it starts again at the first receiving offices |
| Forward | The reporting line only | The same report goes to this office's primary superior(s) |
| Escalate (optionally urgent) | The reporting line only, with a reason | As forward, marked ESCALATED; if urgent, the report becomes URGENT |
| Record decision and close | The reporting line only | Report CLOSED (reporting cycle completed); the officer is notified |

The IG's office cannot forward a report: it is the end of the chain. When the report reaches Service Headquarters, and
again when it reaches the IG's office, the officer receives a receipt notice.

## 4. Accountability

On `/app/dir/coverage`, each office with a review role sees the following for its unit's subtree on a chosen date:
- expected reporters, reports received, outstanding, returned and explained (exempt);
- reports awaiting its own acknowledgement;
- escalated or urgent reports (references only).

Rules:
- Officers are named only to the office they report to directly. Higher offices see counts per unit.
- The Service-wide view belongs to the Operations line at Headquarters: Deputy Commissioner and Commissioner –
  Operations, the DIG Operations and the IG. Other Headquarters offices, such as the DIG Administration, have no
  Service-wide view.
- A missing report is **outstanding**, never misconduct. The office the officer reports to can record an explanation:
  leave, approved absence, transfer, deployment arrangement or another authorised reason.

## 5. Deadline and reminders

- The official submission time has not been supplied, so `dir.deadline_time` is **empty** and no deadline reminders
  are sent. The platform owner sets it on `/app/dir/settings` once the Service confirms it. Time zone: Africa/Lusaka.
- Once a deadline is set, job `dir.reminders` sends:
  - from (deadline − `dir.reminder_minutes_before`): a reminder to each officer who has not reported;
  - after the deadline: a "deadline passed" reminder;
  - after (deadline + `dir.supervisor_alert_minutes_after`): to each receiving office, the number of outstanding direct
    reporters.
- Job `dir.acknowledgement-reminders` reminds offices that have not acknowledged a report within
  `dir.ack_reminder_hours`.
- Every reminder is idempotent per officer or office per day, so jobs recover after downtime without duplicates.

## 6. Content and notifications

- Fields: reporting date, outcome (incidents / no reportable incident), daily incident summary, matters requiring
  attention, matters requiring supervisory action, and supporting references (reference numbers only).
- The system records a snapshot of the officer's Service Number, rank, appointment and immediate supervisory office.
- Free text is screened against excluded classes of information.
- Attachments are not available until the Service approves a malware-scanning solution (issue #12).
- Email and SMS (when enabled, DEC-107) carry only the notice type, reference, date and designations; see
  `notification-templates.ts` for the 13 DIR templates.

## 7. Not yet decided by the Service

- The official DIR format and any mandatory categories: none were invented.
- The official submission deadline.
- Which office receives reports from officers who hold no office, where the unit-head default is not what the Service
  wants: configurable per unit.
