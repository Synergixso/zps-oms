/**
 * Unified notification engine: in-application, email and SMS (DEC-107).
 *
 * Flow
 *  1. A business module calls `raise(db, …)` inside its own transaction. The engine writes the in-application notice
 *     (via `core.notify`), one `notification_events` row (idempotent on `event_key`) and one delivery row per external
 *     channel (EMAIL, SMS). Nothing is sent inside the business transaction: if it rolls back, no message exists.
 *  2. The `notifications.dispatch` job claims due deliveries (claim token), sends them through the provider adapters
 *     and records every attempt. Each channel succeeds, retries (exponential back-off) or fails on its own; a
 *     delivery that succeeded is never sent again; a delivery left PROCESSING by a crash is recovered after 10 minutes.
 *  3. Delivery status: Beem is polled (`notifications.delivery-status` job); Africa's Talking pushes reports to the
 *     callback route, authenticated by a secret token.
 *
 * Recipient contact details come from the officer's personnel record (email, phone). When a detail is missing or
 * invalid, the in-application notice still exists, the delivery is recorded as SKIPPED with the reason, and a task
 * goes to the personnel administrators of the officer's unit to correct it.
 *
 * Delivery semantics: at least once. If the process stops after a provider accepted a message but before the
 * acceptance was recorded, that one message may be sent twice after recovery; every other path is exactly once.
 *
 * Authorisation: configuration and test messages need `platform.configure` (platform owner); the delivery log needs
 * `platform.view`. Secrets are never read from or written to the database.
 */
import { z } from "zod";
import type { DB } from "../db/connection";
import { all, one, run, tx } from "../db/connection";
import { audit } from "./audit";
import { forbidden, invalid, newId, notify, now, nowIso, type NotificationCategory } from "./core";
import { type Actor, hasPermission, requirePermission } from "./policy";
import { render, renderOverride, TEMPLATES, validateOverride, type TemplateData } from "./notification-templates";
import { ChannelError, sendEmail, smtpConfig, smtpProblems, testSmtpConnection } from "../integrations/email";
import { africasTalkingState, beemDeliveryState, normalisePhone, providerProblems, sendSms, smartforeBalance, smartforeSendStatus, smsConfig, smsProblems, SMARTFORE_KEY, SMS_PROVIDERS, type DeliveryState } from "../integrations/sms";
import { masterKey, secretStatus, storeSecret } from "../lib/secrets";
import { isProduction } from "../lib/environment";

export type Channel = "EMAIL" | "SMS";
export const DELIVERY_STATUS: Record<string, string> = {
  QUEUED: "Queued", PROCESSING: "Processing", SUBMITTED: "Submitted to provider", PROVIDER_ACCEPTED: "Provider / network accepted", DELIVERED: "Delivered (handset receipt)",
  FAILED: "Failed (not delivered)", RETRY_PENDING: "Retry pending", PERMANENTLY_FAILED: "Permanently failed", SKIPPED: "Not sent", CANCELLED: "Cancelled", UNKNOWN: "Outcome unknown", WITHHELD: "Withheld by policy",
};
const STALE_CLAIM_MS = 10 * 60_000;

