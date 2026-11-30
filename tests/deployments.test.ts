/**
 * Operational deployment notifications (DEC-109): calendar-month durations, notices on every authorised transition,
 * pre-commencement and completion reminders, recall, revised dates, redeployment, history, refusals.
 */
import { afterEach, describe, expect, it } from "vitest";
import { all, one } from "@/server/db/connection";
import { addMonths, setClock, today } from "@/server/domain/core";
import { acceptDecision, cancelAssignment, decideAssignment, getAssignment, initiateTransfer, proposeAssignment, releaseAssignment, releaseDecision } from "@/server/domain/assignments";
import { defaultDurationMonths, expectedEnd, reviseExpectedEnd, runDeploymentReminders } from "@/server/domain/deployments";
import { actor, withDb } from "./helpers";
import type { DB } from "@/server/db/connection";

afterEach(() => setClock(null));
async function availableOfficer(db: DB, unit = "org_cb_kitwe_central") {
  const r = await one<{ id: string }>(db, `SELECT p.id FROM personnel_records p WHERE p.home_unit_id = ? AND p.employment_status = 'SERVING' AND p.disposition_status = 'AVAILABLE_HOME'
     AND NOT EXISTS (SELECT 1 FROM personnel_assignments a WHERE a.personnel_id = p.id AND a.status IN ('PENDING_APPROVAL','APPROVED','ACTIVE','TRANSFER_PENDING'))
     AND NOT EXISTS (SELECT 1 FROM manpower_contribution_entries e WHERE e.personnel_id = p.id) ORDER BY p.id LIMIT 1`, unit);
  if (!r) throw new Error(`no available officer in ${unit}`);
  return r.id;
}
const notices = (db: DB, assignmentId: string) => all<{ template_code: string; event_key: string }>(db, "SELECT template_code, event_key FROM notification_events WHERE source_id = ? ORDER BY created_at, event_key", assignmentId);
const officerTemplates = async (db: DB, id: string) => (await notices(db, id)).filter((n) => n.event_key.endsWith(":officer")).map((n) => n.template_code);

describe("durations in calendar months", () => {
  it("1. defaults: Platoon movement 3, standard 6, extended 12; calendar months clamp at month end", () => withDb(async (db) => {
    expect(await defaultDurationMonths(db, "PLATOON_MOVEMENT")).toBe(3);
    expect(await defaultDurationMonths(db, "SPECIAL_DUTIES")).toBe(6);
    expect(await defaultDurationMonths(db, "MINING_SECURITY")).toBe(6);
    expect(await defaultDurationMonths(db, "EXTENDED")).toBe(12);
    expect(expectedEnd("2026-01-31", 3)).toBe("2026-04-30");
    expect(expectedEnd("2026-11-30", 3)).toBe("2027-02-28");
    expect(expectedEnd("2027-11-30", 3)).toBe("2028-02-29"); // leap year
    expect(expectedEnd("2026-03-15", 6)).toBe("2026-09-15");
    expect(expectedEnd("2026-03-15", 18)).toBe("2027-09-15");
  }));

  it("2. a proposal records type, duration and expected completion; an extended assignment needs 12+ months", () => withDb(async (db) => {
    const pid = await availableOfficer(db);
    const coord = await actor(db, "u_cb_asg");
    await expect(proposeAssignment(db, coord, { personnelId: pid, areaId: "area_kcm", commencementDate: today(), deploymentType: "EXTENDED", durationMonths: 6 })).rejects.toThrow(/12 months or more/);
    const id = await proposeAssignment(db, coord, { personnelId: pid, areaId: "area_kcm", commencementDate: today(), deploymentType: "PLATOON_MOVEMENT" });
    const a = await getAssignment(db, coord, id);
    expect(a).toMatchObject({ deployment_type: "PLATOON_MOVEMENT", duration_months: 3, expected_end_date: addMonths(today(), 3) });
    expect(await officerTemplates(db, id)).toEqual(["DEPLOY_CREATED"]);
    const id2 = await proposeAssignment(db, coord, { personnelId: await availableOfficer(db, "org_cb_kitwe"), areaId: "area_kcm", commencementDate: today(), deploymentType: "EXTENDED", durationMonths: 18 });
    expect((await getAssignment(db, coord, id2)).expected_end_date).toBe(addMonths(today(), 18));
  }));
});

