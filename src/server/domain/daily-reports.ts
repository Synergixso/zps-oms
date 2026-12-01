/**
 * Daily Incident Report (DIR) — daily reporting from the grassroots to the Inspector General (DEC-108).
 *
 * What it is: a daily administrative report by a serving officer to the immediate supervisory office, forwarded upward
 * through the authorised command hierarchy. The Inspector General of Police is the final destination: the IG's office
 * has no superior (enforced by the command structure) and forwarding from it is refused, so no report can leave the
 * Police command structure.
 *
 * Who reports: an active account linked to a SERVING personnel record. Excluded: the platform owner (not an officer)
 * and accounts whose only roles are the Police Intelligence Officer liaison roles, which may hold no free-text content
 * (DEC-073).
 *
 * Where a report goes (never by rank alone — DEC-074):
 *  1. An officer who holds an office (including the appointment-only Constable, Sergeant and Inspector offices) reports
 *     to that office's designated recipients: the primary reporting/command superior(s) plus parallel recipients.
 *  2. An officer who holds no office reports to the receiving office configured for the nearest unit in his or her
 *     unit's line (`dir_receivers`), or else to the head office(s) of the nearest unit that has offices (an office whose
 *     own superior is outside that unit).
 * One record per officer per reporting date; one acknowledgement row per receiving office. Each receiving office
 * acknowledges, may comment, and then returns it for correction (primary line only), forwards it to its own primary
 * superior, escalates it (optionally as urgent), or records the decision that closes the reporting cycle.
 *
 * Accountability: receiving offices see who is expected to report, who has reported, and what is outstanding or
 * explained (exemptions). Names are shown only to the office an officer reports to; higher offices see counts per
 * unit. A missing report is "outstanding", never misconduct. The submission deadline is configurable and empty until
 * the Service confirms it (no reminders while empty). Time zone: Africa/Lusaka.
 *
 * Content is administrative: free text is screened against excluded classes of information (screen()), and email/SMS
 * never carry it (templates name the reference only).
 */
import { z } from "zod";
import type { DB } from "../db/connection";
import { all, one, run, tx } from "../db/connection";
import { audit } from "./audit";
import { addDays, conflict, forbidden, invalid, newId, nextReference, notFound, now, nowIso } from "./core";
import { type Actor, hasPermission, requirePermission } from "./policy";
import { authorityFor, designatedRecipients, holdersOf, officesHeld, screen, type CommandAction, type Held } from "./command";
import { LIAISON_ROLES } from "./liaison";
import { raise } from "./notifications";
import { CLASSIFICATIONS, channelPolicy, estimateDelivery, smsMaxParts, smsRequiresVerifiedPhone, sendDirMessage, type Classification, type DeliveryEstimate, type MessageKind, type Sender } from "./dir-delivery";

// ── Time (Africa/Lusaka) ──────────────────────────────────────────────────────────────────────────────────────────