async function settingValue(db: DB, key: string): Promise<string> {
  return (await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = ?", key))?.value ?? "";
}
export async function channelEnabled(db: DB, ch: Channel) { return (await settingValue(db, ch === "EMAIL" ? "notify.email.enabled" : "notify.sms.enabled")) === "1"; }
async function maxAttempts(db: DB) { const n = Number(await settingValue(db, "notify.max_attempts")); return Number.isFinite(n) && n >= 1 && n <= 20 ? n : 5; }
/** Back-off before attempt n+1: 1, 2, 4, 8 … minutes, capped at 6 hours. */
export const backoffMs = (attempts: number) => Math.min(2 ** Math.max(0, attempts - 1), 360) * 60_000;

export interface RaiseInput {
  template: string; data: TemplateData; eventKey: string;
  userId?: string | null; personnelId?: string | null; link?: string | null;
  category?: NotificationCategory; sourceType?: string; sourceId?: string;
  /** In-application title and body (may say more than email/SMS, because the application enforces access). */
  inApp?: { title: string; body: string } | null;
  /**
   * Full-content message (DEC-111, Daily Incident Reports only): email and SMS carry exactly this text instead of a
   * rendered template, and its SHA-256 is stored so the dispatcher can prove that what it sends is what was composed.
   */
  content?: { subject: string; text: string; sha256: string };
  /** Channels refused by policy for this event, with the reason: recorded as WITHHELD, never sent, never replaced. */
  withhold?: Partial<Record<Channel, string>>;
  /** Also record the in-application delivery as its own channel row (IN_APP), for per-channel tracking. */
  trackInApp?: boolean;
}

/** Users holding `perm` over `unitId` (directly or through SUBTREE/NATIONAL coverage) — for routing contact-detail fixes. */
export async function usersHoldingPermissionAt(db: DB, perm: string, unitId: string): Promise<string[]> {
  const t = nowIso();
  return (await all<{ user_id: string }>(db, `SELECT DISTINCT ra.user_id FROM role_assignments ra JOIN users u ON u.id = ra.user_id AND u.status = 'ACTIVE'
      JOIN role_permissions rp ON rp.role_code = ra.role_code AND rp.permission = ? JOIN org_unit_closure c ON c.ancestor_id = ra.org_unit_id AND c.descendant_id = ?
     WHERE ra.revoked_at IS NULL AND ra.valid_from <= ? AND (ra.valid_to IS NULL OR ra.valid_to > ?) AND (c.depth = 0 OR rp.coverage IN ('SUBTREE','NATIONAL'))`, perm, unitId, t, t)).map((r) => r.user_id);
}

/**
 * Raises one notification event for one recipient (a user, or an officer's personnel record when the officer has no
 * account). Idempotent: the same `eventKey` never produces a second event or delivery. Call inside the business
 * transaction. Returns false when the event already existed.
 */
export async function raise(db: DB, input: RaiseInput): Promise<boolean> {
  const t = nowIso();
  let personnelId = input.personnelId ?? null;
  if (!personnelId && input.userId) personnelId = (await one<{ p: string | null }>(db, "SELECT personnel_id AS p FROM users WHERE id = ?", input.userId))?.p ?? null;
  const userId = input.userId ?? (personnelId ? (await one<{ id: string }>(db, "SELECT id FROM users WHERE personnel_id = ? AND status = 'ACTIVE' LIMIT 1", personnelId))?.id ?? null : null);
  if (!userId && !personnelId) return false;
  const key = input.eventKey.slice(0, 160);
  if (await one(db, "SELECT id FROM notification_events WHERE event_key = ?", key)) return false;

  const baseUrl = await settingValue(db, "notify.app_base_url");
  const r = input.content
    ? { subject: input.content.subject.slice(0, 200), email: input.content.text, sms: input.content.text }
    : await renderWithOverrides(db, input.template, input.data, input.link ?? null, baseUrl);
  let notificationId: string | null = null;
  if (userId && input.inApp !== null) {
    const inApp = input.inApp ?? { title: r.subject, body: r.sms };
    await notify(db, userId, inApp.title.slice(0, 200), inApp.body, input.link ?? undefined, { category: input.category ?? "GENERAL", dedupeKey: key });
    notificationId = (await one<{ id: string }>(db, "SELECT id FROM notifications WHERE dedupe_key = ?", `${key}|${userId}`.slice(0, 160)))?.id ?? null;
  }
  const eventId = newId("nev");
  const ins = await run(db, `INSERT IGNORE INTO notification_events (id, event_key, template_code, user_id, personnel_id, notification_id, subject, email_text, sms_text, content_sha256, link, source_type, source_id, created_at)
                              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, eventId, key, input.template, userId, personnelId, notificationId, r.subject, r.email, r.sms, input.content?.sha256 ?? null,
    input.link ?? null, input.sourceType ?? null, input.sourceId ?? null, t);
  if (!ins.changes) return false;
  if (input.trackInApp && userId) {
    await run(db, `INSERT INTO notification_deliveries (id, event_id, channel, address, status, attempts, next_attempt_at, provider, submitted_at, delivered_at, created_at, updated_at)
                   VALUES (?,?,'IN_APP',NULL,'DELIVERED',0,?,'ZPS-OMS',?,?,?,?)`, newId("ndl"), eventId, t, t, t, t, t);
  }

  const contact = personnelId ? await one<{ email: string | null; phone: string | null; home_unit_id: string }>(db, "SELECT email, phone, home_unit_id FROM personnel_records WHERE id = ?", personnelId) : null;
  const country = (await smsConfig(db)).countryCode;
  for (const ch of ["EMAIL", "SMS"] as Channel[]) {
    const enabled = await channelEnabled(db, ch);
    const raw = ch === "EMAIL" ? contact?.email ?? null : contact?.phone ?? null;
    const address = ch === "EMAIL" ? (raw && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim()) && !raw.trim().endsWith(".invalid") ? raw.trim() : null) : normalisePhone(raw, country);
    let status = "QUEUED", error: string | null = null;
    if (!enabled) { status = "SKIPPED"; error = "Channel disabled."; }
    else if (input.withhold?.[ch]) { status = "WITHHELD"; error = input.withhold[ch]!.slice(0, 300); }
    else if (!contact) { status = "SKIPPED"; error = "The recipient has no personnel record."; }
    else if (!address) {
      status = "SKIPPED"; error = raw ? `The ${ch === "EMAIL" ? "email address" : "phone number"} on the personnel record is not valid.` : `No ${ch === "EMAIL" ? "email address" : "phone number"} on the personnel record.`;
      // Route the correction through personnel administration (one task per officer and channel).
      const { createTaskOnce } = await import("./tasks");
      for (const admin of await usersHoldingPermissionAt(db, "personnel.edit", contact.home_unit_id)) {
        await createTaskOnce(db, { userId: admin, title: `Contact details needed: ${ch === "EMAIL" ? "email address" : "mobile number"}`, body: "An officer in your scope could not receive an official notification because a contact detail is missing or invalid.",
          link: `/app/personnel/${personnelId}`, sourceKey: `contact-fix:${personnelId}:${ch}:${admin}` });
      }
    }
    await run(db, `INSERT INTO notification_deliveries (id, event_id, channel, address, status, attempts, next_attempt_at, last_error, created_at, updated_at) VALUES (?,?,?,?,?,0,?,?,?,?)`,
      newId("ndl"), eventId, ch, address, status, t, error, t, t);
  }
  return true;
}

/**
 * Email/SMS for an event that already has its in-application notice (raised by the module with `notify`): creates the
 * event and its deliveries without a second in-application notice. Idempotent on `eventKey`.
 */
export async function externalNotice(db: DB, userId: string, template: string, data: TemplateData, eventKey: string, link: string | null, category: NotificationCategory = "GENERAL", source?: { type: string; id: string }) {
  return raise(db, { template, data, eventKey, userId, link, category, inApp: null, sourceType: source?.type, sourceId: source?.id });
}

// ── Dispatch ──────────────────────────────────────────────────────────────────────────────────────────────────────

interface DeliveryRow { id: string; event_id: string; channel: Channel; address: string | null; attempts: number; subject: string; email_text: string; sms_text: string; source_type: string | null; content_sha256: string | null }

/** Result of a send-time check by the module that owns an event (DEC-111): send (to this address), or withhold. */
export type SendCheck = { ok: true; address: string } | { ok: false; status: "WITHHELD" | "SKIPPED" | "PERMANENTLY_FAILED"; reason: string };

/** Send-time checks for full-content events: authorisation, policy and integrity are re-verified just before sending. */
async function sendTimeCheck(db: DB, d: DeliveryRow): Promise<SendCheck | null> {
  if (d.source_type !== "dir_message") return null;
  const { dirSendCheck } = await import("./dir-delivery");
  return dirSendCheck(db, d.event_id, d.channel, d.channel === "EMAIL" ? d.email_text : d.sms_text, d.content_sha256);
}

/** SMS provider limits from settings (Smartfore documents 120 requests/minute; new accounts 500 messages/day). */
async function smsLimits(db: DB) {
  const n = async (k: string, d: number) => { const v = Number(await settingValue(db, k)); return Number.isFinite(v) && v > 0 ? v : d; };
  return { perMinute: await n("sms.rate_per_minute", 100), perDay: await n("sms.daily_limit", 500) };
}
/** When an SMS must wait for a provider limit, the time it may next be tried (ISO), else null. */
async function smsDeferral(db: DB, l: { perMinute: number; perDay: number }): Promise<string | null> {
  const t = now();
  const lastMinute = Number((await one<{ c: number }>(db, `SELECT COUNT(*) AS c FROM notification_delivery_attempts a JOIN notification_deliveries d ON d.id = a.delivery_id
      WHERE d.channel = 'SMS' AND a.started_at >= ?`, new Date(t.getTime() - 60_000).toISOString()))?.c ?? 0);
  if (lastMinute >= l.perMinute) return new Date(t.getTime() + 60_000).toISOString();
  // The provider's daily limit is counted per Lusaka day (UTC+2): from 22:00 UTC of the previous day.
  const lusakaMidnight = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), -2) + (t.getUTCHours() >= 22 ? 86400_000 : 0));
  const today_ = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM notification_deliveries WHERE channel = 'SMS' AND submitted_at >= ?", lusakaMidnight.toISOString()))?.c ?? 0);
  if (today_ >= l.perDay) return new Date(lusakaMidnight.getTime() + 86400_000 + 60_000).toISOString();
  return null;
}
/**
 * Tells technical administrators (platform.view, in the application only — never by SMS about SMS) that a provider
 * failed at account or service level. Once per channel, error code and day.
 */
async function alertTechnical(db: DB, channel: Channel, err: ChannelError) {
  const hq = await one<{ id: string }>(db, "SELECT id FROM org_units WHERE unit_type = 'SERVICE_HQ' LIMIT 1");
  if (!hq) return;
  for (const u of await usersHoldingPermissionAt(db, "platform.view", hq.id)) {
    await notify(db, u, `${channel === "SMS" ? "SMS" : "Email"} provider problem`, err.message.slice(0, 300), "/app/platform/notifications",
      { category: "SYSTEM", dedupeKey: `provider-alert:${channel}:${err.code ?? "error"}:${nowIso().slice(0, 10)}` });
  }
}

/** Sends due deliveries. Returns counts. Safe to run concurrently with itself (claims are exclusive). */
export async function dispatchDue(db: DB, limit = 50): Promise<{ sent: number; retry: number; failed: number; recovered: number }> {
  const t = nowIso();
  // Recovery after downtime: a claim older than 10 minutes belongs to a process that stopped.
  const recovered = (await run(db, "UPDATE notification_deliveries SET status = 'RETRY_PENDING', claim_token = NULL, updated_at = ? WHERE status = 'PROCESSING' AND claimed_at < ?",
    t, new Date(now().getTime() - STALE_CLAIM_MS).toISOString())).changes;
  const claim = newId("clm");
  await run(db, `UPDATE notification_deliveries SET status = 'PROCESSING', claim_token = ?, claimed_at = ?, updated_at = ?
                  WHERE status IN ('QUEUED','RETRY_PENDING') AND next_attempt_at <= ? ORDER BY next_attempt_at LIMIT ${Math.max(1, Math.min(500, limit))}`, claim, t, t, t);
  const rows = await all<DeliveryRow>(db, `SELECT d.id, d.event_id, d.channel, d.address, d.attempts, e.subject, e.email_text, e.sms_text, e.source_type, e.content_sha256
      FROM notification_deliveries d JOIN notification_events e ON e.id = d.event_id WHERE d.claim_token = ?`, claim);
  const max = await maxAttempts(db);
  const limits = await smsLimits(db);
  let sent = 0, retry = 0, failed = 0;
  for (const d of rows) {
    const started = nowIso();
    const attempt = d.attempts + 1;
    if (!(await channelEnabled(db, d.channel))) {
      await run(db, "UPDATE notification_deliveries SET status = 'SKIPPED', last_error = 'Channel disabled before sending.', claim_token = NULL, updated_at = ? WHERE id = ?", nowIso(), d.id);
      continue;
    }
    // Provider limits (requests per minute, daily account limit): defer without consuming an attempt.
    if (d.channel === "SMS") {
      const wait = await smsDeferral(db, limits);
      if (wait) {
        await run(db, "UPDATE notification_deliveries SET status = 'RETRY_PENDING', next_attempt_at = ?, claim_token = NULL, updated_at = ? WHERE id = ?", wait, nowIso(), d.id);
        retry++;
        continue;
      }
    }
    const check = await sendTimeCheck(db, d);
    if (check && !check.ok) {
      await run(db, "UPDATE notification_deliveries SET status = ?, last_error = ?, claim_token = NULL, updated_at = ? WHERE id = ?", check.status, check.reason.slice(0, 300), nowIso(), d.id);
      await audit(db, { actorId: null, action: "notify.delivery.withheld", category: "SECURITY", entityType: "notification_delivery", entityId: d.id, details: { channel: d.channel, status: check.status, reason: check.reason.slice(0, 300) } });
      failed++;
      continue;
    }
    const address = check?.ok ? check.address : d.address!;
    if (address !== d.address) await run(db, "UPDATE notification_deliveries SET address = ? WHERE id = ?", address, d.id);
    try {
      const res = d.channel === "EMAIL"
        ? await sendEmail(db, { to: address, subject: d.subject, text: d.email_text }).then((r) => ({ provider: "SMTP", reference: r.messageId, response: r.response }))
        // The provider reference names the delivery and the attempt (unique per attempt, at most 60 characters).
        : await sendSms(db, address, d.sms_text, `${d.id}.${attempt}`);
      // Smartfore only queues the message (SUBMITTED); network acceptance is confirmed later by the send-status job.
      const state = "state" in res && res.state === "SUBMITTED" ? "SUBMITTED" : "PROVIDER_ACCEPTED";
      await tx(db, async (c) => {
        await run(c, `UPDATE notification_deliveries SET status = ?, provider = ?, provider_ref = ?, attempts = ?, submitted_at = ?, provider_response = ?, last_error = NULL, claim_token = NULL, updated_at = ? WHERE id = ?`,
          state, res.provider, res.reference, attempt, nowIso(), res.response?.slice(0, 500) ?? null, nowIso(), d.id);
        await run(c, "INSERT INTO notification_delivery_attempts (id, delivery_id, attempt_no, started_at, finished_at, outcome, provider_response) VALUES (?,?,?,?,?,?,?)", newId("nda"), d.id, attempt, started, nowIso(), state === "SUBMITTED" ? "SUBMITTED" : "ACCEPTED", res.response?.slice(0, 500) ?? null);
      });
      sent++;
    } catch (e) {
      const err = e instanceof ChannelError ? e : new ChannelError(e instanceof Error ? e.message.slice(0, 300) : "Unexpected error", false);
      const final = err.permanent || attempt >= max;
      await tx(db, async (c) => {
        await run(c, `UPDATE notification_deliveries SET status = ?, attempts = ?, last_error = ?, provider_response = ?, next_attempt_at = ?, claim_token = NULL, updated_at = ? WHERE id = ?`,
          final ? "PERMANENTLY_FAILED" : "RETRY_PENDING", attempt, err.message.slice(0, 300), err.providerResponse?.slice(0, 500) ?? null,
          new Date(now().getTime() + backoffMs(attempt)).toISOString(), nowIso(), d.id);
        await run(c, "INSERT INTO notification_delivery_attempts (id, delivery_id, attempt_no, started_at, finished_at, outcome, error, provider_response) VALUES (?,?,?,?,?,?,?,?)",
          newId("nda"), d.id, attempt, started, nowIso(), err.permanent ? "PERMANENT_ERROR" : "RETRYABLE_ERROR", err.message.slice(0, 300), err.providerResponse?.slice(0, 500) ?? null);
      });
      if (final) failed++; else retry++;
      if (err.accountLevel) await alertTechnical(db, d.channel, err);
    }
  }
  return { sent, retry, failed, recovered };
}

async function recordDeliveryState(db: DB, id: string, state: DeliveryState, response: string) {
  if (state === "PENDING") return false;
  const d = await one<{ attempts: number; status: string }>(db, "SELECT attempts, status FROM notification_deliveries WHERE id = ?", id);
  if (!d || d.status !== "PROVIDER_ACCEPTED") return false;
  await tx(db, async (c) => {
    await run(c, `UPDATE notification_deliveries SET status = ?, delivered_at = ?, provider_response = ?, updated_at = ? WHERE id = ? AND status = 'PROVIDER_ACCEPTED'`,
      state === "DELIVERED" ? "DELIVERED" : "FAILED", state === "DELIVERED" ? nowIso() : null, response.slice(0, 500), nowIso(), id);
    await run(c, "INSERT IGNORE INTO notification_delivery_attempts (id, delivery_id, attempt_no, started_at, finished_at, outcome, provider_response) VALUES (?,?,?,?,?,?,?)",
      newId("nda"), id, d.attempts, nowIso(), nowIso(), state === "DELIVERED" ? "DELIVERED" : "UNDELIVERED", response.slice(0, 500));
  });
  return true;
}

/**
 * Delivery status: Beem SMS (pulled 5 minutes to 48 hours after acceptance) and Smartfore sends. Smartfore reports only
 * whether the NETWORK accepted the message (`sent`) or it failed: SUBMITTED becomes PROVIDER_ACCEPTED, FAILED or
 * CANCELLED — never DELIVERED. A send still unresolved after 48 hours becomes UNKNOWN. Each Smartfore delivery is
 * checked at most every `sms.status_poll_minutes`.
 */
export async function pollDeliveryStatus(db: DB, limit = 50): Promise<number> {
  const t = now().getTime();
  let resolved = 0;
  const every = Math.max(1, Number(await settingValue(db, "sms.status_poll_minutes")) || 10);
  const sf = await all<{ id: string; provider_ref: string; submitted_at: string; attempts: number }>(db,
    `SELECT id, provider_ref, submitted_at, attempts FROM notification_deliveries WHERE channel = 'SMS' AND provider = 'SMARTFORE' AND status = 'SUBMITTED' AND provider_ref IS NOT NULL
        AND updated_at <= ? ORDER BY updated_at LIMIT ${Math.max(1, Math.min(200, limit))}`, new Date(t - every * 60_000).toISOString());
  for (const r of sf) {
    let next: "PROVIDER_ACCEPTED" | "FAILED" | "CANCELLED" | "UNKNOWN" | null = null;
    let detail = "";
    try {
      const st = await smartforeSendStatus(db, r.provider_ref);
      detail = `Smartfore send ${r.provider_ref}: ${st.status}, sent ${st.sent}, failed ${st.failed}`;
      if (st.status === "cancelled") next = "CANCELLED";
      else if (st.sent > 0) next = "PROVIDER_ACCEPTED";
      else if (st.failed > 0) next = "FAILED";
      else if (st.status === "done") next = "UNKNOWN";
    } catch { /* provider unreachable: try again later */ }
    if (!next && Date.parse(r.submitted_at) < t - 48 * 3600_000) { next = "UNKNOWN"; detail = "No outcome reported within 48 hours."; }
    if (next) {
      await tx(db, async (c) => {
        await run(c, "UPDATE notification_deliveries SET status = ?, provider_response = ?, updated_at = ? WHERE id = ? AND status = 'SUBMITTED'", next, detail.slice(0, 500), nowIso(), r.id);
        await run(c, "INSERT IGNORE INTO notification_delivery_attempts (id, delivery_id, attempt_no, started_at, finished_at, outcome, provider_response) VALUES (?,?,?,?,?,?,?)",
          newId("nda"), r.id, r.attempts, nowIso(), nowIso(), next === "PROVIDER_ACCEPTED" ? "ACCEPTED" : next === "FAILED" ? "UNDELIVERED" : next, detail.slice(0, 500));
      });
      resolved++;
    } else await run(db, "UPDATE notification_deliveries SET updated_at = ? WHERE id = ?", nowIso(), r.id);
  }
  const rows = await all<{ id: string; address: string; provider_ref: string }>(db,
    `SELECT id, address, provider_ref FROM notification_deliveries WHERE channel = 'SMS' AND provider = 'BEEM' AND status = 'PROVIDER_ACCEPTED' AND provider_ref IS NOT NULL
        AND submitted_at <= ? AND submitted_at >= ? ORDER BY submitted_at LIMIT ${Math.max(1, Math.min(200, limit))}`,
    new Date(t - 5 * 60_000).toISOString(), new Date(t - 48 * 3600_000).toISOString());
  let n = 0;
  for (const r of rows) {
    try {
      const s = await beemDeliveryState(db, r.address, r.provider_ref);
      if (s && (await recordDeliveryState(db, r.id, s, `Beem delivery report: ${s}`))) n++;
    } catch { /* provider unreachable: try again on the next run */ }
  }
  return n + resolved;
}

/**
 * Africa's Talking delivery-report callback (form fields id, status, failureReason). The route authenticates the
 * request by the secret token in its URL before calling this. Unknown ids are ignored (no information is returned).
 */
export async function recordAfricasTalkingReport(db: DB, fields: { id?: string; status?: string; failureReason?: string }) {
  if (!fields.id || !fields.status) return false;
  const d = await one<{ id: string }>(db, "SELECT id FROM notification_deliveries WHERE provider = 'AFRICASTALKING' AND provider_ref = ?", fields.id.slice(0, 120));
  if (!d) return false;
  return recordDeliveryState(db, d.id, africasTalkingState(fields.status), `Africa's Talking: ${fields.status}${fields.failureReason ? ` (${fields.failureReason})` : ""}`);
}

// ── Configuration (platform owner) ────────────────────────────────────────────────────────────────────────────────

export const configSchema = z.object({
  emailEnabled: z.boolean(), smsEnabled: z.boolean(),
  appBaseUrl: z.string().trim().max(200).refine((v) => v === "" || /^https?:\/\/[^\s]+$/.test(v), "Base URL must start with http:// or https://"),
  maxAttempts: z.coerce.number().int().min(1).max(20),
  smtpHost: z.string().trim().max(200), smtpPort: z.coerce.number().int().min(1).max(65535), smtpSecurity: z.enum(["STARTTLS", "SSL", "NONE"]),
  smtpFromAddress: z.string().trim().max(160), smtpFromName: z.string().trim().max(80), smtpReplyTo: z.string().trim().max(160), smtpTimeoutMs: z.coerce.number().int().min(1000).max(120000),
  smsProvider: z.enum(["", "SMARTFORE", "BEEM", "AFRICASTALKING"]), smsSenderId: z.string().trim().max(15), smsCountryCode: z.string().trim().regex(/^\d{1,4}$/, "Country code: 1–4 digits"),
  smsTimeoutMs: z.coerce.number().int().min(1000).max(120000), smsAtUsername: z.string().trim().max(80),
  smsFallbackProvider: z.enum(["", "SMARTFORE", "BEEM", "AFRICASTALKING"]).default(""),
  smartforeBaseUrl: z.string().trim().max(200).refine((v) => /^https:\/\/[^\s]+$/.test(v), "The Smartfore base URL must start with https://").default("https://bulksms.smartforelending.com/api/bulk/v1"),
  smsDailyLimit: z.coerce.number().int().min(1).max(1_000_000).default(500), smsRatePerMinute: z.coerce.number().int().min(1).max(120).default(100),
  smsStatusPollMinutes: z.coerce.number().int().min(1).max(1440).default(10), smsLowCreditThreshold: z.coerce.number().int().min(0).max(1_000_000).default(100),
  otpEnabled: z.boolean().default(false), otpBrand: z.string().trim().max(20).refine((v) => v === "" || /^[A-Za-z0-9 ]{2,20}$/.test(v), "Brand: 2 to 20 letters, digits or spaces").default(""),
  otpLength: z.coerce.number().int().min(4).max(8).default(6), otpExpiresMinutes: z.coerce.number().int().min(1).max(10).default(5),
  activationProviderVerified: z.boolean().default(false), activationSenderApproved: z.boolean().default(false), activationInstitutionalApproval: z.boolean().default(false),
});
const KEYS: Record<keyof z.infer<typeof configSchema>, string> = {
  emailEnabled: "notify.email.enabled", smsEnabled: "notify.sms.enabled", appBaseUrl: "notify.app_base_url", maxAttempts: "notify.max_attempts",
  smtpHost: "smtp.host", smtpPort: "smtp.port", smtpSecurity: "smtp.security", smtpFromAddress: "smtp.from_address", smtpFromName: "smtp.from_name", smtpReplyTo: "smtp.reply_to", smtpTimeoutMs: "smtp.timeout_ms",
  smsProvider: "sms.provider", smsSenderId: "sms.sender_id", smsCountryCode: "sms.country_code", smsTimeoutMs: "sms.timeout_ms", smsAtUsername: "sms.at_username",
  smsFallbackProvider: "sms.fallback_provider", smartforeBaseUrl: "sms.smartfore_base_url", smsDailyLimit: "sms.daily_limit", smsRatePerMinute: "sms.rate_per_minute",
  smsStatusPollMinutes: "sms.status_poll_minutes", smsLowCreditThreshold: "sms.low_credit_threshold",
  otpEnabled: "otp.enabled", otpBrand: "otp.brand", otpLength: "otp.length", otpExpiresMinutes: "otp.expires_minutes",
  activationProviderVerified: "sms.activation.provider_verified", activationSenderApproved: "sms.activation.sender_approved", activationInstitutionalApproval: "sms.activation.institutional_approval",
};
/** Production activation of SMS needs every institutional and provider check recorded as done (DEC-110). */
export const ACTIVATION_KEYS = ["sms.activation.provider_verified", "sms.activation.sender_approved", "sms.activation.institutional_approval"];

/** The configuration as shown to the platform owner: settings plus whether each secret is present (never its value). */
export async function notificationConfig(db: DB, actor: Actor) {
  await requirePermission(db, actor, "platform.view", undefined, { type: "notification_config" });
  const smtp = await smtpConfig(db);
  const sms = await smsConfig(db);
  return {
    emailEnabled: await channelEnabled(db, "EMAIL"), smsEnabled: await channelEnabled(db, "SMS"), appBaseUrl: await settingValue(db, "notify.app_base_url"), maxAttempts: await maxAttempts(db),
    smtp: { ...smtp, username: smtp.username ? "set" : null }, smtpProblems: smtpProblems(smtp),
    sms, smsProblems: smsProblems(sms), smsProviders: SMS_PROVIDERS,
    secrets: {
      ZPS_SMTP_USERNAME: Boolean(process.env.ZPS_SMTP_USERNAME), ZPS_SMTP_PASSWORD: Boolean(process.env.ZPS_SMTP_PASSWORD),
      ZPS_BEEM_API_KEY: Boolean(process.env.ZPS_BEEM_API_KEY), ZPS_BEEM_SECRET_KEY: Boolean(process.env.ZPS_BEEM_SECRET_KEY),
      ZPS_AT_API_KEY: Boolean(process.env.ZPS_AT_API_KEY), ZPS_SMS_CALLBACK_TOKEN: Boolean(process.env.ZPS_SMS_CALLBACK_TOKEN),
      ZPS_SMARTFORE_API_KEY: Boolean(process.env.ZPS_SMARTFORE_API_KEY), ZPS_SECRETS_KEY: Boolean(masterKey()),
    },
    canConfigure: hasPermission(actor, "platform.configure"),
    smartforeKey: await secretStatus(db, SMARTFORE_KEY.name, SMARTFORE_KEY.env),
    secretsKeyConfigured: Boolean(masterKey()),
    fallbackProblems: sms.fallback ? providerProblems(sms, sms.fallback) : [],
    providerState: { lastSuccessAt: await settingValue(db, "sms.last_success_at"), lastError: await settingValue(db, "sms.last_error"), lastBalance: await settingValue(db, "sms.last_balance"), rateLimit: await settingValue(db, "sms.rate_limit") },
    limits: { daily: Number(await settingValue(db, "sms.daily_limit")) || 500, perMinute: Number(await settingValue(db, "sms.rate_per_minute")) || 100, pollMinutes: Number(await settingValue(db, "sms.status_poll_minutes")) || 10, lowCredit: Number(await settingValue(db, "sms.low_credit_threshold")) || 0 },
    otp: { enabled: (await settingValue(db, "otp.enabled")) === "1", brand: await settingValue(db, "otp.brand"), length: Number(await settingValue(db, "otp.length")) || 6, expiresMinutes: Number(await settingValue(db, "otp.expires_minutes")) || 5 },
    activation: Object.fromEntries(await Promise.all(ACTIVATION_KEYS.map(async (k) => [k, (await settingValue(db, k)) === "1"]))) as Record<string, boolean>,
    production: isProduction(),
  };
}

/** Saves the non-secret configuration (platform owner). A channel cannot be enabled while its configuration has problems. */
export async function saveNotificationConfig(db: DB, actor: Actor, input: z.input<typeof configSchema>) {
  await requirePermission(db, actor, "platform.configure", undefined, { type: "notification_config" });
  const d = configSchema.parse(input);
  const before = Object.fromEntries((await all<{ key: string; value: string }>(db, `SELECT \`key\`, value FROM app_settings WHERE \`key\` IN (${Object.values(KEYS).map(() => "?").join(",")})`, ...Object.values(KEYS))).map((r) => [r.key, r.value]));
  await tx(db, async (c) => {
    for (const [field, key] of Object.entries(KEYS)) {
      const v = d[field as keyof typeof d];
      const value = typeof v === "boolean" ? (v ? "1" : "0") : String(v);
      await run(c, "INSERT INTO app_settings (`key`, value, description) VALUES (?,?,'') ON DUPLICATE KEY UPDATE value = VALUES(value)", key, value);
    }
    if (d.emailEnabled) { const p = smtpProblems(await smtpConfig(c)); if (p.length) throw invalid(`Email cannot be enabled: ${p.join(" ")}`); }
    if (d.smsEnabled) {
      const p = smsProblems(await smsConfig(c));
      if (p.length) throw invalid(`SMS cannot be enabled: ${p.join(" ")}`);
      if (isProduction() && !(d.activationProviderVerified && d.activationSenderApproved && d.activationInstitutionalApproval)) {
        throw invalid("SMS cannot be enabled in production until provider verification, sender-ID approval and institutional approval are all recorded.");
      }
    }
    if (d.otpEnabled && (d.smsProvider !== "SMARTFORE" || !d.otpBrand)) throw invalid("OTP needs the Smartfore provider and an approved brand name.");
    const changed = Object.fromEntries(Object.entries(KEYS).filter(([f, k]) => { const v = d[f as keyof typeof d]; return before[k] !== (typeof v === "boolean" ? (v ? "1" : "0") : String(v)); }).map(([, k]) => [k, true]));
    await audit(c, { actorId: actor.userId, action: "notify.config.save", category: "CONFIG", details: { changed: Object.keys(changed), emailEnabled: d.emailEnabled, smsEnabled: d.smsEnabled } });
  });
}

/** Tests the SMTP connection and authentication without sending. */
export async function testEmailConnection(db: DB, actor: Actor) {
  await requirePermission(db, actor, "platform.configure", undefined, { type: "notification_config" });
  const r = await testSmtpConnection(db);
  await audit(db, { actorId: actor.userId, action: "notify.smtp.test", outcome: r.ok ? "SUCCESS" : "FAILURE", category: "CONFIG", details: r.ok ? {} : { error: r.error } });
  return r;
}

/** Sends one test message directly (not through the outbox) to an address entered by the platform owner. */
export async function sendTestMessage(db: DB, actor: Actor, channel: Channel, address: string) {
  await requirePermission(db, actor, "platform.configure", undefined, { type: "notification_config" });
  const r = render("SYSTEM_TEST", {}, null, "");
  try {
    if (channel === "EMAIL") {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.trim())) throw invalid("Enter a valid email address.");
      await sendEmail(db, { to: address.trim(), subject: r.subject, text: r.email });
    } else {
      const to = normalisePhone(address, (await smsConfig(db)).countryCode);
      if (!to) throw invalid("Enter a valid mobile number.");
      await sendSms(db, to, r.sms);
    }
    await audit(db, { actorId: actor.userId, action: `notify.test.${channel.toLowerCase()}`, category: "CONFIG" });
    return { ok: true as const };
  } catch (e) {
    if (!(e instanceof ChannelError)) throw e;
    await audit(db, { actorId: actor.userId, action: `notify.test.${channel.toLowerCase()}`, outcome: "FAILURE", category: "CONFIG", details: { error: e.message } });
    return { ok: false as const, error: e.message };
  }
}

