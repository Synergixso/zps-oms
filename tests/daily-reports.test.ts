/**
 * Daily Incident Report (DEC-108): submission, routing from the grassroots to the Inspector General, review actions,
 * accountability, exemptions, deadline and acknowledgement reminders, and refusals.
 * Seeded chain: Constable → Sergeant → Inspector → Platoon Commander → Area Commander → Staff II → Staff I →
 * Deputy Division Commander → Division Commander → Commissioner Operations → DIG Operations → IG.
 */
import { afterEach, describe, expect, it } from "vitest";
import { all, one, run } from "@/server/db/connection";
import { setClock } from "@/server/domain/core";
import {
  acknowledgeReport, closeReport, commentOnReport, coverage, coverageOffices, escalateReport, forwardReport, getReport, inbox, lusakaNow, recordExemption, reportDetail, reporterOf,
  returnReport, runAcknowledgementReminders, runDeadlineReminders, saveReport, setReceivingOffice, submitReport,
} from "@/server/domain/daily-reports";
import { actor, withDb } from "./helpers";
import type { DB } from "@/server/db/connection";

afterEach(() => setClock(null));
const CHAIN: Array<[string, string]> = [
  ["pos_mu_sgt", "u_mu_sgt"], ["pos_mu_insp", "u_mu_sec"], ["pos_mu_plt", "u_mu_plt"], ["pos_mu_area_a", "u_mu_acoy"], ["pos_mu_s2", "u_mu_s2"], ["pos_mu_s1", "u_mu_s1"],
  ["pos_mu_ddc", "u_mu_ddc"], ["pos_mu_cmd", "u_mu_cmd"], ["pos_comm", "u_hqc"], ["pos_dig_ops", "u_dig"], ["pos_ig", "u_rom"],
];
const recipientRow = (db: DB, reportId: string, positionId: string) => one<{ id: string; status: string; recipient_kind: string }>(db, "SELECT id, status, recipient_kind FROM daily_report_recipients WHERE report_id = ? AND position_id = ?", reportId, positionId);
const events = (db: DB, key: string) => all<{ template_code: string; user_id: string }>(db, "SELECT template_code, user_id FROM notification_events WHERE event_key LIKE ?", key);

async function constableReport(db: DB, extra: Partial<Parameters<typeof saveReport>[2]> = {}) {
  const cst = await actor(db, "u_mu_cst");
  const r = await saveReport(db, cst, { outcome: "INCIDENTS", incidentSummary: "Demo administrative summary of the day's incidents (synthetic).", ...extra });
  return { cst, r: await submitReport(db, cst, r.id) };
}

describe("submission", () => {
  it("1. a Constable submits a report with incidents to the Sergeant's office; reference, snapshot and notice", () => withDb(async (db) => {
    const { r } = await constableReport(db);
    expect(r.status).toBe("SUBMITTED");
    expect(r.reference).toMatch(/^DIR-\d{4}-\d{6}$/);
    expect(r.service_number).toMatch(/^SYN-/);
    expect(r.supervisor_title).toBe("Sergeant, 1 Section");
    expect(r.reporting_date).toBe(lusakaNow().date);
    expect((await recipientRow(db, r.id, "pos_mu_sgt"))).toMatchObject({ status: "PENDING", recipient_kind: "PRIMARY" });
    expect((await events(db, `dir:${r.id}:submit:%`)).map((e) => [e.template_code, e.user_id])).toEqual([["DIR_SUBMITTED", "u_mu_sgt"]]);
  }));

  it("2. one report per officer per day: a second submission for the same date is refused", () => withDb(async (db) => {
    const { cst } = await constableReport(db);
    await expect(saveReport(db, cst, { outcome: "NO_REPORTABLE_INCIDENT" })).rejects.toThrow(/already been submitted/);
  }));

  it("3. no-reportable-incident is a valid submission; content rules and screening apply", () => withDb(async (db) => {
    const cst = await actor(db, "u_mu_cst");
    await expect(saveReport(db, cst, { outcome: "INCIDENTS" })).rejects.toThrow(/incident summary/);
    await expect(saveReport(db, cst, { outcome: "NO_REPORTABLE_INCIDENT", incidentSummary: "something" })).rejects.toThrow(/no incident summary/);
    await expect(saveReport(db, cst, { outcome: "INCIDENTS", incidentSummary: "Demo patrol route change near the market" })).rejects.toThrow(/excluded class/);
    const tomorrow = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10);
    await expect(saveReport(db, cst, { outcome: "NO_REPORTABLE_INCIDENT", reportingDate: tomorrow })).rejects.toThrow(/future/);
    const r = await saveReport(db, cst, { outcome: "NO_REPORTABLE_INCIDENT" });
    expect((await submitReport(db, cst, r.id)).outcome).toBe("NO_REPORTABLE_INCIDENT");
  }));

  it("4. eligibility: liaison-only accounts and the platform owner do not submit", () => withDb(async (db) => {
    const pio = await one<{ user_id: string }>(db, "SELECT a.user_id FROM role_assignments a WHERE a.role_code = 'INTEL_OFFICER' AND a.revoked_at IS NULL LIMIT 1");
    const r = await reporterOf(db, await actor(db, pio!.user_id));
    expect(r.ok).toBe(false);
    await expect(saveReport(db, await actor(db, pio!.user_id), { outcome: "NO_REPORTABLE_INCIDENT" })).rejects.toThrow(/liaison/i);
    expect((await reporterOf(db, { ...(await actor(db, "u_mu_cst")), isPlatformOwner: true })).ok).toBe(false);
  }));
});

