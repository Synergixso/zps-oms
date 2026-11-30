/**
 * Controlled administrative bulk SMS (DEC-110).
 *
 * Who: holders of `comms.bulk.send` (command-level administration roles, pending the Service's confirmation), for
 * officers whose home unit is within the chosen unit's subtree and within their own scope. Never promotional or
 * unrelated use: the sender must choose an approved purpose; the text is screened and limited to 320 characters
 * (two SMS); every campaign is audited.
 * How: preview first (recipient count, officers without a valid number, SMS parts, credit estimate), then send with an
 * explicit confirmation of the exact recipient count. Numbers go to the provider in batches of at most 1,000 (the
 * provider's documented maximum per request); each batch keeps its provider send id, accepted and skipped counts, and
 * its send status is monitored. Only the provider's network acceptance is ever reported (no handset receipts).
 * The daily account limit is respected: a campaign that would exceed it is refused.
 */
import { z } from "zod";
import type { DB } from "../db/connection";
import { all, one, run, tx } from "../db/connection";
import { audit } from "./audit";
import { conflict, invalid, newId, nextReference, notFound, now, nowIso } from "./core";
import { type Actor, can, requirePermission } from "./policy";
import { screen } from "./command";
import { channelEnabled } from "./notifications";
import { ChannelError } from "../integrations/email";
import { normalisePhone, smartforeBulk, smartforeCancel, smartforeSendStatus, smsConfig } from "../integrations/sms";
import { smsSegments } from "../lib/sms-segments";

export const BULK_PURPOSES = { ADMIN_NOTICE: "Administrative notice", MEETING: "Meeting or parade notice", TRAINING: "Training administration", SYSTEM_SERVICE: "ZPS-OMS service notice" } as const;
export const BATCH_SIZE = 1000;
const PREFIX = "ZPS-OMS: ";

/** SMS parts: 160 plain characters per part, 70 when special characters are used (provider documentation). */
/** Parts a message uses (153 / 67 characters per part once it is split; see `lib/sms-segments`). */
export function smsParts(text: string) {
  const s = smsSegments(text);
  return { parts: s.parts, perPart: s.perPart, plain: s.encoding === "GSM-7" };
}

export const bulkSchema = z.object({
  unitId: z.string().min(1, "Select the organisational scope."),
  purpose: z.enum(Object.keys(BULK_PURPOSES) as [keyof typeof BULK_PURPOSES, ...Array<keyof typeof BULK_PURPOSES>]),
  message: z.string().trim().min(10, "Enter the message (at least 10 characters).").max(320 - PREFIX.length, `At most ${320 - PREFIX.length} characters.`),
});
const RESTRICTED = /\b(password|passcode|pin|route|convoy|vvip|informant|intelligence|tactical|firearm|weapon|ammunition|investigation|suspect)\b/i;

async function recipients(db: DB, actor: Actor, unitId: string) {
  if (!can(actor, "comms.bulk.send", unitId)) {
    await requirePermission(db, actor, "comms.bulk.send", unitId, { type: "bulk_sms" }); // audits and throws
  }
  const country = (await smsConfig(db)).countryCode;
  const rows = await all<{ id: string; phone: string | null }>(db, `SELECT p.id, p.phone FROM personnel_records p JOIN org_unit_closure c ON c.descendant_id = p.home_unit_id AND c.ancestor_id = ?
      WHERE p.employment_status = 'SERVING'`, unitId);
  const numbers = [...new Set(rows.map((r) => normalisePhone(r.phone, country)).filter((n): n is string => Boolean(n)))];
  return { numbers, withoutPhone: rows.length - rows.filter((r) => normalisePhone(r.phone, country)).length, officers: rows.length };
}