describe("lifecycle notices", () => {
  it("3. approval of a future assignment, 7/3/1-day reminders, commencement; no automatic termination", () => withDb(async (db) => {
    const pid = await availableOfficer(db);
    const coord = await actor(db, "u_cb_asg");
    const cmd = await actor(db, "u_cb_cmd");
    const start = "2027-03-10";
    const id = await proposeAssignment(db, coord, { personnelId: pid, areaId: "area_kcm", commencementDate: start, deploymentType: "SPECIAL_DUTIES" });
    await decideAssignment(db, cmd, id, "APPROVE", "Approved");
    expect((await getAssignment(db, cmd, id)).status).toBe("APPROVED");
    for (const [day, d] of [["2027-03-03", 7], ["2027-03-07", 3], ["2027-03-09", 1]] as const) {
      setClock(() => new Date(`${day}T08:00:00.000Z`));
      await runDeploymentReminders(db);
      expect((await notices(db, id)).some((n) => n.event_key === `dep:${id}:reminder-${d}:officer`)).toBe(true);
    }
    setClock(() => new Date("2027-03-09T08:00:00.000Z"));
    const again = (await notices(db, id)).length;
    await runDeploymentReminders(db);
    expect((await notices(db, id)).length).toBe(again); // idempotent
    setClock(() => new Date(`${start}T08:00:00.000Z`));
    const { applyDueAssignmentEvents } = await import("@/server/domain/assignments");
    await applyDueAssignmentEvents(db);
    expect((await getAssignment(db, cmd, id)).status).toBe("ACTIVE");
    expect(await officerTemplates(db, id)).toEqual(expect.arrayContaining(["DEPLOY_CREATED", "DEPLOY_APPROVED", "DEPLOY_REMINDER", "DEPLOY_COMMENCED"]));
    // Past the expected completion: still ACTIVE (a decision is required), and the completion reminder went out.
    setClock(() => new Date("2027-08-31T08:00:00.000Z"));
    await runDeploymentReminders(db);
    setClock(() => new Date("2027-10-01T08:00:00.000Z"));
    await applyDueAssignmentEvents(db);
    expect((await getAssignment(db, cmd, id)).status).toBe("ACTIVE");
    const all_ = await notices(db, id);
    expect(all_.some((n) => n.template_code === "DEPLOY_COMPLETION_DUE" && n.event_key.endsWith(":officer"))).toBe(true);
    expect(all_.some((n) => n.template_code === "DEPLOY_COMPLETION_DUE" && !n.event_key.endsWith(":officer"))).toBe(true); // deciding authority
  }));

  it("4. revised expected completion: authorised only, recorded with reason; extension or revision notice", () => withDb(async (db) => {
    const pid = await availableOfficer(db);
    const coord = await actor(db, "u_cb_asg");
    const cmd = await actor(db, "u_cb_cmd");
    const id = await proposeAssignment(db, coord, { personnelId: pid, areaId: "area_kcm", commencementDate: today(), deploymentType: "PLATOON_MOVEMENT" });
    await decideAssignment(db, cmd, id, "APPROVE", "Approved");
    const later = addMonths(today(), 5);
    await expect(reviseExpectedEnd(db, coord, id, { expectedEndDate: later, reason: "Unforeseen extension of duty need." })).rejects.toThrow(/delegated/);
    await expect(reviseExpectedEnd(db, cmd, id, { expectedEndDate: later, reason: "short" })).rejects.toThrow(/reason/);
    await reviseExpectedEnd(db, cmd, id, { expectedEndDate: later, reason: "Unforeseen extension of duty need (synthetic)." });
    expect((await getAssignment(db, cmd, id)).expected_end_date).toBe(later);
    await reviseExpectedEnd(db, cmd, id, { expectedEndDate: addMonths(today(), 2), reason: "Requirement reduced earlier than planned (synthetic)." });
    expect(await all(db, "SELECT id FROM deployment_date_revisions WHERE assignment_id = ?", id)).toHaveLength(2);
    expect(await officerTemplates(db, id)).toEqual(expect.arrayContaining(["DEPLOY_EXTENDED", "DEPLOY_REVISED"]));
    expect(await all(db, "SELECT id FROM audit_events WHERE action = 'deployment.revise_end' AND entity_id = ?", id)).toHaveLength(2);
  }));

  it("5. recall follows the tenure rule; with the tenure met it is recorded and notified", () => withDb(async (db) => {
    const pid = await availableOfficer(db);
    const coord = await actor(db, "u_cb_asg");
    const cmd = await actor(db, "u_cb_cmd");
    const fresh = await proposeAssignment(db, coord, { personnelId: pid, areaId: "area_kcm", commencementDate: today(), deploymentType: "MINING_SECURITY" });
    await decideAssignment(db, cmd, fresh, "APPROVE", "Approved");
    await expect(releaseAssignment(db, cmd, fresh, { outcome: "RECALLED", reason: "Recall for redeployment", effectiveDate: today() })).rejects.toThrow(/Minimum tenure/);
    await cancelAssignment(db, cmd, fresh, "Withdrawn for the test").catch(() => undefined);
    // An assignment that began long ago has met the minimum tenure.
    const pid2 = await availableOfficer(db, "org_cb_kitwe");
    setClock(() => new Date("2025-01-06T08:00:00.000Z"));
    const old = await proposeAssignment(db, coord, { personnelId: pid2, areaId: "area_kcm", commencementDate: "2025-01-06", deploymentType: "OTHER_OPERATIONAL" });
    await decideAssignment(db, cmd, old, "APPROVE", "Approved");
    setClock(null);
    await releaseAssignment(db, cmd, old, { outcome: "RECALLED", reason: "Recalled by authorised decision (synthetic).", effectiveDate: today() });
    expect(await getAssignment(db, cmd, old)).toMatchObject({ status: "CLOSED", close_reason: "RECALLED" });
    expect(await officerTemplates(db, old)).toContain("DEPLOY_RECALLED");
    expect(await all(db, "SELECT id FROM audit_events WHERE action = 'assignment.recall' AND entity_id = ?", old)).toHaveLength(1);
  }));

  it("6. redeployment: new assignment notified, previous record kept with its history; cancellation notified", () => withDb(async (db) => {
    const pid = await availableOfficer(db);
    const coord = await actor(db, "u_cb_asg");
    const cmd = await actor(db, "u_cb_cmd");
    setClock(() => new Date("2025-03-03T08:00:00.000Z"));
    const id = await proposeAssignment(db, coord, { personnelId: pid, areaId: "area_kcm", commencementDate: "2025-03-03", deploymentType: "SPECIAL_DUTIES" });
    await decideAssignment(db, cmd, id, "APPROVE", "Approved");
    setClock(null);
    const trf = await initiateTransfer(db, coord, id, { toAreaId: "area_mopani", justification: "Redeployment after the minimum tenure was completed.", proposedDate: today() });
    await releaseDecision(db, cmd, trf, "APPROVE", "Release approved");
    const created = (await acceptDecision(db, await actor(db, "u_rao"), trf, "ACCEPT", { effectiveDate: today(), comment: "Accepted into area" }))!;
    expect(await getAssignment(db, cmd, id)).toMatchObject({ status: "CLOSED", close_reason: "TRANSFERRED", deployment_type: "SPECIAL_DUTIES" });
    expect(await getAssignment(db, cmd, created)).toMatchObject({ status: "ACTIVE", deployment_type: "SPECIAL_DUTIES", duration_months: 6, expected_end_date: addMonths(today(), 6) });
    expect(await officerTemplates(db, created)).toContain("DEPLOY_REDEPLOYED");
    // Cancellation of a not-yet-commenced assignment.
    const pid2 = await availableOfficer(db, "org_cb_kitwe");
    const c = await proposeAssignment(db, coord, { personnelId: pid2, areaId: "area_kcm", commencementDate: addMonths(today(), 1), deploymentType: "PLATOON_MOVEMENT" });
    await cancelAssignment(db, coord, c, "No longer required (synthetic).");
    expect(await officerTemplates(db, c)).toEqual(["DEPLOY_CREATED", "DEPLOY_CANCELLED"]);
  }));

  it("7. notices carry no assignment details in email or SMS", () => withDb(async (db) => {
    const pid = await availableOfficer(db);
    const id = await proposeAssignment(db, await actor(db, "u_cb_asg"), { personnelId: pid, areaId: "area_kcm", commencementDate: today(), deploymentType: "PRESIDENTIAL_DUTIES" });
    const area = (await one<{ name: string }>(db, "SELECT name FROM operational_areas WHERE id = 'area_kcm'"))!.name;
    const ev = (await all<{ email_text: string; sms_text: string; subject: string }>(db, "SELECT email_text, sms_text, subject FROM notification_events WHERE source_id = ?", id))[0];
    for (const text of [ev.email_text, ev.sms_text, ev.subject]) {
      expect(text).not.toContain(area);
      expect(text).not.toMatch(/presidential|special duties|mining/i);
      expect(text).not.toContain(today());
    }
  }));
});