describe("upward workflow to the Inspector General", () => {
  it("5. the same report is acknowledged and forwarded office by office to the IG, the final destination", () => withDb(async (db) => {
    const { r } = await constableReport(db);
    for (const [i, [pos, user]] of CHAIN.entries()) {
      const a = await actor(db, user);
      const row = (await recipientRow(db, r.id, pos))!;
      expect(row.status).toBe("PENDING");
      await acknowledgeReport(db, a, row.id);
      if (i < CHAIN.length - 1) await forwardReport(db, a, row.id, "Noted, forwarded.");
      else await expect(forwardReport(db, a, row.id)).rejects.toThrow(/final destination/);
    }
    expect(await all(db, "SELECT id FROM daily_reports WHERE id = ?", r.id)).toHaveLength(1);
    expect(await all(db, "SELECT id FROM daily_report_recipients WHERE report_id = ?", r.id)).toHaveLength(CHAIN.length);
    const notices = (await events(db, `dir:${r.id}:%:u_mu_cst`)).map((e) => e.template_code);
    expect(notices).toContain("DIR_RECEIVED_HQ");
    expect(notices).toContain("DIR_RECEIVED_IG");
    expect(notices.filter((t) => t === "DIR_ACKNOWLEDGED")).toHaveLength(CHAIN.length);
    // The IG sees it in the inbox; content is visible to every receiving office.
    expect((await inbox(db, await actor(db, "u_rom"), "all")).some((x) => x.report_id === r.id)).toBe(true);
    await getReport(db, await actor(db, "u_dig"), r.id);
  }));

  it("6. return for correction and resubmission go back to the first office", () => withDb(async (db) => {
    const { cst, r } = await constableReport(db);
    const sgt = await actor(db, "u_mu_sgt");
    const row = (await recipientRow(db, r.id, "pos_mu_sgt"))!;
    await expect(returnReport(db, sgt, row.id, "Please add the time of the incident.")).rejects.toThrow(/Acknowledge/);
    await acknowledgeReport(db, sgt, row.id);
    await commentOnReport(db, sgt, row.id, "Seen.");
    await returnReport(db, sgt, row.id, "Please add the time of the incident.");
    expect((await getReport(db, cst, r.id)).status).toBe("RETURNED");
    expect((await events(db, `dir:${r.id}:return:%`))[0].template_code).toBe("DIR_RETURNED");
    await saveReport(db, cst, { outcome: "INCIDENTS", incidentSummary: "Demo administrative summary with the time added (synthetic)." });
    await submitReport(db, cst, r.id);
    expect((await recipientRow(db, r.id, "pos_mu_sgt"))!.status).toBe("PENDING");
    expect((await events(db, `dir:${r.id}:resubmit:%`))[0].template_code).toBe("DIR_RESUBMITTED");
  }));

  it("7. escalation (urgent) and the decision that completes the cycle", () => withDb(async (db) => {
    const { r } = await constableReport(db);
    const sgt = await actor(db, "u_mu_sgt");
    const row = (await recipientRow(db, r.id, "pos_mu_sgt"))!;
    await acknowledgeReport(db, sgt, row.id);
    await expect(escalateReport(db, sgt, row.id, "", true)).rejects.toThrow(/why/);
    await escalateReport(db, sgt, row.id, "Needs the Inspector's attention today.", true);
    const up = (await recipientRow(db, r.id, "pos_mu_insp"))!;
    expect(up.recipient_kind).toBe("ESCALATED");
    expect((await getReport(db, sgt, r.id)).priority).toBe("URGENT");
    expect((await events(db, `dir:${r.id}:escalate:%`))[0].template_code).toBe("DIR_URGENT");
    const insp = await actor(db, "u_mu_sec");
    await acknowledgeReport(db, insp, up.id);
    await closeReport(db, insp, up.id, "Matter noted; no further action required.");
    expect((await getReport(db, insp, r.id)).status).toBe("CLOSED");
    expect((await events(db, `dir:${r.id}:completed:%`))[0].template_code).toBe("DIR_COMPLETED");
  }));
});