function validate(d: z.infer<typeof bulkSchema>) {
  screen(d.message);
  if (RESTRICTED.test(d.message)) throw invalid("Bulk SMS carries administrative notices only: no credentials, operational, intelligence or investigation content.");
  if (/https?:\/\//i.test(d.message)) throw invalid("Links are not allowed in bulk SMS; direct officers to sign in to ZPS-OMS.");
}

/** Preview: who would receive it, how many parts and the credit estimate. Nothing is sent. */
export async function previewBulk(db: DB, actor: Actor, input: z.input<typeof bulkSchema>) {
  const d = bulkSchema.parse(input);
  validate(d);
  const r = await recipients(db, actor, d.unitId);
  const text = `${PREFIX}${d.message}`;
  const p = smsParts(text);
  const unit = (await one<{ name: string }>(db, "SELECT name FROM org_units WHERE id = ?", d.unitId))?.name ?? d.unitId;
  return { unit, text, recipients: r.numbers.length, officers: r.officers, withoutPhone: r.withoutPhone, parts: p.parts, creditEstimate: r.numbers.length * p.parts, batches: Math.ceil(r.numbers.length / BATCH_SIZE) };
}

/** Sends after confirmation. `confirmRecipients` must equal the previewed count (guards against a changed scope). */
export async function sendBulk(db: DB, actor: Actor, input: z.input<typeof bulkSchema> & { confirmRecipients: number }) {
  const d = bulkSchema.parse(input);
  validate(d);
  if (!(await channelEnabled(db, "SMS"))) throw invalid("The SMS channel is disabled.");
  const c = await smsConfig(db);
  if (c.provider !== "SMARTFORE") throw invalid("Bulk SMS uses the Smartfore provider's bulk endpoint; select it as the SMS provider.");
  const r = await recipients(db, actor, d.unitId);
  if (!r.numbers.length) throw invalid("No officer in this scope has a valid mobile number.");
  if (Number(input.confirmRecipients) !== r.numbers.length) throw conflict(`The recipient count changed (now ${r.numbers.length}). Preview again and confirm the new count.`);
  const text = `${PREFIX}${d.message}`;
  const parts = smsParts(text).parts;
  const daily = Number((await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = 'sms.daily_limit'"))?.value) || 500;
  const since = new Date(now().getTime() - 86400_000).toISOString();
  const used = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM notification_deliveries WHERE channel = 'SMS' AND submitted_at >= ?", since))?.c ?? 0)
    + Number((await one<{ c: number }>(db, "SELECT COALESCE(SUM(accepted), 0) AS c FROM bulk_sms_campaigns WHERE created_at >= ?", since))?.c ?? 0);
  if (used + r.numbers.length > daily) throw conflict(`This campaign (${r.numbers.length} messages) would exceed the daily sending limit (${daily}; ${used} used in the last 24 hours).`);

  const id = newId("bsm");
  const t = nowIso();
  const reference = await nextReference(db, "BSM", "bulk_sms_campaigns");
  await run(db, `INSERT INTO bulk_sms_campaigns (id, reference, created_by, scope_unit_id, purpose, message, recipients, without_phone, status, provider, created_at) VALUES (?,?,?,?,?,?,?,?, 'SUBMITTED', 'SMARTFORE', ?)`,
    id, reference, actor.userId, d.unitId, d.purpose, text, r.numbers.length, r.withoutPhone, t);
  let accepted = 0, skipped = 0, credits = 0, failedBatches = 0;
  for (let i = 0; i * BATCH_SIZE < r.numbers.length; i++) {
    const batch = r.numbers.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE);
    const bid = newId("bsb");
    try {
      const res = await smartforeBulk(db, batch, text, `${reference}-${i + 1}`);
      accepted += res.accepted ?? 0; skipped += res.skipped ?? 0; credits += res.creditsUsed ?? 0;
      await run(db, "INSERT INTO bulk_sms_batches (id, campaign_id, seq, numbers, provider_send_id, accepted, skipped, provider_status, created_at) VALUES (?,?,?,?,?,?,?, 'queued', ?)",
        bid, id, i + 1, batch.length, res.reference, res.accepted ?? 0, res.skipped ?? 0, nowIso());
    } catch (e) {
      failedBatches++;
      await run(db, "INSERT INTO bulk_sms_batches (id, campaign_id, seq, numbers, error, created_at) VALUES (?,?,?,?,?,?)", bid, id, i + 1, batch.length, (e instanceof ChannelError ? e.message : "Unexpected error").slice(0, 300), nowIso());
    }
  }
  const total = Math.ceil(r.numbers.length / BATCH_SIZE);
  const status = failedBatches === 0 ? "SUBMITTED" : failedBatches === total ? "FAILED" : "PARTIAL";
  await run(db, "UPDATE bulk_sms_campaigns SET accepted = ?, skipped = ?, credits_used = ?, status = ? WHERE id = ?", accepted, skipped, credits, status, id);
  await audit(db, { actorId: actor.userId, action: "comms.bulk.send", outcome: status === "FAILED" ? "FAILURE" : "SUCCESS", category: "BUSINESS", entityType: "bulk_sms", entityId: id, orgUnitId: d.unitId,
    details: { reference, purpose: d.purpose, recipients: r.numbers.length, accepted, skipped, batches: total, failedBatches, parts } });
  return { id, reference, status, accepted, skipped, credits };
}

/** Campaigns visible to the actor: those they created, and those in units within their bulk-SMS scope. */
export async function listCampaigns(db: DB, actor: Actor) {
  const rows = await all<{ id: string; reference: string; scope_unit_id: string; unit: string; purpose: string; recipients: number; accepted: number; skipped: number; status: string; created_at: string; created_by: string; creator: string }>(db,
    `SELECT b.id, b.reference, b.scope_unit_id, o.name AS unit, b.purpose, b.recipients, b.accepted, b.skipped, b.status, b.created_at, b.created_by, u.display_name AS creator
       FROM bulk_sms_campaigns b JOIN org_units o ON o.id = b.scope_unit_id JOIN users u ON u.id = b.created_by ORDER BY b.created_at DESC LIMIT 200`);
  return rows.filter((r) => r.created_by === actor.userId || can(actor, "comms.bulk.send", r.scope_unit_id));
}

export async function campaignDetail(db: DB, actor: Actor, id: string) {
  const c = await one<{ id: string; reference: string; scope_unit_id: string; created_by: string; message: string; purpose: string; recipients: number; without_phone: number; accepted: number; skipped: number; credits_used: number; status: string; created_at: string }>(db,
    "SELECT id, reference, scope_unit_id, created_by, message, purpose, recipients, without_phone, accepted, skipped, credits_used, status, created_at FROM bulk_sms_campaigns WHERE id = ?", id);
  if (!c || !(c.created_by === actor.userId || can(actor, "comms.bulk.send", c.scope_unit_id))) throw notFound();
  const batches = await all<{ id: string; seq: number; numbers: number; provider_send_id: string | null; accepted: number; skipped: number; sent: number | null; failed: number | null; provider_status: string | null; error: string | null; last_checked_at: string | null }>(db,
    "SELECT id, seq, numbers, provider_send_id, accepted, skipped, sent, failed, provider_status, error, last_checked_at FROM bulk_sms_batches WHERE campaign_id = ? ORDER BY seq", id);
  return { campaign: c, batches };
}

/** Refreshes the provider send status of open batches (job; at most every `sms.status_poll_minutes`). */
export async function refreshBulkStatus(db: DB): Promise<number> {
  const every = Number((await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = 'sms.status_poll_minutes'"))?.value) || 10;
  const rows = await all<{ id: string; provider_send_id: string }>(db, `SELECT id, provider_send_id FROM bulk_sms_batches WHERE provider_send_id IS NOT NULL AND COALESCE(provider_status, '') NOT IN ('done','cancelled')
      AND (last_checked_at IS NULL OR last_checked_at < ?) AND created_at > ? LIMIT 50`, new Date(now().getTime() - every * 60_000).toISOString(), new Date(now().getTime() - 3 * 86400_000).toISOString());
  let n = 0;
  for (const b of rows) {
    try {
      const st = await smartforeSendStatus(db, b.provider_send_id);
      await run(db, "UPDATE bulk_sms_batches SET provider_status = ?, sent = ?, failed = ?, last_checked_at = ? WHERE id = ?", st.status.slice(0, 20), st.sent, st.failed, nowIso(), b.id);
      n++;
    } catch { await run(db, "UPDATE bulk_sms_batches SET last_checked_at = ? WHERE id = ?", nowIso(), b.id); }
  }
  return n;
}

/** Cancels a batch the provider has not finished (credits for messages not yet sent are refunded). */
export async function cancelBatch(db: DB, actor: Actor, batchId: string) {
  const b = await one<{ campaign_id: string; provider_send_id: string | null; provider_status: string | null }>(db, "SELECT campaign_id, provider_send_id, provider_status FROM bulk_sms_batches WHERE id = ?", batchId);
  if (!b) throw notFound();
  const { campaign } = await campaignDetail(db, actor, b.campaign_id);
  if (campaign.created_by !== actor.userId && !can(actor, "comms.bulk.send", campaign.scope_unit_id)) throw notFound();
  if (!b.provider_send_id || b.provider_status === "done" || b.provider_status === "cancelled") throw conflict("This batch has finished and cannot be cancelled.");
  const r = await smartforeCancel(db, b.provider_send_id).catch((e: unknown) => { throw invalid(e instanceof ChannelError ? e.message : "Cancellation failed."); });
  await tx(db, async (c) => {
    await run(c, "UPDATE bulk_sms_batches SET provider_status = 'cancelled', last_checked_at = ? WHERE id = ?", nowIso(), batchId);
    await audit(c, { actorId: actor.userId, action: "comms.bulk.cancel", category: "BUSINESS", entityType: "bulk_sms", entityId: b.campaign_id, details: { batch: batchId, refunded: r.refunded } });
  });
  return r;
}