export interface DeliveryLogRow {
  id: string; channel: Channel; status: string; provider: string | null; attempts: number; last_error: string | null; created_at: string; submitted_at: string | null; delivered_at: string | null;
  template_code: string; subject: string; recipient: string | null; address_hint: string | null;
}
/** Delivery log for technical monitoring. Addresses are masked; message texts are not shown here. */
export async function deliveryLog(db: DB, actor: Actor, f: { status?: string; channel?: string } = {}): Promise<{ rows: DeliveryLogRow[]; counts: Record<string, number> }> {
  await requirePermission(db, actor, "platform.view", undefined, { type: "notification_delivery" });
  const where: string[] = []; const p: unknown[] = [];
  if (f.status && f.status in DELIVERY_STATUS) { where.push("d.status = ?"); p.push(f.status); }
  if (f.channel === "EMAIL" || f.channel === "SMS") { where.push("d.channel = ?"); p.push(f.channel); }
  const rows = await all<DeliveryLogRow & { address: string | null }>(db, `SELECT d.id, d.channel, d.status, d.provider, d.attempts, d.last_error, d.created_at, d.submitted_at, d.delivered_at, d.address,
      e.template_code, e.subject, COALESCE(u.display_name, CONCAT(pr.surname, ', ', pr.first_names)) AS recipient
      FROM notification_deliveries d JOIN notification_events e ON e.id = d.event_id LEFT JOIN users u ON u.id = e.user_id LEFT JOIN personnel_records pr ON pr.id = e.personnel_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY d.created_at DESC LIMIT 300`, ...p);
  const counts = Object.fromEntries((await all<{ status: string; c: number }>(db, "SELECT status, COUNT(*) AS c FROM notification_deliveries GROUP BY status")).map((r) => [r.status, Number(r.c)]));
  return { rows: rows.map(({ address, ...r }) => ({ ...r, address_hint: maskAddress(address) })), counts };
}