describe("authorisation", () => {
  it("8. only the receiving office acts; others cannot see or act on the report", () => withDb(async (db) => {
    const { r } = await constableReport(db);
    const row = (await recipientRow(db, r.id, "pos_mu_sgt"))!;
    // The Platoon Commander has not received it yet: no visibility, no action.
    await expect(getReport(db, await actor(db, "u_mu_plt"), r.id)).rejects.toThrow(/not found|scope/i);
    await expect(acknowledgeReport(db, await actor(db, "u_mu_plt"), row.id)).rejects.toThrow(/not found|scope/i);
    // An officer elsewhere cannot see it either; a technical administrator neither.
    await expect(getReport(db, await actor(db, "u_lsk_cmd"), r.id)).rejects.toThrow(/not found|scope/i);
    await expect(getReport(db, await actor(db, "u_mu_tech"), r.id)).rejects.toThrow(/not found|scope/i);
    // The reporter cannot act as the receiving office.
    await expect(acknowledgeReport(db, await actor(db, "u_mu_cst"), row.id)).rejects.toThrow(/not authorised|receiving office/i);
    expect(await all(db, "SELECT id FROM audit_events WHERE action = 'dir.view' AND outcome = 'DENIED'")).not.toHaveLength(0);
  }));

  it("9. a parallel recipient comments but cannot return or forward", () => withDb(async (db) => {
    // The Area Commander reports to Staff II with parallel recipients: make the Area Commander the reporter.
    const area = await actor(db, "u_mu_acoy");
    const r = await submitReport(db, area, (await saveReport(db, area, { outcome: "NO_REPORTABLE_INCIDENT" })).id);
    const d = await reportDetail(db, area, r.id);
    const parallel = d.recipients.find((x) => x.recipient_kind === "PARALLEL");
    expect(parallel).toBeTruthy();
    const holder = (await one<{ user_id: string }>(db, "SELECT user_id FROM position_appointments WHERE position_id = ? AND ended_at IS NULL", parallel!.position_id))!.user_id;
    const p = await actor(db, holder);
    await acknowledgeReport(db, p, parallel!.id);
    await commentOnReport(db, p, parallel!.id, "Noted for the District.");
    await expect(returnReport(db, p, parallel!.id, "Correct it please")).rejects.toThrow(/parallel/i);
    await expect(forwardReport(db, p, parallel!.id)).rejects.toThrow(/parallel/i);
  }));

  it("10. an officer without an office reports to the unit's head office, or to the configured receiving office", () => withDb(async (db) => {
    const qm = await actor(db, "u_asset"); // Quartermaster at Lusaka Division, no office
    expect(await all(db, "SELECT id FROM position_appointments WHERE user_id = 'u_asset' AND ended_at IS NULL")).toHaveLength(0);
    // Default: the head office of the nearest unit with offices (the Divisional Commander, Lusaka).
    const r1 = await saveReport(db, qm, { outcome: "NO_REPORTABLE_INCIDENT" });
    const sub = await submitReport(db, qm, r1.id);
    expect((await recipientRow(db, sub.id, "pos_lsk_cmd"))!.recipient_kind).toBe("PRIMARY");
    // A configured receiving office takes precedence (command structure administration only).
    await expect(setReceivingOffice(db, qm, "org_lsk", "pos_lsk_s1")).rejects.toThrow(/not authorised/);
    await expect(setReceivingOffice(db, await actor(db, "u_hqc"), "org_lsk", "pos_mu_cmd")).rejects.toThrow(/belong to the unit/);
    await setReceivingOffice(db, await actor(db, "u_hqc"), "org_lsk", "pos_lsk_s1", "Staff I receives Division staff reports (synthetic).");
    const yesterday = new Date(Date.parse(`${lusakaNow().date}T00:00:00Z`) - 86400_000).toISOString().slice(0, 10);
    const r2 = await submitReport(db, qm, (await saveReport(db, qm, { outcome: "NO_REPORTABLE_INCIDENT", reportingDate: yesterday })).id);
    expect((await recipientRow(db, r2.id, "pos_lsk_s1"))!.recipient_kind).toBe("PRIMARY");
  }));
});

