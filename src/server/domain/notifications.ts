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
import { render, type TemplateData } from "./notification-templates";
import { ChannelError, sendEmail, smtpConfig, smtpProblems, testSmtpConnection } from "../integrations/email";
import { africasTalkingState, beemDeliveryState, normalisePhone, sendSms, smsConfig, smsProblems, SMS_PROVIDERS, type DeliveryState } from "../integrations/sms";

export type Channel = "EMAIL" | "SMS";
export const DELIVERY_STATUS: Record<string, string> = {
  QUEUED: "Queued", PROCESSING: "Processing", PROVIDER_ACCEPTED: "Provider accepted", DELIVERED: "Delivered", FAILED: "Failed (not delivered)",
  RETRY_PENDING: "Retry pending", PERMANENTLY_FAILED: "Permanently failed", SKIPPED: "Not sent",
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
  const r = render(input.template, input.data, input.link ?? null, baseUrl);
  let notificationId: string | null = null;
  if (userId && input.inApp !== null) {
    const inApp = input.inApp ?? { title: r.subject, body: r.sms };
    await notify(db, userId, inApp.title.slice(0, 200), inApp.body, input.link ?? undefined, { category: input.category ?? "GENERAL", dedupeKey: key });
    notificationId = (await one<{ id: string }>(db, "SELECT id FROM notifications WHERE dedupe_key = ?", `${key}|${userId}`.slice(0, 160)))?.id ?? null;
  }
  const eventId = newId("nev");
  const ins = await run(db, `INSERT IGNORE INTO notification_events (id, event_key, template_code, user_id, personnel_id, notification_id, subject, email_text, sms_text, link, source_type, source_id, created_at)
                              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, eventId, key, input.template, userId, personnelId, notificationId, r.subject, r.email, r.sms, input.link ?? null, input.sourceType ?? null, input.sourceId ?? null, t);
  if (!ins.changes) return false;

  const contact = personnelId ? await one<{ email: string | null; phone: string | null; home_unit_id: string }>(db, "SELECT email, phone, home_unit_id FROM personnel_records WHERE id = ?", personnelId) : null;
  const country = (await smsConfig(db)).countryCode;
  for (const ch of ["EMAIL", "SMS"] as Channel[]) {
    const enabled = await channelEnabled(db, ch);
    const raw = ch === "EMAIL" ? contact?.email ?? null : contact?.phone ?? null;
    const address = ch === "EMAIL" ? (raw && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim()) && !raw.trim().endsWith(".invalid") ? raw.trim() : null) : normalisePhone(raw, country);
    let status = "QUEUED", error: string | null = null;
    if (!enabled) { status = "SKIPPED"; error = "Channel disabled."; }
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

// ── Dispatch ──────────────────────────────────────────────────────────────────────────────────────────────────────

interface DeliveryRow { id: string; event_id: string; channel: Channel; address: string | null; attempts: number; subject: string; email_text: string; sms_text: string }

/** Sends due deliveries. Returns counts. Safe to run concurrently with itself (claims are exclusive). */
export async function dispatchDue(db: DB, limit = 50): Promise<{ sent: number; retry: number; failed: number; recovered: number }> {
  const t = nowIso();
  // Recovery after downtime: a claim older than 10 minutes belongs to a process that stopped.
  const recovered = (await run(db, "UPDATE notification_deliveries SET status = 'RETRY_PENDING', claim_token = NULL, updated_at = ? WHERE status = 'PROCESSING' AND claimed_at < ?",
    t, new Date(now().getTime() - STALE_CLAIM_MS).toISOString())).changes;
  const claim = newId("clm");
  await run(db, `UPDATE notification_deliveries SET status = 'PROCESSING', claim_token = ?, claimed_at = ?, updated_at = ?
                  WHERE status IN ('QUEUED','RETRY_PENDING') AND next_attempt_at <= ? ORDER BY next_attempt_at LIMIT ${Math.max(1, Math.min(500, limit))}`, claim, t, t, t);
  const rows = await all<DeliveryRow>(db, `SELECT d.id, d.event_id, d.channel, d.address, d.attempts, e.subject, e.email_text, e.sms_text
      FROM notification_deliveries d JOIN notification_events e ON e.id = d.event_id WHERE d.claim_token = ?`, claim);
  const max = await maxAttempts(db);
  let sent = 0, retry = 0, failed = 0;
  for (const d of rows) {
    const started = nowIso();
    const attempt = d.attempts + 1;
    if (!(await channelEnabled(db, d.channel))) {
      await run(db, "UPDATE notification_deliveries SET status = 'SKIPPED', last_error = 'Channel disabled before sending.', claim_token = NULL, updated_at = ? WHERE id = ?", nowIso(), d.id);
      continue;
    }
    try {
      const res = d.channel === "EMAIL"
        ? await sendEmail(db, { to: d.address!, subject: d.subject, text: d.email_text }).then((r) => ({ provider: "SMTP", reference: r.messageId, response: r.response }))
        : await sendSms(db, d.address!, d.sms_text);
      await tx(db, async (c) => {
        await run(c, `UPDATE notification_deliveries SET status = 'PROVIDER_ACCEPTED', provider = ?, provider_ref = ?, attempts = ?, submitted_at = ?, provider_response = ?, last_error = NULL, claim_token = NULL, updated_at = ? WHERE id = ?`,
          res.provider, res.reference, attempt, nowIso(), res.response?.slice(0, 500) ?? null, nowIso(), d.id);
        await run(c, "INSERT INTO notification_delivery_attempts (id, delivery_id, attempt_no, started_at, finished_at, outcome, provider_response) VALUES (?,?,?,?,?, 'ACCEPTED', ?)", newId("nda"), d.id, attempt, started, nowIso(), res.response?.slice(0, 500) ?? null);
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

/** Polls Beem for SMS accepted at least 5 minutes ago (and at most 48 hours ago). */
export async function pollDeliveryStatus(db: DB, limit = 50): Promise<number> {
  const t = now().getTime();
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
  return n;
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
  smsProvider: z.enum(["", "BEEM", "AFRICASTALKING"]), smsSenderId: z.string().trim().max(15), smsCountryCode: z.string().trim().regex(/^\d{1,4}$/, "Country code: 1–4 digits"),
  smsTimeoutMs: z.coerce.number().int().min(1000).max(120000), smsAtUsername: z.string().trim().max(80),
});
const KEYS: Record<keyof z.infer<typeof configSchema>, string> = {
  emailEnabled: "notify.email.enabled", smsEnabled: "notify.sms.enabled", appBaseUrl: "notify.app_base_url", maxAttempts: "notify.max_attempts",
  smtpHost: "smtp.host", smtpPort: "smtp.port", smtpSecurity: "smtp.security", smtpFromAddress: "smtp.from_address", smtpFromName: "smtp.from_name", smtpReplyTo: "smtp.reply_to", smtpTimeoutMs: "smtp.timeout_ms",
  smsProvider: "sms.provider", smsSenderId: "sms.sender_id", smsCountryCode: "sms.country_code", smsTimeoutMs: "sms.timeout_ms", smsAtUsername: "sms.at_username",
};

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
    },
    canConfigure: hasPermission(actor, "platform.configure"),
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
    if (d.smsEnabled) { const p = smsProblems(await smsConfig(c)); if (p.length) throw invalid(`SMS cannot be enabled: ${p.join(" ")}`); }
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