/** "officer@example.org" → "of…@example.org"; "260971234567" → "…4567". */
export function maskAddress(a: string | null): string | null {
  if (!a) return null;
  if (a.includes("@")) { const [u, dom] = a.split("@"); return `${u.slice(0, 2)}…@${dom}`; }
  return `…${a.slice(-4)}`;
}

/** Requeues a permanently failed delivery once its cause is fixed (platform owner); never one that succeeded. */
export async function requeueDelivery(db: DB, actor: Actor, id: string) {
  await requirePermission(db, actor, "platform.configure", undefined, { type: "notification_delivery", id });
  const d = await one<{ status: string }>(db, "SELECT status FROM notification_deliveries WHERE id = ?", id);
  if (!d) throw invalid("Unknown delivery.");
  if (d.status !== "PERMANENTLY_FAILED") throw forbidden("Only a permanently failed delivery can be requeued.");
  await run(db, "UPDATE notification_deliveries SET status = 'RETRY_PENDING', attempts = 0, next_attempt_at = ?, updated_at = ? WHERE id = ? AND status = 'PERMANENTLY_FAILED'", nowIso(), nowIso(), id);
  await audit(db, { actorId: actor.userId, action: "notify.delivery.requeue", category: "CONFIG", entityType: "notification_delivery", entityId: id });
}