describe("accountability and reminders", () => {
  it("11. coverage: the Sergeant sees the Constable by name; higher offices see counts; exemptions", () => withDb(async (db) => {
    const sgt = await actor(db, "u_mu_sgt");
    let c = await coverage(db, sgt, "pos_mu_sgt");
    const me = c.direct.find((x) => x.user_id === "u_mu_cst")!;
    expect(me.state).toBe("OUTSTANDING");
    await recordExemption(db, sgt, { positionId: "pos_mu_sgt", personnelId: me.personnel_id, dateFrom: c.date, dateTo: c.date, category: "LEAVE", explanation: "Approved annual leave (synthetic)." });
    c = await coverage(db, sgt, "pos_mu_sgt");
    expect(c.direct.find((x) => x.user_id === "u_mu_cst")!.state).toBe("EXEMPT");
    // The Platoon Commander covers the platoon: counts include the Constable, but not as a direct reporter.
    const plt = await coverage(db, await actor(db, "u_mu_plt"), "pos_mu_plt");
    expect(plt.direct.some((x) => x.user_id === "u_mu_cst")).toBe(false);
    expect(plt.totals.expected).toBeGreaterThan(0);
    // An officer not reporting to this office cannot be exempted by it.
    await expect(recordExemption(db, await actor(db, "u_mu_plt"), { positionId: "pos_mu_plt", personnelId: me.personnel_id, dateFrom: c.date, dateTo: c.date, category: "OTHER", explanation: "Not mine to record." })).rejects.toThrow(/reports to/);
  }));

  it("12. the IG has the Service-level view; DIG Administration has none", () => withDb(async (db) => {
    const ig = await coverageOffices(db, await actor(db, "u_rom"));
    expect(ig.find((o) => o.positionId === "pos_ig")!.national).toBe(true);
    const digAdm = await one<{ user_id: string }>(db, "SELECT a.user_id FROM position_appointments a JOIN command_positions p ON p.id = a.position_id WHERE p.position_type = 'DIG_ADMINISTRATION' AND a.ended_at IS NULL");
    if (digAdm) expect((await coverageOffices(db, await actor(db, digAdm.user_id))).some((o) => o.national)).toBe(false);
    const c = await coverage(db, await actor(db, "u_rom"), "pos_ig");
    expect(c.totals.expected).toBeGreaterThan(c.direct.length);
  }));

  it("13. deadline reminders: none while unconfigured; due and overdue notices once each", () => withDb(async (db) => {
    expect(await runDeadlineReminders(db)).toBe(0);
    await run(db, "UPDATE app_settings SET value = '08:00' WHERE `key` = 'dir.deadline_time'");
    // 07:30 in Lusaka (UTC+2) = 05:30 UTC.
    setClock(() => new Date("2026-12-01T05:30:00.000Z"));
    expect(await runDeadlineReminders(db)).toBeGreaterThan(0);
    expect((await events(db, "dir-due:2026-12-01:before:u_mu_cst"))).toHaveLength(1);
    expect(await runDeadlineReminders(db)).toBe(0); // idempotent
    // 09:30 Lusaka: late reminder to the officer, and the Sergeant's office learns of outstanding reports.
    setClock(() => new Date("2026-12-01T07:30:00.000Z"));
    await runDeadlineReminders(db);
    expect(await events(db, "dir-due:2026-12-01:late:u_mu_cst")).toHaveLength(1);
    expect((await events(db, "dir-overdue:2026-12-01:pos_mu_sgt:u_mu_sgt"))[0].template_code).toBe("DIR_OVERDUE");
  }));

  it("14. acknowledgement reminders after the configured hours", () => withDb(async (db) => {
    const { r } = await constableReport(db);
    setClock(() => new Date(Date.now() + 25 * 3600_000));
    expect(await runAcknowledgementReminders(db)).toBeGreaterThan(0);
    expect((await events(db, `dir-ackrem:%:u_mu_sgt`))[0].template_code).toBe("DIR_REVIEW_PENDING");
    void r;
  }));
});
