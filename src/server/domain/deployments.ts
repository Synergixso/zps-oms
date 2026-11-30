/**
 * Operational deployment notifications (DEC-109) on top of the duty-area assignment module (assignments.ts).
 *
 * Separation from the Daily Incident Report: separate records (personnel_assignments), permissions (assignment.*,
 * delegated approval authority), templates (DEPLOY_*), pages and audit actions. Both use the same notification engine.
 *
 * Rules
 *  - Types: normal Platoon movement, Presidential Duties, Special Duties, mining security management services, other
 *    operational assignment, extended assignment. Each has a configurable default duration in CALENDAR months
 *    (3 / 6 / 6 / 6 / 6 / 12). `addMonths` clamps to the end of shorter months (31 Jan + 1 month = 28/29 Feb).
 *  - The expected completion date never ends an assignment by itself: completion, extension (renewal or revised date)
 *    and recall are recorded, authorised decisions. Every revision of the date is kept with its reason.
 *  - Conflicting current assignments are refused unless an approved overlap exception exists (assignments.ts).
 *  - The officer is notified by email/SMS (when enabled) and in the application if the officer has an account; the
 *    messages say only that an authorised notification exists — the details are seen inside the application.
 *  - Nothing tactical is stored: no plan, route, position, VVIP schedule, vulnerability or protective intelligence.
 */
import { z } from "zod";
import type { DB } from "../db/connection";
import { all, one, run, tx } from "../db/connection";
import { audit } from "./audit";
import { addDays, addMonths, conflict, forbidden, invalid, newId, nowIso, today } from "./core";
import { type Actor, approvalUnitFor } from "./policy";
import { raise, usersHoldingPermissionAt } from "./notifications";

export const DEPLOYMENT_TYPES = {
  PLATOON_MOVEMENT: "Normal Platoon movement",
  PRESIDENTIAL_DUTIES: "Presidential Duties assignment",
  SPECIAL_DUTIES: "Special Duties assignment",
  MINING_SECURITY: "Mining security management services",
  OTHER_OPERATIONAL: "Other authorised operational assignment",
  EXTENDED: "Extended assignment",
} as const;
export type DeploymentType = keyof typeof DEPLOYMENT_TYPES;
const DEFAULT_MONTHS: Record<DeploymentType, number> = { PLATOON_MOVEMENT: 3, PRESIDENTIAL_DUTIES: 6, SPECIAL_DUTIES: 6, MINING_SECURITY: 6, OTHER_OPERATIONAL: 6, EXTENDED: 12 };

