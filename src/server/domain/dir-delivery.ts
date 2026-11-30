/**
 * Full-content delivery of Daily Incident Reports (DEC-111, owner directive of 30 Nov 2026).
 *
 * When a DIR is sent to an office (submission, resubmission, forwarding, escalation), its text is composed ONCE as
 * the authoritative message (`daily_report_messages`, with a SHA-256). Every officer holding the receiving office gets
 * one notification event whose deliveries are tracked independently:
 *   IN_APP  — the report in the officer's DIR inbox (recorded at once; the notice carries the full text);
 *   EMAIL   — exactly the authoritative text, as plain text;
 *   SMS     — exactly the authoritative text, multipart, never shortened, never a "sign in to read it" notice.
 * A failure on one channel never stops another; each retries on its own (notification engine, DEC-107).
 *
 * Controls (the SMS provider is an external telecommunications service):
 *  - the reporting officer classifies the report; the owner-configured channel policy decides which classifications
 *    may leave ZPS-OMS by email or SMS. A refused channel is recorded as WITHHELD with the reason (and audited), never
 *    silently replaced by a notice. Content screening (no intelligence, investigation, tactical, location or
 *    equipment information) already applies when the report is saved;
 *  - recipients are the holders of the receiving office only (who may act on DIRs: `holdersOf(…, "ACKNOWLEDGE")`);
 *  - the address comes from the recipient's own personnel record, read again at send time;
 *  - just before each send the dispatcher re-checks (`dirSendCheck`): the recipient still active and holding the
 *    office, the policy still permitting the channel, and the text unchanged (hash);
 *  - a message longer than the optional `dir.sms_max_parts` is withheld from SMS, not truncated;
 *  - optional: SMS only to numbers verified by OTP (`dir.sms_require_verified_phone`).
 * Smartfore reports network acceptance only: an accepted SMS is shown as "accepted by the network", never delivered.
 */
import crypto from "node:crypto";
import type { DB } from "../db/connection";
import { all, one, run } from "../db/connection";
import { audit } from "./audit";
import { conflict, forbidden, invalid, newId, nowIso } from "./core";
import { type Actor, hasPermission } from "./policy";
import { holdersOf } from "./command";
import { channelEnabled, maskAddress, raise, type Channel, type SendCheck } from "./notifications";
import { phoneHash } from "./otp";
import { normalisePhone, smsConfig } from "../integrations/sms";
import { plainPunctuation, smsSegments, type SmsEncoding } from "../lib/sms-segments";
import type { DailyReport } from "./daily-reports";

// ── Classification and channel policy ─────────────────────────────────────────────────────────────────────────────

/** Labels PENDING CONFIRMATION by the Service (DEC-111). Higher grades are outside the system's scope. */
export const CLASSIFICATION = { UNCLASSIFIED: "Unclassified", RESTRICTED: "Restricted", CONFIDENTIAL: "Confidential" } as const;
export type Classification = keyof typeof CLASSIFICATION;
export const CLASSIFICATIONS = Object.keys(CLASSIFICATION) as Classification[];
export const EXTERNAL_CHANNELS: Channel[] = ["EMAIL", "SMS"];
/** The channels a DIR message is tracked on: the application inbox plus the external channels. */
export type DirChannel = Channel | "IN_APP";