// ── Smartfore credentials, connection, balance, statistics (platform owner / technical monitoring) ───────────────

/**
 * Stores the Smartfore API key encrypted (or removes it with an empty value). Platform owner only. The key is never
 * returned or audited; the audit records only that it changed and its 4-character hint.
 */
export async function saveSmsApiKey(db: DB, actor: Actor, value: string) {
  await requirePermission(db, actor, "platform.configure", undefined, { type: "notification_config" });
  const v = value.trim();
  if (v && (v.length < 16 || v.length > 200 || /\s/.test(v))) throw invalid("The API key does not look valid (16 to 200 characters, no spaces).");
  if (!masterKey()) throw invalid("ZPS_SECRETS_KEY is not set on the server, so the key cannot be stored encrypted. Set ZPS_SMARTFORE_API_KEY in the server environment instead.");
  const { hint } = await storeSecret(db, SMARTFORE_KEY.name, v, actor.userId);
  await audit(db, { actorId: actor.userId, action: v ? "notify.sms.key.set" : "notify.sms.key.remove", category: "CONFIG", details: { provider: "SMARTFORE", hint } });
}

/** Connection test = balance check: authenticates, returns credits and approved sender names, refreshes the cache. */
export async function testSmsConnection(db: DB, actor: Actor) {
  await requirePermission(db, actor, "platform.configure", undefined, { type: "notification_config" });
  const c = await smsConfig(db);
  if (c.provider !== "SMARTFORE") return { ok: false as const, error: "The connection and balance test is available for the Smartfore provider." };
  try {
    const b = await smartforeBalance(db);
    await audit(db, { actorId: actor.userId, action: "notify.sms.test_connection", category: "CONFIG", details: { provider: "SMARTFORE", balance: b.balance, senderIds: b.senderIds } });
    return { ok: true as const, balance: b.balance, senderIds: b.senderIds };
  } catch (e) {
    const msg = e instanceof ChannelError ? e.message : "Unexpected error";
    await audit(db, { actorId: actor.userId, action: "notify.sms.test_connection", outcome: "FAILURE", category: "CONFIG", details: { provider: "SMARTFORE", error: msg } });
    return { ok: false as const, error: msg };
  }
}