const LUSAKA = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lusaka", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** The current date (YYYY-MM-DD) and minute of the day in Africa/Lusaka. */
export function lusakaNow(at: Date = now()) {
  const p = Object.fromEntries(LUSAKA.formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

export const OUTCOME = { INCIDENTS: "Incidents reported", NO_REPORTABLE_INCIDENT: "No reportable incident" } as const;
export const DIR_STATUS: Record<string, string> = { DRAFT: "Draft", SUBMITTED: "Submitted", RETURNED: "Returned for correction", CLOSED: "Reporting cycle completed" };
export const DIR_RECIPIENT_STATUS: Record<string, string> = { PENDING: "Awaiting acknowledgement", ACKNOWLEDGED: "Acknowledged", RETURNED: "Returned", FORWARDED: "Forwarded upward", CLOSED: "Decision recorded" };
export const EXEMPTION_CATEGORY = { LEAVE: "Leave", APPROVED_ABSENCE: "Approved absence", TRANSFER: "Transfer", DEPLOYMENT: "Deployment arrangement", OTHER: "Other authorised reason" } as const;
/** Offices at Service Headquarters with the Service-level coverage view (the Operations reporting line to the IG). */
export const NATIONAL_COVERAGE_TYPES = ["IG", "DIG_OPERATIONS", "COMMISSIONER_OPS", "DEPUTY_COMMISSIONER_OPS"];

async function settingNumber(db: DB, key: string, fallback: number) {
  const n = Number((await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = ?", key))?.value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}
/** The configured deadline as minutes of the day, or null when not configured. */
export async function deadlineMinutes(db: DB): Promise<number | null> {
  const v = ((await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = 'dir.deadline_time'"))?.value ?? "").trim();
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// ── Eligibility and recipients ────────────────────────────────────────────────────────────────────────────────────

export interface Reporter { personnelId: string; homeUnitId: string; tenantId: string; serviceNumber: string; rankName: string; fullName: string }

/** Whether the actor may submit DIRs, and why not. */
export async function reporterOf(db: DB, actor: Actor): Promise<{ ok: true; reporter: Reporter } | { ok: false; reason: string }> {
  if (actor.isPlatformOwner) return { ok: false, reason: "The platform owner is not a Police officer and does not submit Daily Incident Reports." };
  const roles = actor.assignments.map((a) => a.roleCode);
  if (roles.length && roles.every((r) => LIAISON_ROLES.includes(r))) return { ok: false, reason: "Police Intelligence Officer liaison accounts hold administrative metadata only and do not submit Daily Incident Reports (DEC-073)." };
  const p = await one<Reporter & { status: string }>(db, `SELECT p.id AS personnelId, p.home_unit_id AS homeUnitId, p.tenant_id AS tenantId, p.service_number AS serviceNumber, r.name AS rankName,
      CONCAT(p.surname, ', ', p.first_names) AS fullName, p.employment_status AS status
      FROM users u JOIN personnel_records p ON p.id = u.personnel_id JOIN ranks r ON r.code = p.rank_code WHERE u.id = ?`, actor.userId);
  if (!p) return { ok: false, reason: "Your account is not linked to an officer record." };
  if (p.status !== "SERVING") return { ok: false, reason: "Only serving officers submit Daily Incident Reports." };
  const { status: _s, ...reporter } = p;
  void _s;
  return { ok: true, reporter };
}

export interface Routing { reporterPositionId: string | null; appointment: string; via: "OFFICE" | "CONFIGURED" | "UNIT_HEAD"; primary: Array<{ positionId: string; relationshipId: string | null; title: string }>; parallel: Array<{ positionId: string; relationshipId: string | null; title: string }> }

const title = async (db: DB, positionId: string) => (await one<{ title: string }>(db, "SELECT title FROM command_positions WHERE id = ?", positionId))?.title ?? positionId;

/** Head offices of a unit: active offices whose primary superior is not another office of the same unit. */
async function unitHeads(db: DB, unitId: string): Promise<string[]> {
  const t = nowIso();
  return (await all<{ id: string }>(db, `SELECT p.id FROM command_positions p WHERE p.org_unit_id = ? AND p.status = 'ACTIVE'
      AND NOT EXISTS (SELECT 1 FROM reporting_relationships r JOIN command_positions s ON s.id = r.superior_position_id
                       WHERE r.subordinate_position_id = p.id AND r.relationship_type IN ('PRIMARY_COMMAND','PRIMARY_REPORTING') AND r.ended_at IS NULL
                         AND r.valid_from <= ? AND (r.valid_to IS NULL OR r.valid_to > ?) AND s.org_unit_id = p.org_unit_id)
      ORDER BY p.id`, unitId, t, t)).map((r) => r.id);
}

/** The receiving office(s) for an officer who holds no office: configured receiver, else nearest unit heads. */
export async function receivingOfficesForUnit(db: DB, unitId: string): Promise<{ via: "CONFIGURED" | "UNIT_HEAD"; positions: string[] } | null> {
  const line = await all<{ id: string }>(db, "SELECT ancestor_id AS id FROM org_unit_closure WHERE descendant_id = ? ORDER BY depth", unitId);
  for (const { id } of line) {
    const configured = await one<{ position_id: string }>(db, "SELECT r.position_id FROM dir_receivers r JOIN command_positions p ON p.id = r.position_id AND p.status = 'ACTIVE' WHERE r.org_unit_id = ?", id);
    if (configured) return { via: "CONFIGURED", positions: [configured.position_id] };
    const heads = await unitHeads(db, id);
    if (heads.length) return { via: "UNIT_HEAD", positions: heads };
  }
  return null;
}

/** Where the actor's report goes. The actor's own reporting office is chosen substantive-first. */
export async function routingFor(db: DB, actor: Actor, reporter: Reporter): Promise<Routing | null> {
  const held = (await officesHeld(db, actor)).filter((h) => h.actions.includes("SUBMIT_REPORT"));
  const own: Held | undefined = held.find((h) => h.authority === "SUBSTANTIVE") ?? held[0];
  if (own) {
    const { primary, parallel } = await designatedRecipients(db, own.positionId);
    if (!primary.length) return null; // the IG: no superior, no DIR to submit
    const map = async (list: typeof primary) => Promise.all(list.map(async (r) => ({ positionId: r.superior_position_id, relationshipId: r.id, title: await title(db, r.superior_position_id) })));
    return { reporterPositionId: own.positionId, appointment: own.title, via: "OFFICE", primary: await map(primary), parallel: await map(parallel) };
  }
  const r = await receivingOfficesForUnit(db, reporter.homeUnitId);
  if (!r) return null;
  const appointment = (await one<{ position_title: string }>(db, "SELECT position_title FROM users WHERE id = ?", actor.userId))?.position_title ?? "";
  return { reporterPositionId: null, appointment, via: r.via, primary: await Promise.all(r.positions.map(async (p) => ({ positionId: p, relationshipId: null, title: await title(db, p) }))), parallel: [] };
}

// ── Reports ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface DailyReport {
  id: string; reference: string; reporter_user_id: string; reporter_name: string; reporter_personnel_id: string; reporter_position_id: string | null; origin_unit_id: string; origin_name: string;
  reporting_date: string; outcome: keyof typeof OUTCOME; classification: Classification; incident_summary: string | null; matters_attention: string | null; supervisory_action: string | null; supporting_refs: string | null;
  priority: "ROUTINE" | "URGENT"; status: string; service_number: string | null; rank_name: string | null; appointment: string | null; supervisor_title: string | null;
  submissions: number; version: number; submitted_at: string | null; created_at: string; updated_at: string;
}
const SELECT = `SELECT d.*, u.display_name AS reporter_name, o.name AS origin_name FROM daily_reports d JOIN users u ON u.id = d.reporter_user_id JOIN org_units o ON o.id = d.origin_unit_id`;

const text = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);
export const reportSchema = z.object({
  reportingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Reporting date: YYYY-MM-DD").optional(),
  outcome: z.enum(["INCIDENTS", "NO_REPORTABLE_INCIDENT"]),
  /** Decides, through the channel policy, whether the report may leave ZPS-OMS by email or SMS (DEC-111). */
  classification: z.enum(CLASSIFICATIONS as [Classification, ...Classification[]], { message: "Select the classification of the report." }).default("RESTRICTED"),
  incidentSummary: text(3000), mattersAttention: text(1500), supervisoryAction: text(1500),
  supportingRefs: text(200).refine((v) => v === undefined || /^[A-Za-z0-9/.\-, ]+$/.test(v), { message: "Supporting references: reference numbers only, separated by commas." }),
});

async function event(db: DB, reportId: string, action: string, actor: { userId: string | null; positionId: string | null; authority: string | null }, recipientId?: string | null, note?: string | null) {
  const seq = Number((await one<{ n: number }>(db, "SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM daily_report_events WHERE report_id = ?", reportId))?.n ?? 1);
  await run(db, "INSERT INTO daily_report_events (id, report_id, recipient_id, seq, action, actor_user_id, actor_position_id, authority, note, at) VALUES (?,?,?,?,?,?,?,?,?,?)",
    newId("dre"), reportId, recipientId ?? null, seq, action, actor.userId, actor.positionId, actor.authority, note ?? null, nowIso());
}

/** Optimistic-concurrency update: refuses when someone else changed the report meanwhile. */
async function guarded(db: DB, sql: string, ...p: unknown[]) {
  if (!(await run(db, sql, ...p)).changes) throw conflict("The report was changed by someone else. Reload and try again.");
}

function validateContent(d: z.infer<typeof reportSchema>) {
  screen(d.incidentSummary, d.mattersAttention, d.supervisoryAction, d.supportingRefs);
  if (d.outcome === "INCIDENTS" && (!d.incidentSummary || d.incidentSummary.length < 10)) throw invalid("Enter the daily incident summary (administrative summary only).");
  if (d.outcome === "NO_REPORTABLE_INCIDENT" && d.incidentSummary) throw invalid("A no-reportable-incident report has no incident summary. Choose \"Incidents reported\" or clear the summary.");
}

/**
 * Creates the actor's report for a date, or updates it while it is a draft or returned for correction. One report per
 * officer per date. The date may be today (Lusaka) or up to `dir.backdate_days` earlier, never in the future.
 */
export async function saveReport(db: DB, actor: Actor, input: z.input<typeof reportSchema>): Promise<DailyReport> {
  const elig = await reporterOf(db, actor);
  if (!elig.ok) throw forbidden(elig.reason);
  const d = reportSchema.parse(input);
  validateContent(d);
  const lus = lusakaNow();
  const date = d.reportingDate ?? lus.date;
  if (date > lus.date) throw invalid("The reporting date cannot be in the future.");
  const back = await settingNumber(db, "dir.backdate_days", 7);
  if (date < addDays(lus.date, -back)) throw invalid(`A report can be submitted at most ${back} days late.`);
  const existing = await one<{ id: string; status: string; version: number }>(db, "SELECT id, status, version FROM daily_reports WHERE reporter_user_id = ? AND reporting_date = ?", actor.userId, date);
  const t = nowIso();
  if (existing) {
    if (existing.status !== "DRAFT" && existing.status !== "RETURNED") throw conflict("Your report for this date has already been submitted.");
    await guarded(db, `UPDATE daily_reports SET outcome = ?, classification = ?, incident_summary = ?, matters_attention = ?, supervisory_action = ?, supporting_refs = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?`,
      d.outcome, d.classification, d.incidentSummary ?? null, d.mattersAttention ?? null, d.supervisoryAction ?? null, d.supportingRefs ?? null, t, existing.id, existing.version);
    await audit(db, { actorId: actor.userId, action: "dir.update", category: "BUSINESS", entityType: "daily_report", entityId: existing.id });
    return getReport(db, actor, existing.id);
  }
  const id = newId("dyr");
  await tx(db, async (c) => {
    const reference = await nextReference(c, "DIR", "daily_reports");
    await run(c, `INSERT INTO daily_reports (id, tenant_id, reference, reporter_user_id, reporter_personnel_id, origin_unit_id, reporting_date, outcome, classification, incident_summary, matters_attention, supervisory_action, supporting_refs, created_at, updated_at)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, elig.reporter.tenantId, reference, actor.userId, elig.reporter.personnelId, elig.reporter.homeUnitId, date, d.outcome, d.classification,
      d.incidentSummary ?? null, d.mattersAttention ?? null, d.supervisoryAction ?? null, d.supportingRefs ?? null, t, t);
    await event(c, id, "CREATE", { userId: actor.userId, positionId: null, authority: null });
    await audit(c, { actorId: actor.userId, action: "dir.create", category: "BUSINESS", entityType: "daily_report", entityId: id, orgUnitId: elig.reporter.homeUnitId, details: { reference, date, outcome: d.outcome, classification: d.classification } });
  });
  return getReport(db, actor, id);
}

/** The sender of a DIR send, as the message names them: the reporting officer, or the forwarding office. */
async function senderOf(db: DB, userId: string, designation: string): Promise<Sender> {
  const name = (await one<{ display_name: string }>(db, "SELECT display_name FROM users WHERE id = ?", userId))?.display_name ?? userId;
  return { userId, name, designation: designation || "Reporting officer" };
}
async function notifyReporter(db: DB, r: DailyReport, template: string, keySuffix: string, sender?: string) {
  await raise(db, { template, data: { reference: r.reference, reportingDate: r.reporting_date, senderDesignation: sender },
    eventKey: `dir:${r.id}:${keySuffix}:${r.reporter_user_id}`, userId: r.reporter_user_id, link: `/app/dir/${r.id}`, category: "DAILY_REPORT", sourceType: "daily_report", sourceId: r.id });
}
/** Receipt notices to the reporter when the report reaches Service Headquarters or the IG's office. */
async function receiptNotices(db: DB, r: DailyReport, positionId: string) {
  const p = await one<{ position_type: string; unit_type: string }>(db, "SELECT p.position_type, o.unit_type FROM command_positions p JOIN org_units o ON o.id = p.org_unit_id WHERE p.id = ?", positionId);
  if (!p) return;
  if (p.position_type === "IG") await notifyReporter(db, r, "DIR_RECEIVED_IG", "received-ig");
  else if (p.unit_type === "SERVICE_HQ" || p.unit_type === "HQ_OFFICE") await notifyReporter(db, r, "DIR_RECEIVED_HQ", "received-hq");
}

/** Submits (or resubmits after correction) to the resolved receiving offices: one report, one row per office. */
export async function submitReport(db: DB, actor: Actor, id: string, opts: { confirmedCredits?: number } = {}): Promise<DailyReport> {
  const r = await getReport(db, actor, id);
  if (r.reporter_user_id !== actor.userId) throw forbidden("Only the reporting officer submits a report.");
  if (r.status !== "DRAFT" && r.status !== "RETURNED") throw conflict("Only a draft or a returned report can be submitted.");
  const elig = await reporterOf(db, actor);
  if (!elig.ok) throw forbidden(elig.reason);
  const routing = await routingFor(db, actor, elig.reporter);
  if (!routing || !routing.primary.length) throw invalid("No receiving office can be determined for your report. Ask for the Daily Incident Report receiving office of your unit to be configured.");
  const resubmit = r.status === "RETURNED";
  // SMS costs credits: when the report would go by SMS, the sender must have seen and confirmed the estimate (DEC-111).
  const est = await estimateFor(db, actor, r, elig.reporter, routing);
  if (est.sms.credits > 0 && opts.confirmedCredits !== est.sms.credits)
    throw invalid(`This report will go by SMS to ${est.sms.recipients} recipient${est.sms.recipients === 1 ? "" : "s"} in ${est.sms.parts} part${est.sms.parts === 1 ? "" : "s"} each: about ${est.sms.credits} SMS credit${est.sms.credits === 1 ? "" : "s"}. Review the delivery estimate and confirm it.`);
  const t = nowIso();
  await tx(db, async (c) => {
    await guarded(c, `UPDATE daily_reports SET status = 'SUBMITTED', submissions = submissions + 1, submitted_at = ?, reporter_position_id = ?, service_number = ?, rank_name = ?, appointment = ?, supervisor_title = ?,
                       version = version + 1, updated_at = ? WHERE id = ? AND version = ?`, t, routing.reporterPositionId, elig.reporter.serviceNumber, elig.reporter.rankName, routing.appointment.slice(0, 200) || null,
      routing.primary.map((p) => p.title).join("; ").slice(0, 200), t, id, r.version);
    if (resubmit) {
      // The corrected report starts again at the first receiving offices; offices further up see it when it is forwarded again.
      await run(c, "UPDATE daily_report_recipients SET status = 'PENDING', acknowledged_at = NULL, acknowledged_by = NULL, decided_at = NULL, decided_by = NULL, decision_note = NULL, updated_at = ? WHERE report_id = ? AND recipient_kind IN ('PRIMARY','PARALLEL')", t, id);
      await run(c, "UPDATE daily_report_recipients SET status = 'CLOSED', decision_note = COALESCE(decision_note, 'Superseded by the corrected submission.'), updated_at = ? WHERE report_id = ? AND recipient_kind IN ('FORWARDED','ESCALATED') AND status IN ('PENDING','ACKNOWLEDGED')", t, id);
    }
    for (const [list, kind] of [[routing.primary, "PRIMARY"], [routing.parallel, "PARALLEL"]] as const) for (const p of list) {
      if (await one(c, "SELECT id FROM daily_report_recipients WHERE report_id = ? AND position_id = ?", id, p.positionId)) continue;
      await run(c, "INSERT INTO daily_report_recipients (id, report_id, position_id, relationship_id, recipient_kind, created_at, updated_at) VALUES (?,?,?,?,?,?,?)", newId("drr"), id, p.positionId, p.relationshipId, kind, t, t);
    }
    await event(c, id, resubmit ? "RESUBMIT" : "SUBMIT", { userId: actor.userId, positionId: routing.reporterPositionId, authority: null }, null, `via ${routing.via}`);
    await audit(c, { actorId: actor.userId, action: resubmit ? "dir.resubmit" : "dir.submit", category: "BUSINESS", entityType: "daily_report", entityId: id, orgUnitId: r.origin_unit_id,
      details: { reference: r.reference, via: routing.via, primary: routing.primary.map((p) => p.positionId), parallel: routing.parallel.map((p) => p.positionId) } });
    const fresh = (await one<DailyReport>(c, `${SELECT} WHERE d.id = ?`, id))!;
    if (!resubmit) await notifyReporter(c, fresh, "DIR_SUBMISSION_CONFIRMED", `submitted:${fresh.submissions}`);
    const offices = [...routing.primary, ...routing.parallel].map((p) => p.positionId);
    await sendDirMessage(c, { reportId: id, report: fresh, kind: resubmit ? "RESUBMIT" : "SUBMIT", template: resubmit ? "DIR_RESUBMITTED" : "DIR_SUBMITTED",
      sender: await senderOf(c, actor.userId, fresh.appointment ?? ""), positionIds: offices, keySuffix: `${resubmit ? "resubmit" : "submit"}:${fresh.submissions}` });
    for (const p of offices) await receiptNotices(c, fresh, p);
  });
  return getReport(db, actor, id);
}

async function estimateFor(db: DB, actor: Actor, r: DailyReport, reporter: Reporter, routing: Routing): Promise<DeliveryEstimate> {
  return estimateDelivery(db, { ...r, appointment: routing.appointment.slice(0, 200) || null, rank_name: reporter.rankName }, r.status === "RETURNED" ? "RESUBMIT" : "SUBMIT",
    await senderOf(db, actor.userId, routing.appointment.slice(0, 200)), [...routing.primary, ...routing.parallel].map((p) => p.positionId));
}
/**
 * Delivery estimate before submission (DEC-111): the exact message, SMS parts and credits, and each recipient's
 * channels. For the reporting officer, while the report is a draft or returned; otherwise null.
 */
export async function submissionEstimate(db: DB, actor: Actor, id: string): Promise<DeliveryEstimate | null> {
  const r = await getReport(db, actor, id);
  if (r.reporter_user_id !== actor.userId || (r.status !== "DRAFT" && r.status !== "RETURNED")) return null;
  const elig = await reporterOf(db, actor);
  if (!elig.ok) return null;
  const routing = await routingFor(db, actor, elig.reporter);
  return routing && routing.primary.length ? estimateFor(db, actor, r, elig.reporter, routing) : null;
}

/** Visibility: the reporting officer, and holders of an office that has received the report. Others get not-found. */
export async function getReport(db: DB, actor: Actor, id: string): Promise<DailyReport> {
  const r = await one<DailyReport>(db, `${SELECT} WHERE d.id = ?`, id);
  if (r && r.reporter_user_id === actor.userId) return r;
  const held = (await officesHeld(db, actor)).map((h) => h.positionId);
  const visible = r && r.status !== "DRAFT" && held.length > 0
    && Boolean(await one(db, `SELECT id FROM daily_report_recipients WHERE report_id = ? AND position_id IN (${held.map(() => "?").join(",")})`, id, ...held));
  if (!visible) {
    await audit(db, { actorId: actor.userId, action: "dir.view", outcome: "DENIED", category: "SECURITY", entityType: "daily_report", entityId: id });
    throw notFound();
  }
  return r!;
}

export interface RecipientRow { id: string; position_id: string; title: string; unit: string; recipient_kind: string; status: string; acknowledged_at: string | null; ack_name: string | null; decided_at: string | null; decided_name: string | null; decision_note: string | null; forwarded_from_id: string | null; created_at: string }
export async function reportDetail(db: DB, actor: Actor, id: string) {
  const report = await getReport(db, actor, id);
  const recipients = await all<RecipientRow>(db, `SELECT rc.id, rc.position_id, p.title, o.name AS unit, rc.recipient_kind, rc.status, rc.acknowledged_at, ua.display_name AS ack_name, rc.decided_at, ud.display_name AS decided_name,
      rc.decision_note, rc.forwarded_from_id, rc.created_at FROM daily_report_recipients rc JOIN command_positions p ON p.id = rc.position_id JOIN org_units o ON o.id = p.org_unit_id
      LEFT JOIN users ua ON ua.id = rc.acknowledged_by LEFT JOIN users ud ON ud.id = rc.decided_by WHERE rc.report_id = ? ORDER BY rc.created_at, rc.id`, id);
  const events = await all<{ seq: number; action: string; actor_name: string | null; position_title: string | null; authority: string | null; note: string | null; at: string }>(db,
    `SELECT e.seq, e.action, u.display_name AS actor_name, p.title AS position_title, e.authority, e.note, e.at FROM daily_report_events e LEFT JOIN users u ON u.id = e.actor_user_id
      LEFT JOIN command_positions p ON p.id = e.actor_position_id WHERE e.report_id = ? ORDER BY e.seq`, id);
  const held = await officesHeld(db, actor);
  const mine = recipients.filter((rc) => held.some((h) => h.positionId === rc.position_id));
  return { report, recipients, events, mine };
}

// ── Recipient actions ─────────────────────────────────────────────────────────────────────────────────────────────

async function recipientFor(db: DB, actor: Actor, recipientId: string, action: CommandAction) {
  const rc = await one<{ id: string; report_id: string; position_id: string; recipient_kind: string; status: string; title: string; position_type: string }>(db,
    "SELECT rc.id, rc.report_id, rc.position_id, rc.recipient_kind, rc.status, p.title, p.position_type FROM daily_report_recipients rc JOIN command_positions p ON p.id = rc.position_id WHERE rc.id = ?", recipientId);
  if (!rc) throw notFound();
  const r = await getReport(db, actor, rc.report_id);
  const auth = await authorityFor(db, actor, rc.position_id, action);
  if (!auth) {
    await audit(db, { actorId: actor.userId, action: `dir.${action.toLowerCase()}`, outcome: "DENIED", category: "SECURITY", entityType: "daily_report", entityId: rc.report_id, details: { position: rc.position_id } });
    throw forbidden("You do not hold this receiving office with authority for this action.");
  }
  if (r.status !== "SUBMITTED") throw conflict(r.status === "CLOSED" ? "The reporting cycle of this report is complete." : "The report is not currently submitted.");
  return { rc, r, auth };
}

export async function acknowledgeReport(db: DB, actor: Actor, recipientId: string) {
  const { rc, r, auth } = await recipientFor(db, actor, recipientId, "ACKNOWLEDGE");
  if (rc.status !== "PENDING") throw conflict("This office has already acknowledged the report.");
  await tx(db, async (c) => {
    await guarded(c, "UPDATE daily_report_recipients SET status = 'ACKNOWLEDGED', acknowledged_at = ?, acknowledged_by = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'", nowIso(), actor.userId, nowIso(), rc.id);
    await event(c, r.id, "ACKNOWLEDGE", { userId: actor.userId, positionId: rc.position_id, authority: auth.authority }, rc.id);
    await audit(c, { actorId: actor.userId, action: "dir.acknowledge", category: "BUSINESS", entityType: "daily_report", entityId: r.id, details: { reference: r.reference, office: rc.position_id, authority: auth.authority } });
    await notifyReporter(c, r, "DIR_ACKNOWLEDGED", `ack:${rc.position_id}:${r.submissions}`, rc.title);
  });
  return getReport(db, actor, r.id);
}

export async function commentOnReport(db: DB, actor: Actor, recipientId: string, note: string) {
  const { rc, r, auth } = await recipientFor(db, actor, recipientId, "REVIEW_REPORT");
  if (rc.status === "PENDING") throw conflict("Acknowledge receipt before commenting.");
  const n = note.trim();
  if (n.length < 3 || n.length > 1000) throw invalid("Enter a comment of 3 to 1,000 characters.");
  screen(n);
  await event(db, r.id, "COMMENT", { userId: actor.userId, positionId: rc.position_id, authority: auth.authority }, rc.id, n);
  await audit(db, { actorId: actor.userId, action: "dir.comment", category: "BUSINESS", entityType: "daily_report", entityId: r.id, details: { reference: r.reference, office: rc.position_id } });
}

/** Returns the report to the officer for correction (primary, forwarded or escalated line only; not a parallel recipient). */
export async function returnReport(db: DB, actor: Actor, recipientId: string, note: string) {
  const { rc, r, auth } = await recipientFor(db, actor, recipientId, "REVIEW_REPORT");
  if (rc.recipient_kind === "PARALLEL") throw forbidden("A parallel recipient records comments; only the reporting line returns a report for correction.");
  if (rc.status !== "ACKNOWLEDGED") throw conflict(rc.status === "PENDING" ? "Acknowledge receipt before returning the report." : "This office has already acted on the report.");
  const n = note.trim();
  if (n.length < 5) throw invalid("Say what must be corrected.");
  screen(n);
  await tx(db, async (c) => {
    await guarded(c, "UPDATE daily_report_recipients SET status = 'RETURNED', decided_at = ?, decided_by = ?, decision_note = ?, updated_at = ? WHERE id = ? AND status = 'ACKNOWLEDGED'", nowIso(), actor.userId, n, nowIso(), rc.id);
    await guarded(c, "UPDATE daily_reports SET status = 'RETURNED', version = version + 1, updated_at = ? WHERE id = ? AND version = ?", nowIso(), r.id, r.version);
    await event(c, r.id, "RETURN", { userId: actor.userId, positionId: rc.position_id, authority: auth.authority }, rc.id, n);
    await audit(c, { actorId: actor.userId, action: "dir.return", category: "BUSINESS", entityType: "daily_report", entityId: r.id, details: { reference: r.reference, office: rc.position_id } });
    await notifyReporter(c, r, "DIR_RETURNED", `return:${r.version}`, rc.title);
  });
  return getReport(db, actor, r.id);
}

/**
 * Forwards (or escalates) the same report to this office's primary superior(s). Refused at the IG's office, the final
 * destination. Escalation marks the new recipient rows as ESCALATED and, if urgent, the report as URGENT.
 */
async function sendUp(db: DB, actor: Actor, recipientId: string, mode: "FORWARD" | "ESCALATE", note?: string, urgent = false) {
  const { rc, r, auth } = await recipientFor(db, actor, recipientId, "REVIEW_REPORT");
  if (rc.recipient_kind === "PARALLEL") throw forbidden("A parallel recipient does not forward the report along another channel.");
  if (rc.status !== "ACKNOWLEDGED") throw conflict(rc.status === "PENDING" ? "Acknowledge receipt first." : "This office has already acted on the report.");
  if (rc.position_type === "IG") throw invalid("The Inspector General of Police is the final destination of Daily Incident Reports; there is no further office.");
  const n = note?.trim() || null;
  screen(n);
  const { primary } = await designatedRecipients(db, rc.position_id);
  if (!primary.length) throw invalid("This office has no superior office configured to forward to.");
  const t = nowIso();
  await tx(db, async (c) => {
    await guarded(c, "UPDATE daily_report_recipients SET status = 'FORWARDED', decided_at = ?, decided_by = ?, decision_note = ?, updated_at = ? WHERE id = ? AND status = 'ACKNOWLEDGED'", t, actor.userId, n, t, rc.id);
    if (mode === "ESCALATE" && urgent) await run(c, "UPDATE daily_reports SET priority = 'URGENT', updated_at = ? WHERE id = ?", t, r.id);
    const fresh = (await one<DailyReport>(c, `${SELECT} WHERE d.id = ?`, r.id))!;
    for (const rel of primary) {
      const existing = await one<{ id: string }>(c, "SELECT id FROM daily_report_recipients WHERE report_id = ? AND position_id = ?", r.id, rel.superior_position_id);
      if (existing) await run(c, "UPDATE daily_report_recipients SET status = 'PENDING', acknowledged_at = NULL, acknowledged_by = NULL, decided_at = NULL, decided_by = NULL, decision_note = NULL, forwarded_from_id = ?, updated_at = ? WHERE id = ?", rc.id, t, existing.id);
      else await run(c, "INSERT INTO daily_report_recipients (id, report_id, position_id, relationship_id, recipient_kind, forwarded_from_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
        newId("drr"), r.id, rel.superior_position_id, rel.id, mode === "ESCALATE" ? "ESCALATED" : "FORWARDED", rc.id, t, t);
      await receiptNotices(c, fresh, rel.superior_position_id);
    }
    const kind: MessageKind = mode === "FORWARD" ? "FORWARD" : urgent ? "URGENT" : "ESCALATE";
    await sendDirMessage(c, { reportId: r.id, report: fresh, kind, template: mode === "FORWARD" ? "DIR_FORWARDED" : urgent ? "DIR_URGENT" : "DIR_ESCALATED",
      sender: await senderOf(c, actor.userId, rc.title), note: n, positionIds: primary.map((p) => p.superior_position_id), keySuffix: `${mode.toLowerCase()}:${rc.position_id}:${fresh.submissions}` });
    await event(c, r.id, mode, { userId: actor.userId, positionId: rc.position_id, authority: auth.authority }, rc.id, [urgent ? "URGENT" : null, n].filter(Boolean).join(": ") || null);
    await audit(c, { actorId: actor.userId, action: mode === "FORWARD" ? "dir.forward" : "dir.escalate", category: "BUSINESS", entityType: "daily_report", entityId: r.id,
      details: { reference: r.reference, from: rc.position_id, to: primary.map((p) => p.superior_position_id), urgent, authority: auth.authority } });
  });
  return getReport(db, actor, r.id);
}
export const forwardReport = (db: DB, actor: Actor, recipientId: string, note?: string) => sendUp(db, actor, recipientId, "FORWARD", note);
export async function escalateReport(db: DB, actor: Actor, recipientId: string, note: string, urgent: boolean) {
  if (!note || note.trim().length < 5) throw invalid("Say why the report is escalated.");
  return sendUp(db, actor, recipientId, "ESCALATE", note, urgent);
}

/** Records the authorised decision that completes the reporting cycle (reporting line only). */
export async function closeReport(db: DB, actor: Actor, recipientId: string, decision: string) {
  const { rc, r, auth } = await recipientFor(db, actor, recipientId, "REVIEW_REPORT");
  if (rc.recipient_kind === "PARALLEL") throw forbidden("Only the reporting line records the decision that completes the cycle.");
  if (rc.status !== "ACKNOWLEDGED") throw conflict(rc.status === "PENDING" ? "Acknowledge receipt first." : "This office has already acted on the report.");
  const n = decision.trim();
  if (n.length < 3) throw invalid("Record the decision.");
  screen(n);
  await tx(db, async (c) => {
    await guarded(c, "UPDATE daily_report_recipients SET status = 'CLOSED', decided_at = ?, decided_by = ?, decision_note = ?, updated_at = ? WHERE id = ? AND status = 'ACKNOWLEDGED'", nowIso(), actor.userId, n, nowIso(), rc.id);
    await guarded(c, "UPDATE daily_reports SET status = 'CLOSED', version = version + 1, updated_at = ? WHERE id = ? AND version = ?", nowIso(), r.id, r.version);
    await event(c, r.id, "CLOSE", { userId: actor.userId, positionId: rc.position_id, authority: auth.authority }, rc.id, n);
    await audit(c, { actorId: actor.userId, action: "dir.close", category: "BUSINESS", entityType: "daily_report", entityId: r.id, details: { reference: r.reference, office: rc.position_id } });
    await notifyReporter(c, r, "DIR_COMPLETED", "completed", rc.title);
  });
  return getReport(db, actor, r.id);
}

// ── Lists ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function myReports(db: DB, actor: Actor) {
  return all<DailyReport>(db, `${SELECT} WHERE d.reporter_user_id = ? ORDER BY d.reporting_date DESC LIMIT 120`, actor.userId);
}

export interface InboxRow { recipient_id: string; position_id: string; office: string; recipient_kind: string; recipient_status: string; report_id: string; reference: string; reporting_date: string; outcome: string; priority: string; report_status: string; reporter_name: string; origin_name: string; created_at: string }
/** Reports received by the actor's offices. `view`: "action" (awaiting this office) or "all". */
export async function inbox(db: DB, actor: Actor, view: "action" | "all" = "action"): Promise<InboxRow[]> {
  const held = (await officesHeld(db, actor)).map((h) => h.positionId);
  if (!held.length) return [];
  return all<InboxRow>(db, `SELECT rc.id AS recipient_id, rc.position_id, p.title AS office, rc.recipient_kind, rc.status AS recipient_status, d.id AS report_id, d.reference, d.reporting_date, d.outcome, d.priority,
      d.status AS report_status, u.display_name AS reporter_name, o.name AS origin_name, rc.created_at
      FROM daily_report_recipients rc JOIN daily_reports d ON d.id = rc.report_id JOIN command_positions p ON p.id = rc.position_id JOIN users u ON u.id = d.reporter_user_id JOIN org_units o ON o.id = d.origin_unit_id
     WHERE rc.position_id IN (${held.map(() => "?").join(",")}) AND d.status <> 'DRAFT' ${view === "action" ? "AND rc.status IN ('PENDING','ACKNOWLEDGED') AND d.status = 'SUBMITTED'" : ""}
     ORDER BY d.priority = 'URGENT' DESC, rc.created_at DESC LIMIT 300`, ...held);
}

// ── Accountability ────────────────────────────────────────────────────────────────────────────────────────────────

interface Expected { user_id: string; personnel_id: string; name: string; unit_id: string; unit: string }
/** Officers expected to report whose home unit is in `rootUnit`'s subtree (eligible accounts only). */
async function expectedReporters(db: DB, rootUnit: string): Promise<Expected[]> {
  const rows = await all<Expected & { roles: string | null; owner: number }>(db, `SELECT u.id AS user_id, p.id AS personnel_id, CONCAT(p.surname, ', ', p.first_names) AS name, p.home_unit_id AS unit_id, o.name AS unit,
      (SELECT GROUP_CONCAT(a.role_code) FROM role_assignments a WHERE a.user_id = u.id AND a.revoked_at IS NULL) AS roles, u.is_platform_owner AS owner
      FROM users u JOIN personnel_records p ON p.id = u.personnel_id JOIN org_units o ON o.id = p.home_unit_id JOIN org_unit_closure c ON c.descendant_id = p.home_unit_id AND c.ancestor_id = ?
     WHERE u.status = 'ACTIVE' AND p.employment_status = 'SERVING'`, rootUnit);
  return rows.filter((r) => !r.owner && !(r.roles && r.roles.split(",").every((x) => LIAISON_ROLES.includes(x as never)))).map(({ roles: _r, owner: _o, ...e }) => { void _r; void _o; return e; });
}

export interface CoverageUnit { unit_id: string; unit: string; expected: number; submitted: number; returned: number; exempt: number; outstanding: number }
export interface Coverage {
  office: { positionId: string; title: string; unitId: string; national: boolean };
  date: string; deadline: string | null; afterDeadline: boolean;
  totals: { expected: number; submitted: number; returned: number; exempt: number; outstanding: number; awaitingAck: number; escalated: number };
  units: CoverageUnit[];
  /** Named list: only officers who report directly to this office. */
  direct: Array<{ user_id: string; personnel_id: string; name: string; unit: string; state: "SUBMITTED" | "RETURNED" | "DRAFT" | "EXEMPT" | "OUTSTANDING"; reference: string | null; report_id: string | null; exemption: string | null }>;
}

/** Offices of the actor that have a coverage view, and the subtree each covers. */
export async function coverageOffices(db: DB, actor: Actor) {
  const held = await officesHeld(db, actor);
  const out: Array<{ positionId: string; title: string; unitId: string; national: boolean }> = [];
  for (const h of held) {
    if (!h.actions.includes("REVIEW_REPORT")) continue;
    const u = await one<{ unit_type: string }>(db, "SELECT unit_type FROM org_units WHERE id = ?", h.orgUnitId);
    const atHq = u?.unit_type === "SERVICE_HQ";
    if (atHq && !NATIONAL_COVERAGE_TYPES.includes(h.positionType)) continue; // HQ offices outside the Operations line: no Service-wide view
    if (!out.some((o) => o.positionId === h.positionId)) out.push({ positionId: h.positionId, title: h.title, unitId: h.orgUnitId, national: atHq });
  }
  return out;
}

export async function coverage(db: DB, actor: Actor, positionId: string, date?: string): Promise<Coverage> {
  const office = (await coverageOffices(db, actor)).find((o) => o.positionId === positionId);
  if (!office) {
    await audit(db, { actorId: actor.userId, action: "dir.coverage", outcome: "DENIED", category: "SECURITY", details: { position: positionId } });
    throw forbidden("You do not hold an office with a reporting coverage view for this scope.");
  }
  const lus = lusakaNow();
  const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= lus.date ? date : lus.date;
  const dl = await deadlineMinutes(db);
  const expected = await expectedReporters(db, office.unitId);
  const reports = new Map((await all<{ reporter_user_id: string; status: string; reference: string; id: string }>(db,
    `SELECT d.reporter_user_id, d.status, d.reference, d.id FROM daily_reports d JOIN org_unit_closure c ON c.descendant_id = d.origin_unit_id AND c.ancestor_id = ? WHERE d.reporting_date = ?`, office.unitId, day)).map((r) => [r.reporter_user_id, r]));
  const exemptions = new Map((await all<{ personnel_id: string; category: string; explanation: string }>(db,
    "SELECT personnel_id, category, explanation FROM dir_exemptions WHERE revoked_at IS NULL AND date_from <= ? AND date_to >= ?", day, day)).map((e) => [e.personnel_id, e]));
  // Which officers report directly to this office (their entry office), cached per unit for officers without an office.
  const entryCache = new Map<string, string[]>();
  const units = new Map<string, CoverageUnit>();
  const direct: Coverage["direct"] = [];
  const totals = { expected: 0, submitted: 0, returned: 0, exempt: 0, outstanding: 0, awaitingAck: 0, escalated: 0 };
  for (const e of expected) {
    const rep = reports.get(e.user_id);
    const ex = exemptions.get(e.personnel_id);
    const state = rep && (rep.status === "SUBMITTED" || rep.status === "CLOSED") ? "SUBMITTED" : rep?.status === "RETURNED" ? "RETURNED" : ex ? "EXEMPT" : rep?.status === "DRAFT" ? "DRAFT" : "OUTSTANDING";
    const u = units.get(e.unit_id) ?? { unit_id: e.unit_id, unit: e.unit, expected: 0, submitted: 0, returned: 0, exempt: 0, outstanding: 0 };
    u.expected++; totals.expected++;
    if (state === "SUBMITTED") { u.submitted++; totals.submitted++; }
    else if (state === "RETURNED") { u.returned++; totals.returned++; }
    else if (state === "EXEMPT") { u.exempt++; totals.exempt++; }
    else { u.outstanding++; totals.outstanding++; }
    units.set(e.unit_id, u);
    // Direct reporters: officers holding an office whose designated recipients include this office, or officers without
    // an office whose unit resolves to this office.
    const ownOffices = await all<{ position_id: string }>(db, "SELECT position_id FROM position_appointments WHERE user_id = ? AND ended_at IS NULL", e.user_id);
    let entry: string[];
    if (ownOffices.length) entry = (await designatedRecipients(db, ownOffices[0].position_id)).primary.map((p) => p.superior_position_id);
    else {
      if (!entryCache.has(e.unit_id)) entryCache.set(e.unit_id, (await receivingOfficesForUnit(db, e.unit_id))?.positions ?? []);
      entry = entryCache.get(e.unit_id)!;
    }
    if (entry.includes(office.positionId)) direct.push({ user_id: e.user_id, personnel_id: e.personnel_id, name: e.name, unit: e.unit, state, reference: rep?.reference ?? null, report_id: rep?.id ?? null, exemption: ex ? `${EXEMPTION_CATEGORY[ex.category as keyof typeof EXEMPTION_CATEGORY]}: ${ex.explanation}` : null });
  }
  totals.awaitingAck = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM daily_report_recipients rc JOIN daily_reports d ON d.id = rc.report_id WHERE rc.position_id = ? AND rc.status = 'PENDING' AND d.status = 'SUBMITTED'", office.positionId))?.c ?? 0);
  totals.escalated = Number((await one<{ c: number }>(db, `SELECT COUNT(DISTINCT d.id) AS c FROM daily_reports d JOIN org_unit_closure c ON c.descendant_id = d.origin_unit_id AND c.ancestor_id = ?
      WHERE d.reporting_date = ? AND (d.priority = 'URGENT' OR EXISTS (SELECT 1 FROM daily_report_recipients rc WHERE rc.report_id = d.id AND rc.recipient_kind = 'ESCALATED'))`, office.unitId, day))?.c ?? 0);
  return {
    office, date: day, deadline: dl === null ? null : `${String(Math.floor(dl / 60)).padStart(2, "0")}:${String(dl % 60).padStart(2, "0")}`,
    afterDeadline: dl !== null && (day < lus.date || lus.minutes >= dl), totals,
    units: [...units.values()].sort((a, b) => b.outstanding - a.outstanding || a.unit.localeCompare(b.unit)), direct: direct.sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** Escalated or urgent reports in the office's scope for a date (metadata only; content opens only for recipient offices). */
export async function escalatedReports(db: DB, actor: Actor, positionId: string, date: string) {
  const office = (await coverageOffices(db, actor)).find((o) => o.positionId === positionId);
  if (!office) throw forbidden("You do not hold an office with a reporting coverage view for this scope.");
  return all<{ id: string; reference: string; reporting_date: string; priority: string; status: string; origin_name: string }>(db,
    `SELECT DISTINCT d.id, d.reference, d.reporting_date, d.priority, d.status, o.name AS origin_name FROM daily_reports d JOIN org_units o ON o.id = d.origin_unit_id
       JOIN org_unit_closure c ON c.descendant_id = d.origin_unit_id AND c.ancestor_id = ?
      WHERE d.reporting_date = ? AND (d.priority = 'URGENT' OR EXISTS (SELECT 1 FROM daily_report_recipients rc WHERE rc.report_id = d.id AND rc.recipient_kind = 'ESCALATED')) ORDER BY d.priority = 'URGENT' DESC, d.reference LIMIT 200`, office.unitId, date);
}

// ── Exemptions ────────────────────────────────────────────────────────────────────────────────────────────────────

export const exemptionSchema = z.object({
  positionId: z.string().min(1), personnelId: z.string().min(1),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  category: z.enum(["LEAVE", "APPROVED_ABSENCE", "TRANSFER", "DEPLOYMENT", "OTHER"]), explanation: z.string().trim().min(5).max(300),
});
/** Records an authorised explanation for an officer who reports directly to one of the actor's offices. */
export async function recordExemption(db: DB, actor: Actor, input: z.input<typeof exemptionSchema>) {
  const d = exemptionSchema.parse(input);
  if (d.dateTo < d.dateFrom) throw invalid("The period ends before it starts.");
  screen(d.explanation);
  const cov = await coverage(db, actor, d.positionId);
  if (!cov.direct.some((x) => x.personnel_id === d.personnelId)) throw forbidden("Exemptions are recorded by the office the officer reports to.");
  const id = newId("dex");
  await run(db, "INSERT INTO dir_exemptions (id, personnel_id, date_from, date_to, category, explanation, recorded_by, recorded_position_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
    id, d.personnelId, d.dateFrom, d.dateTo, d.category, d.explanation, actor.userId, d.positionId, nowIso());
  await audit(db, { actorId: actor.userId, action: "dir.exemption.record", category: "BUSINESS", entityType: "dir_exemption", entityId: id, details: { personnel: d.personnelId, from: d.dateFrom, to: d.dateTo, category: d.category } });
  return id;
}
/** Current and future exemptions recorded by an office (for revocation). Only holders of that office with review authority. */
export async function exemptionsRecordedBy(db: DB, actor: Actor, positionId: string) {
  if (!(await authorityFor(db, actor, positionId, "REVIEW_REPORT"))) throw forbidden("Only a holder of the office that recorded the exemptions can see them.");
  return all<{ id: string; personnel_id: string; officer: string; date_from: string; date_to: string; category: string; explanation: string }>(db,
    `SELECT e.id, e.personnel_id, CONCAT(p.surname, ', ', p.first_names) AS officer, e.date_from, e.date_to, e.category, e.explanation FROM dir_exemptions e
       JOIN personnel_records p ON p.id = e.personnel_id WHERE e.recorded_position_id = ? AND e.revoked_at IS NULL AND e.date_to >= ? ORDER BY e.date_from, p.surname`, positionId, lusakaNow().date);
}

export async function revokeExemption(db: DB, actor: Actor, id: string) {
  const e = await one<{ recorded_position_id: string; revoked_at: string | null }>(db, "SELECT recorded_position_id, revoked_at FROM dir_exemptions WHERE id = ?", id);
  if (!e) throw notFound();
  if (!(await authorityFor(db, actor, e.recorded_position_id, "REVIEW_REPORT"))) throw forbidden("Only the office that recorded the exemption revokes it.");
  if (e.revoked_at) throw conflict("Already revoked.");
  await run(db, "UPDATE dir_exemptions SET revoked_at = ?, revoked_by = ? WHERE id = ?", nowIso(), actor.userId, id);
  await audit(db, { actorId: actor.userId, action: "dir.exemption.revoke", category: "BUSINESS", entityType: "dir_exemption", entityId: id });
}

// ── Configuration ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Sets the receiving office for a unit (command structure administration). The office must be in the unit's line. */
export async function setReceivingOffice(db: DB, actor: Actor, unitId: string, positionId: string | null, note?: string) {
  await requirePermission(db, actor, "command.structure.manage", unitId, { type: "dir_receiver", id: unitId });
  if (positionId) {
    const p = await one<{ org_unit_id: string }>(db, "SELECT org_unit_id FROM command_positions WHERE id = ? AND status = 'ACTIVE'", positionId);
    if (!p) throw invalid("Select an active office.");
    if (!(await one(db, "SELECT 1 AS ok FROM org_unit_closure WHERE ancestor_id = ? AND descendant_id = ?", p.org_unit_id, unitId))) throw invalid("The receiving office must belong to the unit or one of the units above it.");
    await run(db, "INSERT INTO dir_receivers (org_unit_id, position_id, configured_by, configured_at, note) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE position_id = VALUES(position_id), configured_by = VALUES(configured_by), configured_at = VALUES(configured_at), note = VALUES(note)",
      unitId, positionId, actor.userId, nowIso(), note?.trim().slice(0, 300) || null);
  } else await run(db, "DELETE FROM dir_receivers WHERE org_unit_id = ?", unitId);
  await audit(db, { actorId: actor.userId, action: "dir.receiver.set", category: "CONFIG", entityType: "dir_receiver", entityId: unitId, details: { position: positionId } });
}

export const settingsSchema = z.object({
  deadline: z.string().trim().refine((v) => v === "" || /^([01]\d|2[0-3]):[0-5]\d$/.test(v), "Deadline: HH:MM (24-hour) or empty"),
  reminderMinutesBefore: z.coerce.number().int().min(0).max(720), supervisorAlertMinutesAfter: z.coerce.number().int().min(0).max(1440),
  ackReminderHours: z.coerce.number().int().min(1).max(168), backdateDays: z.coerce.number().int().min(0).max(31),
  /** DEC-111: external channels permitted per classification; omitted = unchanged. */
  policy: z.record(z.enum(CLASSIFICATIONS as [Classification, ...Classification[]]), z.array(z.enum(["EMAIL", "SMS"]))).optional(),
  smsMaxParts: z.coerce.number().int().min(0).max(100).optional(),
  smsRequireVerifiedPhone: z.boolean().optional(),
});
const SETTING_KEYS = { deadline: "dir.deadline_time", reminderMinutesBefore: "dir.reminder_minutes_before", supervisorAlertMinutesAfter: "dir.supervisor_alert_minutes_after", ackReminderHours: "dir.ack_reminder_hours", backdateDays: "dir.backdate_days" } as const;
export async function dirSettings(db: DB) {
  const v = Object.fromEntries((await all<{ key: string; value: string }>(db, `SELECT \`key\`, value FROM app_settings WHERE \`key\` LIKE 'dir.%'`)).map((r) => [r.key, r.value]));
  return { deadline: v["dir.deadline_time"] ?? "", reminderMinutesBefore: Number(v["dir.reminder_minutes_before"] ?? 60), supervisorAlertMinutesAfter: Number(v["dir.supervisor_alert_minutes_after"] ?? 60),
    ackReminderHours: Number(v["dir.ack_reminder_hours"] ?? 24), backdateDays: Number(v["dir.backdate_days"] ?? 7),
    policy: await channelPolicy(db), smsMaxParts: await smsMaxParts(db), smsRequireVerifiedPhone: await smsRequiresVerifiedPhone(db) };
}
/** Saves the reporting settings (platform owner, recording the Service's decision). */
export async function saveDirSettings(db: DB, actor: Actor, input: z.input<typeof settingsSchema>) {
  await requirePermission(db, actor, "platform.configure", undefined, { type: "dir_settings" });
  const d = settingsSchema.parse(input);
  const put = (key: string, value: string) => run(db, "INSERT INTO app_settings (`key`, value, description) VALUES (?,?,'') ON DUPLICATE KEY UPDATE value = VALUES(value)", key, value);
  for (const [k, key] of Object.entries(SETTING_KEYS)) await put(key, String(d[k as keyof typeof SETTING_KEYS]));
  if (d.policy) for (const c of CLASSIFICATIONS) await put(`dir.channel_policy.${c}`, [...new Set(d.policy[c] ?? [])].join(","));
  if (d.smsMaxParts !== undefined) await put("dir.sms_max_parts", String(d.smsMaxParts));
  if (d.smsRequireVerifiedPhone !== undefined) await put("dir.sms_require_verified_phone", d.smsRequireVerifiedPhone ? "1" : "0");
  await audit(db, { actorId: actor.userId, action: "dir.settings.save", category: "CONFIG", details: d });
}
export const canConfigureDir = (actor: Actor) => hasPermission(actor, "platform.configure");

// ── Scheduled reminders ───────────────────────────────────────────────────────────────────────────────────────────

/**
 * Deadline reminders (job `dir.reminders`). Does nothing while no deadline is configured. Idempotent per officer, office
 * and day through notification event keys, so it can run every few minutes and after downtime without duplicates.
 *  - from (deadline − reminder minutes) until the deadline: officers who have not reported → DIR_DUE;
 *  - after the deadline: officers still outstanding → DIR_DUE ("the reporting deadline has passed");
 *  - after (deadline + supervisor minutes): each receiving office with outstanding direct reporters → DIR_OVERDUE.
 * Exempted officers are not reminded.
 */
export async function runDeadlineReminders(db: DB): Promise<number> {
  const dl = await deadlineMinutes(db);
  if (dl === null) return 0;
  const { date, minutes } = lusakaNow();
  const before = await settingNumber(db, "dir.reminder_minutes_before", 60);
  const after = await settingNumber(db, "dir.supervisor_alert_minutes_after", 60);
  if (minutes < dl - before) return 0;
  const hq = await one<{ id: string }>(db, "SELECT id FROM org_units WHERE unit_type = 'SERVICE_HQ' LIMIT 1");
  if (!hq) return 0;
  const expected = await expectedReporters(db, hq.id);
  const reported = new Set((await all<{ u: string }>(db, "SELECT reporter_user_id AS u FROM daily_reports WHERE reporting_date = ? AND status IN ('SUBMITTED','CLOSED')", date)).map((r) => r.u));
  const exempt = new Set((await all<{ p: string }>(db, "SELECT personnel_id AS p FROM dir_exemptions WHERE revoked_at IS NULL AND date_from <= ? AND date_to >= ?", date, date)).map((r) => r.p));
  const late = minutes >= dl;
  let n = 0;
  const outstandingByOffice = new Map<string, number>();
  const entryCache = new Map<string, string[]>();
  for (const e of expected) {
    if (reported.has(e.user_id) || exempt.has(e.personnel_id)) continue;
    if (await raise(db, { template: "DIR_DUE", data: { reportingDate: date, note: late ? "the reporting deadline has passed" : `deadline ${String(Math.floor(dl / 60)).padStart(2, "0")}:${String(dl % 60).padStart(2, "0")}` },
      eventKey: `dir-due:${date}:${late ? "late" : "before"}:${e.user_id}`, userId: e.user_id, link: "/app/dir", category: "DAILY_REPORT", sourceType: "dir_reminder" })) n++;
    if (late && minutes >= dl + after) {
      const own = await one<{ position_id: string }>(db, "SELECT position_id FROM position_appointments WHERE user_id = ? AND ended_at IS NULL LIMIT 1", e.user_id);
      let entry: string[];
      if (own) entry = (await designatedRecipients(db, own.position_id)).primary.map((p) => p.superior_position_id);
      else { if (!entryCache.has(e.unit_id)) entryCache.set(e.unit_id, (await receivingOfficesForUnit(db, e.unit_id))?.positions ?? []); entry = entryCache.get(e.unit_id)!; }
      for (const p of entry) outstandingByOffice.set(p, (outstandingByOffice.get(p) ?? 0) + 1);
    }
  }
  for (const [positionId, count] of outstandingByOffice) for (const u of await holdersOf(db, positionId, "ACKNOWLEDGE")) {
    if (await raise(db, { template: "DIR_OVERDUE", data: { reportingDate: date, note: `${count} outstanding` }, eventKey: `dir-overdue:${date}:${positionId}:${u}`, userId: u, link: "/app/dir/coverage", category: "DAILY_REPORT", sourceType: "dir_reminder" })) n++;
  }
  return n;
}

/** Reminds receiving offices of reports not acknowledged after `dir.ack_reminder_hours` (once per office, report and day). */
export async function runAcknowledgementReminders(db: DB): Promise<number> {
  const hours = await settingNumber(db, "dir.ack_reminder_hours", 24);
  const cutoff = new Date(now().getTime() - hours * 3600_000).toISOString();
  const { date } = lusakaNow();
  const rows = await all<{ recipient_id: string; position_id: string; title: string; report_id: string; reference: string; reporting_date: string }>(db,
    `SELECT rc.id AS recipient_id, rc.position_id, p.title, d.id AS report_id, d.reference, d.reporting_date FROM daily_report_recipients rc JOIN daily_reports d ON d.id = rc.report_id
       JOIN command_positions p ON p.id = rc.position_id WHERE rc.status = 'PENDING' AND d.status = 'SUBMITTED' AND rc.updated_at <= ? LIMIT 500`, cutoff);
  let n = 0;
  for (const r of rows) for (const u of await holdersOf(db, r.position_id, "ACKNOWLEDGE")) {
    if (await raise(db, { template: "DIR_REVIEW_PENDING", data: { reference: r.reference, reportingDate: r.reporting_date, recipientDesignation: r.title },
      eventKey: `dir-ackrem:${r.recipient_id}:${date}:${u}`, userId: u, link: `/app/dir/${r.report_id}`, category: "DAILY_REPORT", sourceType: "daily_report", sourceId: r.report_id })) n++;
  }
  return n;
}