async function setting(db: DB, key: string) {
  return (await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = ?", key))?.value ?? "";
}
/** External channels permitted per classification. A missing setting permits nothing (fail closed). */
export async function channelPolicy(db: DB): Promise<Record<Classification, Channel[]>> {
  const out = {} as Record<Classification, Channel[]>;
  for (const c of CLASSIFICATIONS) out[c] = (await setting(db, `dir.channel_policy.${c}`)).split(",").map((s) => s.trim()).filter((s): s is Channel => s === "EMAIL" || s === "SMS");
  return out;
}
export async function smsMaxParts(db: DB) { const n = Number(await setting(db, "dir.sms_max_parts")); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; }
export async function smsRequiresVerifiedPhone(db: DB) { return (await setting(db, "dir.sms_require_verified_phone")) === "1"; }

// ── The authoritative message ─────────────────────────────────────────────────────────────────────────────────────

export type MessageKind = "SUBMIT" | "RESUBMIT" | "FORWARD" | "ESCALATE" | "URGENT";
const SENT_BY: Record<MessageKind, string> = { SUBMIT: "Submitted by", RESUBMIT: "Corrected report resubmitted by", FORWARD: "Forwarded by", ESCALATE: "Escalated by", URGENT: "Escalated for urgent attention by" };
const NOTE_LABEL: Partial<Record<MessageKind, string>> = { FORWARD: "Forwarding note", ESCALATE: "Reason for escalation", URGENT: "Reason for escalation" };
const OUTCOME_LABEL: Record<string, string> = { INCIDENTS: "Incidents reported", NO_REPORTABLE_INCIDENT: "No reportable incident" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "30 Nov 2026 14:05" in Lusaka time (UTC+2, no daylight saving). Fixed width, so an estimate has the final length. */
export function lusakaStamp(iso: string) {
  const d = new Date(Date.parse(iso) + 2 * 3600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
const day = (date: string) => { const [y, m, d] = date.split("-").map(Number); return `${String(d).padStart(2, "0")} ${MONTHS[m - 1]} ${y}`; };

export interface Sender { userId: string; name: string; designation: string }
export type ReportForMessage = Pick<DailyReport, "reference" | "reporting_date" | "outcome" | "incident_summary" | "matters_attention" | "supervisory_action" | "supporting_refs" | "priority" | "reporter_name" | "rank_name" | "appointment" | "origin_name"> & { classification: string };

/**
 * Composes the one plain-text message every channel delivers. Nothing in the report is left out; typographic
 * punctuation is replaced by its plain equivalent (no word or figure changes), so most reports stay in GSM-7.
 */
export function composeDirMessage(r: ReportForMessage, kind: MessageKind, sender: Sender, sentAt: string, note?: string | null): { subject: string; text: string } {
  const lines = [
    "ZPS-OMS DAILY INCIDENT REPORT",
    `Ref: ${r.reference}`,
    `Classification: ${r.classification}`,
    ...(r.priority === "URGENT" ? ["Priority: URGENT"] : []),
    `Reporting date: ${day(r.reporting_date)}`,
    `Reporting officer: ${[r.rank_name, r.reporter_name].filter(Boolean).join(" ")}${r.appointment ? `, ${r.appointment}` : ""}`,
    `Unit: ${r.origin_name}`,
    `${SENT_BY[kind]}: ${sender.name}, ${sender.designation}, ${lusakaStamp(sentAt)} (Lusaka)`,
    `Outcome: ${OUTCOME_LABEL[r.outcome] ?? r.outcome}`,
    ...(r.incident_summary ? [`Incident summary: ${r.incident_summary}`] : []),
    ...(r.matters_attention ? [`Matters requiring attention: ${r.matters_attention}`] : []),
    ...(r.supervisory_action ? [`Matters requiring supervisory action: ${r.supervisory_action}`] : []),
    ...(r.supporting_refs ? [`Supporting references: ${r.supporting_refs}`] : []),
    ...(note && NOTE_LABEL[kind] ? [`${NOTE_LABEL[kind]}: ${note}`] : []),
    "Action: acknowledge receipt in ZPS-OMS.",
  ];
  const subject = plainPunctuation(`DIR ${r.reference}${r.priority === "URGENT" ? " URGENT" : ""} - ${OUTCOME_LABEL[r.outcome] ?? r.outcome} - ${day(r.reporting_date)}`).slice(0, 200);
  return { subject, text: plainPunctuation(lines.join("\n")) };
}
export const sha256 = (text: string) => crypto.createHash("sha256").update(text, "utf8").digest("hex");

// ── Recipients and the channels each would use ────────────────────────────────────────────────────────────────────

interface Contact { email: string | null; phone: string | null; phoneVerified: boolean }
async function contactOf(db: DB, userId: string): Promise<Contact | null> {
  const p = await one<{ email: string | null; phone: string | null; phone_verified_at: string | null; phone_verified_hash: string | null }>(db,
    "SELECT p.email, p.phone, p.phone_verified_at, p.phone_verified_hash FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = ?", userId);
  if (!p) return null;
  const email = p.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim()) && !p.email.trim().endsWith(".invalid") ? p.email.trim() : null;
  const phone = normalisePhone(p.phone, (await smsConfig(db)).countryCode);
  return { email, phone, phoneVerified: Boolean(phone && p.phone_verified_at && p.phone_verified_hash === phoneHash(phone)) };
}

/** Policy reasons that keep a channel from being used for this recipient (before contact details are considered). */
async function withheldFor(db: DB, classification: string, parts: number, userId: string): Promise<Partial<Record<Channel, string>>> {
  const policy = await channelPolicy(db);
  const permitted = policy[classification as Classification] ?? [];
  const out: Partial<Record<Channel, string>> = {};
  for (const ch of EXTERNAL_CHANNELS) if (!permitted.includes(ch)) out[ch] = `Classification ${classification}: ${ch === "EMAIL" ? "email" : "SMS"} is not permitted by the DIR channel policy.`;
  if (!out.SMS) {
    const max = await smsMaxParts(db);
    if (max && parts > max) out.SMS = `The report needs ${parts} SMS parts, more than the configured maximum of ${max}. It was not shortened; it is available in full in the application and by email where permitted.`;
    else if (await smsRequiresVerifiedPhone(db)) {
      const c = await contactOf(db, userId);
      if (c?.phone && !c.phoneVerified) out.SMS = "The recipient's mobile number has not been verified (SMS to verified numbers only).";
    }
  }
  return out;
}

export interface RecipientEstimate { positionId: string; office: string; userId: string; name: string; channels: Record<DirChannel, { will: boolean; reason: string | null }> }
export interface DeliveryEstimate {
  classification: string; permitted: Channel[]; subject: string; text: string;
  sms: { encoding: SmsEncoding; characters: number; parts: number; perPart: number; recipients: number; credits: number };
  maxParts: number; balance: number | null; recipients: RecipientEstimate[];
}

/** What a send would do: the exact text, SMS parts and credits, and each recipient's channels. Writes nothing. */
export async function estimateDelivery(db: DB, r: ReportForMessage, kind: MessageKind, sender: Sender, positionIds: string[], note?: string | null): Promise<DeliveryEstimate> {
  const { subject, text } = composeDirMessage(r, kind, sender, nowIso(), note);
  const seg = smsSegments(text);
  const enabled = { EMAIL: await channelEnabled(db, "EMAIL"), SMS: await channelEnabled(db, "SMS") };
  const recipients: RecipientEstimate[] = [];
  for (const positionId of positionIds) {
    const office = (await one<{ title: string }>(db, "SELECT title FROM command_positions WHERE id = ?", positionId))?.title ?? positionId;
    for (const userId of await holdersOf(db, positionId, "ACKNOWLEDGE")) {
      if (userId === sender.userId) continue;
      const name = (await one<{ display_name: string }>(db, "SELECT display_name FROM users WHERE id = ?", userId))?.display_name ?? userId;
      const withheld = await withheldFor(db, r.classification, seg.parts, userId);
      const contact = await contactOf(db, userId);
      const ch = (c: Channel) => {
        if (!enabled[c as "EMAIL" | "SMS"]) return { will: false, reason: "Channel not enabled." };
        if (withheld[c]) return { will: false, reason: withheld[c]! };
        const addr = c === "EMAIL" ? contact?.email : contact?.phone;
        return addr ? { will: true, reason: null } : { will: false, reason: `No valid ${c === "EMAIL" ? "email address" : "mobile number"} on the personnel record.` };
      };
      recipients.push({ positionId, office, userId, name, channels: { IN_APP: { will: true, reason: null }, EMAIL: ch("EMAIL"), SMS: ch("SMS") } });
    }
  }
  const smsRecipients = recipients.filter((x) => x.channels.SMS.will).length;
  const bal = Number(await setting(db, "sms.last_balance"));
  return {
    classification: r.classification, permitted: (await channelPolicy(db))[r.classification as Classification] ?? [], subject, text,
    sms: { encoding: seg.encoding, characters: seg.characters, parts: seg.parts, perPart: seg.perPart, recipients: smsRecipients, credits: seg.parts * smsRecipients },
    maxParts: await smsMaxParts(db), balance: (await setting(db, "sms.last_balance")) !== "" && Number.isFinite(bal) ? bal : null, recipients,
  };
}

// ── Sending ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SendInput {
  reportId: string; report: ReportForMessage; kind: MessageKind; template: string; sender: Sender; note?: string | null;
  positionIds: string[]; keySuffix: string;
}

/**
 * Records one DIR send and raises, for every holder of each receiving office (except the sender), one event with its
 * IN_APP, EMAIL and SMS deliveries. Call inside the business transaction: nothing is sent until it commits.
 * Idempotent per office and recipient through the event key.
 */
export async function sendDirMessage(db: DB, s: SendInput): Promise<string> {
  const sentAt = nowIso();
  const { subject, text } = composeDirMessage(s.report, s.kind, s.sender, sentAt, s.note);
  const hash = sha256(text);
  const seg = smsSegments(text);
  const messageId = newId("drm");
  await run(db, `INSERT INTO daily_report_messages (id, report_id, kind, sender_user_id, sender_designation, classification, subject, body_text, body_sha256, sms_encoding, sms_parts, created_at)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, messageId, s.reportId, s.kind, s.sender.userId, `${s.sender.name}, ${s.sender.designation}`.slice(0, 300), s.report.classification, subject, text, hash, seg.encoding, seg.parts, sentAt);
  const summary: Array<{ userId: string; positionId: string; withheld: string[] }> = [];
  for (const positionId of s.positionIds) {
    const recipient = await one<{ id: string }>(db, "SELECT id FROM daily_report_recipients WHERE report_id = ? AND position_id = ?", s.reportId, positionId);
    if (!recipient) continue;
    for (const userId of await holdersOf(db, positionId, "ACKNOWLEDGE")) {
      if (userId === s.sender.userId) continue;
      const withhold = await withheldFor(db, s.report.classification, seg.parts, userId);
      const eventKey = `dir:${s.reportId}:${s.keySuffix}:${positionId}:${userId}`;
      const raised = await raise(db, {
        template: s.template, data: { reference: s.report.reference, reportingDate: s.report.reporting_date, senderDesignation: s.sender.designation },
        eventKey, userId, link: `/app/dir/${s.reportId}`, category: "DAILY_REPORT", sourceType: "dir_message", sourceId: messageId,
        content: { subject, text, sha256: hash }, withhold, trackInApp: true, inApp: { title: subject, body: text },
      });
      if (!raised) continue;
      const ev = await one<{ id: string }>(db, "SELECT id FROM notification_events WHERE event_key = ?", eventKey.slice(0, 160));
      await run(db, "INSERT IGNORE INTO daily_report_message_targets (id, message_id, recipient_id, position_id, user_id, event_id, created_at) VALUES (?,?,?,?,?,?,?)",
        newId("drt"), messageId, recipient.id, positionId, userId, ev?.id ?? null, sentAt);
      summary.push({ userId, positionId, withheld: Object.keys(withhold) });
    }
  }
  await audit(db, { actorId: s.sender.userId, action: "dir.message.send", category: "BUSINESS", entityType: "daily_report", entityId: s.reportId,
    details: { messageId, reference: s.report.reference, kind: s.kind, classification: s.report.classification, sha256: hash, smsParts: seg.parts, smsEncoding: seg.encoding, recipients: summary } });
  return messageId;
}

/**
 * Send-time check (called by the dispatcher for every EMAIL/SMS delivery of a DIR message). Returns the address to
 * use now, or why the delivery must not go: the text changed (integrity), the recipient left the office or the
 * service, the policy no longer permits the channel, or the contact detail is gone.
 */
export async function dirSendCheck(db: DB, eventId: string, channel: Channel, text: string, eventHash: string | null): Promise<SendCheck> {
  const t = await one<{ user_id: string; position_id: string; body_sha256: string; classification: string; sms_parts: number; status: string | null }>(db,
    `SELECT t.user_id, t.position_id, m.body_sha256, m.classification, m.sms_parts, u.status FROM daily_report_message_targets t JOIN daily_report_messages m ON m.id = t.message_id
       LEFT JOIN users u ON u.id = t.user_id WHERE t.event_id = ?`, eventId);
  if (!t) return { ok: false, status: "PERMANENTLY_FAILED", reason: "No Daily Incident Report message is recorded for this delivery." };
  if (sha256(text) !== t.body_sha256 || eventHash !== t.body_sha256) return { ok: false, status: "PERMANENTLY_FAILED", reason: "Integrity check failed: the text differs from the authoritative report message. Not sent." };
  if (t.status !== "ACTIVE") return { ok: false, status: "WITHHELD", reason: "The recipient's account is no longer active." };
  if (!(await holdersOf(db, t.position_id, "ACKNOWLEDGE")).includes(t.user_id)) return { ok: false, status: "WITHHELD", reason: "The recipient no longer holds the receiving office." };
  const withheld = await withheldFor(db, t.classification, t.sms_parts, t.user_id);
  if (withheld[channel]) return { ok: false, status: "WITHHELD", reason: withheld[channel]! };
  const c = await contactOf(db, t.user_id);
  const address = channel === "EMAIL" ? c?.email : c?.phone;
  if (!address) return { ok: false, status: "SKIPPED", reason: `No valid ${channel === "EMAIL" ? "email address" : "mobile number"} on the recipient's personnel record.` };
  return { ok: true, address };
}

// ── Delivery status for the DIR page and retry ────────────────────────────────────────────────────────────────────

const RETRYABLE = ["FAILED", "PERMANENTLY_FAILED", "CANCELLED", "SKIPPED"];

/**
 * What a channel status means for the reader of the DIR page. Provider acceptance is never presented as receipt:
 * Smartfore reports only that the network accepted the SMS (no handset receipts); SMTP acceptance is the mail
 * server's, not the reader's.
 */
export function deliveryLabel(channel: DirChannel, status: string, provider: string | null): { label: string; tone: "ok" | "warn" | "err" | "info" | "neutral" } {
  if (channel === "IN_APP") return { label: "In the recipient's DIR inbox", tone: "ok" };
  const sms = channel === "SMS";
  switch (status) {
    case "QUEUED": return { label: "Queued", tone: "warn" };
    case "PROCESSING": return { label: "Sending", tone: "warn" };
    case "SUBMITTED": return { label: "Submitted to the provider; network status awaited", tone: "warn" };
    case "PROVIDER_ACCEPTED": return sms
      ? { label: provider === "SMARTFORE" ? "Accepted by the network (no handset receipt available)" : "Accepted by the provider (handset receipt not yet reported)", tone: "ok" }
      : { label: "Accepted by the mail server", tone: "ok" };
    case "DELIVERED": return { label: sms ? "Delivered to the handset (provider receipt)" : "Delivered", tone: "ok" };
    case "RETRY_PENDING": return { label: "Retrying", tone: "warn" };
    case "FAILED": return { label: sms ? "Failed (network did not accept)" : "Failed", tone: "err" };
    case "PERMANENTLY_FAILED": return { label: "Failed", tone: "err" };
    case "CANCELLED": return { label: "Cancelled", tone: "neutral" };
    case "UNKNOWN": return { label: "Outcome unknown", tone: "neutral" };
    case "WITHHELD": return { label: "Withheld by policy", tone: "info" };
    case "SKIPPED": return { label: "Not sent", tone: "neutral" };
    default: return { label: status, tone: "neutral" };
  }
}
export interface ChannelState { deliveryId: string; status: string; provider: string | null; providerRef: string | null; attempts: number; lastAttemptAt: string | null; submittedAt: string | null; error: string | null; addressHint: string | null; canRetry: boolean }
export interface MessageDelivery {
  messageId: string; kind: MessageKind; sentAt: string; senderName: string; classification: string; smsParts: number; smsEncoding: string;
  recipients: Array<{ userId: string; name: string; office: string; channels: Partial<Record<DirChannel, ChannelState>> }>;
}

/**
 * Per-channel delivery of each DIR send. The reporting officer and the platform's technical monitoring see every
 * recipient; a sender sees the recipients of what they sent; a recipient sees their own deliveries. The caller has
 * already established that the actor may see the report (`getReport`).
 */
export async function dirDeliveries(db: DB, actor: Actor, reportId: string, reporterUserId: string): Promise<MessageDelivery[]> {
  const all_ = reporterUserId === actor.userId || hasPermission(actor, "platform.view");
  const rows = await all<{ message_id: string; kind: MessageKind; created_at: string; sender_user_id: string; sender_name: string; classification: string; sms_parts: number; sms_encoding: string;
    user_id: string; recipient_name: string; office: string; delivery_id: string | null; channel: DirChannel | null; status: string | null; provider: string | null; provider_ref: string | null;
    attempts: number | null; last_error: string | null; address: string | null; submitted_at: string | null; last_attempt_at: string | null }>(db,
    `SELECT m.id AS message_id, m.kind, m.created_at, m.sender_user_id, su.display_name AS sender_name, m.classification, m.sms_parts, m.sms_encoding,
            t.user_id, u.display_name AS recipient_name, p.title AS office, d.id AS delivery_id, d.channel, d.status, d.provider, d.provider_ref, d.attempts, d.last_error, d.address, d.submitted_at,
            (SELECT MAX(a.started_at) FROM notification_delivery_attempts a WHERE a.delivery_id = d.id) AS last_attempt_at
       FROM daily_report_messages m JOIN users su ON su.id = m.sender_user_id JOIN daily_report_message_targets t ON t.message_id = m.id JOIN users u ON u.id = t.user_id
       JOIN command_positions p ON p.id = t.position_id LEFT JOIN notification_deliveries d ON d.event_id = t.event_id
      WHERE m.report_id = ? ${all_ ? "" : "AND (t.user_id = ? OR m.sender_user_id = ?)"} ORDER BY m.created_at, p.title, u.display_name, d.channel`,
    ...(all_ ? [reportId] : [reportId, actor.userId, actor.userId]));
  const canConfigure = hasPermission(actor, "platform.configure");
  const out = new Map<string, MessageDelivery>();
  for (const r of rows) {
    let m = out.get(r.message_id);
    if (!m) out.set(r.message_id, m = { messageId: r.message_id, kind: r.kind, sentAt: r.created_at, senderName: r.sender_name, classification: r.classification, smsParts: Number(r.sms_parts), smsEncoding: r.sms_encoding, recipients: [] });
    let x = m.recipients.find((y) => y.userId === r.user_id && y.office === r.office);
    if (!x) m.recipients.push(x = { userId: r.user_id, name: r.recipient_name, office: r.office, channels: {} });
    if (r.delivery_id && r.channel) x.channels[r.channel] = {
      deliveryId: r.delivery_id, status: r.status!, provider: r.provider, providerRef: r.provider_ref, attempts: Number(r.attempts ?? 0), lastAttemptAt: r.last_attempt_at, submittedAt: r.submitted_at,
      error: r.last_error, addressHint: maskAddress(r.address),
      canRetry: r.channel !== "IN_APP" && RETRYABLE.includes(r.status!) && (r.sender_user_id === actor.userId || canConfigure),
    };
  }
  return [...out.values()];
}

/**
 * Retries one failed EMAIL or SMS delivery of a DIR message: only that channel, for that recipient (a successful
 * channel is never sent again). Allowed to the officer who sent the message and to the platform owner. The send-time
 * check runs again before anything is sent. Atomic: a second click finds nothing to retry.
 */
export async function retryDirDelivery(db: DB, actor: Actor, deliveryId: string) {
  const d = await one<{ channel: DirChannel; status: string; sender_user_id: string; report_id: string; reference: string }>(db,
    `SELECT d.channel, d.status, m.sender_user_id, m.report_id, r.reference FROM notification_deliveries d JOIN daily_report_message_targets t ON t.event_id = d.event_id
       JOIN daily_report_messages m ON m.id = t.message_id JOIN daily_reports r ON r.id = m.report_id WHERE d.id = ?`, deliveryId);
  if (!d || d.channel === "IN_APP") throw invalid("Unknown delivery.");
  if (d.sender_user_id !== actor.userId && !hasPermission(actor, "platform.configure")) {
    await audit(db, { actorId: actor.userId, action: "dir.delivery.retry", outcome: "DENIED", category: "SECURITY", entityType: "notification_delivery", entityId: deliveryId });
    throw forbidden("Only the officer who sent this message, or the platform owner, can retry its delivery.");
  }
  if (!RETRYABLE.includes(d.status)) throw conflict("This delivery is not in a failed state; it is not sent again.");
  if (!(await channelEnabled(db, d.channel))) throw invalid(`${d.channel === "SMS" ? "SMS" : "Email"} is not enabled.`);
  const t = nowIso();
  const done = await run(db, `UPDATE notification_deliveries SET status = 'RETRY_PENDING', next_attempt_at = ?, claim_token = NULL, updated_at = ? WHERE id = ? AND status IN (${RETRYABLE.map(() => "?").join(",")})`,
    t, t, deliveryId, ...RETRYABLE);
  if (!done.changes) throw conflict("This delivery has already been queued again.");
  await audit(db, { actorId: actor.userId, action: "dir.delivery.retry", category: "BUSINESS", entityType: "notification_delivery", entityId: deliveryId,
    details: { channel: d.channel, previous: d.status, reportId: d.report_id, reference: d.reference } });
}