/**
 * Low-credit monitoring (job `notifications.sms-balance`): at most hourly, checks the Smartfore balance while SMS is
 * enabled; below `sms.low_credit_threshold` technical administrators are told in the application (once a day).
 */
export async function checkSmsBalance(db: DB): Promise<number> {
  const c = await smsConfig(db);
  if (c.provider !== "SMARTFORE" || !(await channelEnabled(db, "SMS")) || !c.secretsSet.SMARTFORE) return 0;
  const last = (await settingValue(db, "sms.last_balance")).match(/\((.+)\)$/)?.[1];
  if (last && Date.parse(last) > now().getTime() - 3600_000) return 0;
  try {
    const { balance } = await smartforeBalance(db);
    const threshold = Number(await settingValue(db, "sms.low_credit_threshold")) || 0;
    if (balance < threshold) await alertTechnical(db, "SMS", new ChannelError(`SMS credit balance is low: ${balance} credits (threshold ${threshold}).`, false, undefined, true, "low_credit"));
    return 1;
  } catch (e) {
    if (e instanceof ChannelError && e.accountLevel) await alertTechnical(db, "SMS", e);
    return 0;
  }
}

/** Delivery statistics per channel and status over the last `days` days (technical monitoring). */
export async function deliveryStatistics(db: DB, actor: Actor, days = 7) {
  await requirePermission(db, actor, "platform.view", undefined, { type: "notification_delivery" });
  const since = new Date(now().getTime() - days * 86400_000).toISOString();
  return all<{ channel: string; status: string; c: number }>(db, "SELECT channel, status, COUNT(*) AS c FROM notification_deliveries WHERE created_at >= ? GROUP BY channel, status ORDER BY channel, status", since);
}