/** The configured default duration (calendar months) of a deployment type. */
export async function defaultDurationMonths(db: DB, type: DeploymentType): Promise<number> {
  const n = Number((await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = ?", `deployment.duration_months.${type}`))?.value);
  return Number.isInteger(n) && n >= 1 && n <= 120 ? n : DEFAULT_MONTHS[type];
}

/** Expected completion: commencement + duration in calendar months. */
export const expectedEnd = (commencement: string, months: number) => addMonths(commencement, months);

/** Applies a deployment type (and optional duration override) to an assignment row inside the caller's transaction. */
export async function classifyDeployment(db: DB, assignmentId: string, type: DeploymentType | null | undefined, monthsOverride?: number | null) {
  if (!type) return;
  const months = monthsOverride ?? (await defaultDurationMonths(db, type));
  if (type === "EXTENDED" && months < 12) throw invalid("An extended assignment lasts 12 months or more.");
  if (!Number.isInteger(months) || months < 1 || months > 120) throw invalid("Duration: 1 to 120 calendar months.");
  const a = await one<{ commencement_date: string }>(db, "SELECT commencement_date FROM personnel_assignments WHERE id = ?", assignmentId);
  if (!a) return;
  await run(db, "UPDATE personnel_assignments SET deployment_type = ?, duration_months = ?, expected_end_date = ? WHERE id = ?", type, months, expectedEnd(a.commencement_date, months), assignmentId);
}

/**
 * Raises a deployment notice to the officer (by personnel record: works with or without an account) and, when given,
 * to supervisors holding `assignment.renew` at the responsible unit. Idempotent per assignment, notice and key.
 */
export async function deploymentNotice(db: DB, assignmentId: string, template: string, keySuffix: string, opts: { note?: string; supervisors?: boolean } = {}) {
  const a = await one<{ reference: string; personnel_id: string; responsible_unit_id: string }>(db, "SELECT reference, personnel_id, responsible_unit_id FROM personnel_assignments WHERE id = ?", assignmentId);
  if (!a) return;
  const link = `/app/assignments/${assignmentId}`;
  await raise(db, { template, data: { reference: a.reference, note: opts.note }, eventKey: `dep:${assignmentId}:${keySuffix}:officer`, personnelId: a.personnel_id, link, category: "ASSIGNMENT", sourceType: "assignment", sourceId: assignmentId });
  if (opts.supervisors) for (const u of await usersHoldingPermissionAt(db, "assignment.renew", a.responsible_unit_id)) {
    await raise(db, { template, data: { reference: a.reference, note: opts.note }, eventKey: `dep:${assignmentId}:${keySuffix}:${u}`, userId: u, link, category: "ASSIGNMENT", sourceType: "assignment", sourceId: assignmentId });
  }
}

export const revisionSchema = z.object({ expectedEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the revised expected completion date."), reason: z.string().trim().min(10, "Record the reason (at least 10 characters).").max(500) });

/**
 * Revises the expected completion date for unforeseen circumstances (extension or earlier completion). Requires
 * delegated assignment approval authority at the responsible unit; the proposer of the assignment cannot revise it
 * alone; every revision is kept. The assignment stays active: completion itself is a separate decision.
 */
export async function reviseExpectedEnd(db: DB, actor: Actor, assignmentId: string, input: z.input<typeof revisionSchema>) {
  const d = revisionSchema.parse(input);
  const a = await one<{ status: string; responsible_unit_id: string; commencement_date: string; expected_end_date: string | null; reference: string }>(db,
    "SELECT status, responsible_unit_id, commencement_date, expected_end_date, reference FROM personnel_assignments WHERE id = ?", assignmentId);
  if (!a) throw invalid("Unknown assignment.");
  const unit = await approvalUnitFor(db, actor, "ASSIGNMENT", a.responsible_unit_id);
  if (!unit) {
    await audit(db, { actorId: actor.userId, action: "authz.denied:deployment.revise", outcome: "DENIED", category: "SECURITY", entityType: "assignment", entityId: assignmentId });
    throw forbidden("You do not hold delegated assignment approval authority for this unit.");
  }
  if (!["APPROVED", "ACTIVE"].includes(a.status)) throw conflict("Only an approved or active assignment can have its expected completion date revised.");
  if (d.expectedEndDate <= a.commencement_date) throw invalid("The expected completion date must be after the commencement date.");
  if (d.expectedEndDate === a.expected_end_date) throw invalid("That is already the expected completion date.");
  const later = !a.expected_end_date || d.expectedEndDate > a.expected_end_date;
  await tx(db, async (c) => {
    await run(c, "UPDATE personnel_assignments SET expected_end_date = ?, updated_at = ?, version = version + 1 WHERE id = ?", d.expectedEndDate, nowIso(), assignmentId);
    await run(c, "INSERT INTO deployment_date_revisions (id, assignment_id, previous_end_date, new_end_date, reason, decided_by, decided_unit_id, decided_at) VALUES (?,?,?,?,?,?,?,?)",
      newId("ddr"), assignmentId, a.expected_end_date, d.expectedEndDate, d.reason, actor.userId, unit, nowIso());
    await audit(c, { actorId: actor.userId, action: "deployment.revise_end", category: "BUSINESS", entityType: "assignment", entityId: assignmentId, orgUnitId: a.responsible_unit_id,
      details: { ref: a.reference, from: a.expected_end_date, to: d.expectedEndDate } });
    await deploymentNotice(c, assignmentId, later ? "DEPLOY_EXTENDED" : "DEPLOY_REVISED", `revised:${d.expectedEndDate}`);
  });
}

export async function dateRevisions(db: DB, assignmentId: string) {
  return all<{ previous_end_date: string | null; new_end_date: string; reason: string; decided_name: string; decided_at: string }>(db,
    `SELECT r.previous_end_date, r.new_end_date, r.reason, u.display_name AS decided_name, r.decided_at FROM deployment_date_revisions r JOIN users u ON u.id = r.decided_by
      WHERE r.assignment_id = ? ORDER BY r.decided_at`, assignmentId);
}

/**
 * Scheduled deployment reminders (job `deployment.reminders`), idempotent per assignment and day offset:
 *  - approved assignments commencing in N days (setting `deployment.reminder_days`, default 7, 3 and 1 — "24 hours
 *    before" is the day before, since commencement is a date) → DEPLOY_REMINDER to the officer;
 *  - active assignments reaching their expected completion within `deployment.completion_reminder_days` →
 *    DEPLOY_COMPLETION_DUE to the officer and the deciding authority (assignment.renew at the responsible unit).
 * Nothing is closed automatically.
 */
export async function runDeploymentReminders(db: DB): Promise<number> {
  const t = today();
  const days = ((await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = 'deployment.reminder_days'"))?.value ?? "7,3,1")
    .split(",").map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n >= 0 && n <= 60);
  let n = 0;
  for (const d of days) {
    const rows = await all<{ id: string }>(db, "SELECT id FROM personnel_assignments WHERE status = 'APPROVED' AND commencement_date = ?", addDays(t, d));
    for (const r of rows) {
      const before = await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM notification_events WHERE event_key = ?", `dep:${r.id}:reminder-${d}:officer`);
      await deploymentNotice(db, r.id, "DEPLOY_REMINDER", `reminder-${d}`, { note: d === 1 ? "tomorrow" : d === 0 ? "today" : `in ${d} days` });
      if (!Number(before?.c)) n++;
    }
  }
  const window = Number((await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = 'deployment.completion_reminder_days'"))?.value) || 14;
  const ending = await all<{ id: string; expected_end_date: string }>(db, "SELECT id, expected_end_date FROM personnel_assignments WHERE status = 'ACTIVE' AND expected_end_date IS NOT NULL AND expected_end_date <= ? AND expected_end_date >= ?", addDays(t, window), t);
  for (const r of ending) {
    const before = await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM notification_events WHERE event_key = ?", `dep:${r.id}:completion-${r.expected_end_date}:officer`);
    await deploymentNotice(db, r.id, "DEPLOY_COMPLETION_DUE", `completion-${r.expected_end_date}`, { note: `expected ${r.expected_end_date}`, supervisors: true });
    if (!Number(before?.c)) n++;
  }
  return n;
}