/** Configuration audit history (platform owner / technical monitoring); the audit never holds secrets. */
export async function configurationHistory(db: DB, actor: Actor) {
  await requirePermission(db, actor, "platform.view", undefined, { type: "notification_config" });
  return all<{ occurred_at: string; action: string; outcome: string; actor_name: string | null }>(db,
    `SELECT a.occurred_at, a.action, a.outcome, u.display_name AS actor_name FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id
      WHERE a.action LIKE 'notify.%' ORDER BY a.seq DESC LIMIT 50`);
}

// ── Template overrides (configurable without code changes) ───────────────────────────────────────────────────────

/** Renders a template, applying the platform owner's override of its subject and SMS text when one exists. */
export async function renderWithOverrides(db: DB, code: string, d: TemplateData, link: string | null, baseUrl: string) {
  const base = render(code, d, link, baseUrl);
  const o = await one<{ subject: string; sms_text: string }>(db, "SELECT subject, sms_text FROM notification_template_overrides WHERE code = ?", code);
  return o ? { ...base, subject: renderOverride(o.subject, d).slice(0, 200), sms: renderOverride(o.sms_text, d).slice(0, 480) } : base;
}

export async function templateOverrides(db: DB) {
  return Object.fromEntries((await all<{ code: string; subject: string; sms_text: string; updated_at: string }>(db, "SELECT code, subject, sms_text, updated_at FROM notification_template_overrides")).map((r) => [r.code, r]));
}

/** Saves (or, with empty texts, removes) an override. Placeholders only; screened; platform owner only; audited. */
export async function saveTemplateOverride(db: DB, actor: Actor, code: string, subject: string, smsText: string) {
  await requirePermission(db, actor, "platform.configure", undefined, { type: "notification_template", id: code });
  if (!TEMPLATES[code]) throw invalid("Unknown template.");
  if (!subject.trim() && !smsText.trim()) {
    await run(db, "DELETE FROM notification_template_overrides WHERE code = ?", code);
    await audit(db, { actorId: actor.userId, action: "notify.template.reset", category: "CONFIG", details: { code } });
    return;
  }
  try { validateOverride(subject, smsText); } catch (e) { throw invalid((e as Error).message); }
  await run(db, `INSERT INTO notification_template_overrides (code, subject, sms_text, updated_by, updated_at) VALUES (?,?,?,?,?)
                 ON DUPLICATE KEY UPDATE subject = VALUES(subject), sms_text = VALUES(sms_text), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`, code, subject.trim(), smsText.trim(), actor.userId, nowIso());
  await audit(db, { actorId: actor.userId, action: "notify.template.save", category: "CONFIG", details: { code, subjectLength: subject.trim().length, smsLength: smsText.trim().length } });
}
