/**
 * Provider-independent SMS gateway (DEC-107, DEC-110).
 *
 * Structure
 *  - `SmsAdapter`: one adapter per provider (send; optional status, balance, cancel, OTP). Adapters only translate
 *    between the gateway and the provider's published API — no business rules.
 *  - `sendSms`: chooses the primary provider, falls back to the configured second provider when the primary fails at
 *    ACCOUNT or SERVICE level (bad/revoked key, no credits, suspended account, provider down) — never for a wrong
 *    number, which would fail anywhere.
 *  - `ChannelError(permanent, accountLevel)`: the classification that drives retries (notifications.ts) and fallback.
 *
 * Adapters (written strictly to the providers' documentation; sources in docs/integrations/):
 *  - SMARTFORE (Smartfore Lending Bulk SMS, https://bulksms.smartforelending.com/docs.html, read 29 Nov 2026).
 *    Base URL setting `sms.smartfore_base_url`; `Authorization: Bearer <key>`; JSON. POST /sms { to, sender_id, message,
 *    reference } → 202 { ok, send_id, accepted, skipped, credits_used, scheduled, balance }; GET /balance → { ok, balance,
 *    sender_ids }; GET /sends/{id} → { ok, send_id, status, accepted, sent, failed, scheduled_for }; POST
 *    /sends/{id}/cancel → { ok, credits_refunded, balance }; OTP: POST /otp/send, POST /otp/verify, GET /otp/{id}.
 *    Errors { ok:false, error, message } with HTTP 401 key, 402 credits, 403 suspended, 404 no such send, 422 invalid
 *    request (e.g. unapproved sender, no valid number), 429 daily limit or 120 requests/minute. "sent" means the
 *    NETWORK accepted the message; handset delivery receipts do not exist, so DELIVERED is never set for it. The live
 *    API also returns X-RateLimit-Limit / X-RateLimit-Remaining headers (observed 29 Nov 2026), recorded for display.
 *  - BEEM (docs.beem.africa) and AFRICASTALKING (developers.africastalking.com): see docs/integrations/SMS_PROVIDERS.md.
 *
 * Secrets: Smartfore key from the encrypted store or ZPS_SMARTFORE_API_KEY; Beem and Africa's Talking from the
 * environment. Keys are sent only in request headers to the provider and never logged or returned. `fetch` is
 * injectable (`setSmsFetch`) so automated tests never call a provider.
 */
import type { DB } from "../db/connection";
import { all, run } from "../db/connection";
import { getSecret } from "../lib/secrets";
import { ChannelError } from "./email";

export type SmsProviderCode = "SMARTFORE" | "BEEM" | "AFRICASTALKING";
export const SMS_PROVIDERS: Record<SmsProviderCode, string> = { SMARTFORE: "Smartfore Lending Bulk SMS", BEEM: "Beem Africa", AFRICASTALKING: "Africa's Talking" };
export const SMARTFORE_KEY = { name: "SMARTFORE_API_KEY", env: "ZPS_SMARTFORE_API_KEY" } as const;
export type DeliveryState = "DELIVERED" | "UNDELIVERED" | "PENDING";
/** Result of a submission: SUBMITTED when the provider has only queued it (Smartfore); PROVIDER_ACCEPTED otherwise. */
export interface SmsSendResult { reference: string; response: string; state: "SUBMITTED" | "PROVIDER_ACCEPTED"; accepted?: number; skipped?: number; creditsUsed?: number }
export interface SmsConfig {
  provider: SmsProviderCode | null; fallback: SmsProviderCode | null; senderId: string; countryCode: string; timeoutMs: number; atUsername: string;
  smartforeBaseUrl: string; approvedSenderIds: string[]; secretsSet: Record<SmsProviderCode, boolean>;
}

type Fetch = typeof fetch;
let fetchImpl: Fetch = (...a) => fetch(...a);
/** Test hook: replace fetch (pass null to restore the global fetch). */
export function setSmsFetch(f: Fetch | null) { fetchImpl = f ?? ((...a) => fetch(...a)); }

const SETTINGS = ["sms.provider", "sms.fallback_provider", "sms.sender_id", "sms.country_code", "sms.timeout_ms", "sms.at_username", "sms.smartfore_base_url", "sms.approved_sender_ids"];
const asProvider = (v: string | undefined): SmsProviderCode | null => (v === "SMARTFORE" || v === "BEEM" || v === "AFRICASTALKING" ? v : null);

export async function smsConfig(db: DB): Promise<SmsConfig> {
  const rows = await all<{ key: string; value: string }>(db, `SELECT \`key\`, value FROM app_settings WHERE \`key\` IN (${SETTINGS.map(() => "?").join(",")})`, ...SETTINGS);
  const v = Object.fromEntries(rows.map((r) => [r.key, r.value.trim()]));
  const provider = asProvider(v["sms.provider"]);
  const fallback = asProvider(v["sms.fallback_provider"]);
  return {
    provider, fallback: fallback && fallback !== provider ? fallback : null,
    senderId: v["sms.sender_id"] ?? "", countryCode: (v["sms.country_code"] || "260").replace(/\D/g, ""), timeoutMs: Number(v["sms.timeout_ms"]) || 15000,
    atUsername: v["sms.at_username"] ?? "", smartforeBaseUrl: (v["sms.smartfore_base_url"] || "https://bulksms.smartforelending.com/api/bulk/v1").replace(/\/+$/, ""),
    approvedSenderIds: (v["sms.approved_sender_ids"] ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    secretsSet: {
      SMARTFORE: Boolean(await getSecret(db, SMARTFORE_KEY.name, SMARTFORE_KEY.env)),
      BEEM: Boolean(process.env.ZPS_BEEM_API_KEY && process.env.ZPS_BEEM_SECRET_KEY),
      AFRICASTALKING: Boolean(process.env.ZPS_AT_API_KEY),
    },
  };
}

/** Problems that make `provider` unusable (empty list: ready). */
export function providerProblems(c: SmsConfig, provider: SmsProviderCode | null = c.provider): string[] {
  const p: string[] = [];
  if (!provider) return ["No SMS provider is selected."];
  if (!c.senderId) p.push("Sender ID is not set.");
  else if (!/^[A-Za-z0-9 ]{1,11}$/.test(c.senderId) && !/^\d{3,15}$/.test(c.senderId)) p.push("Sender ID must be at most 11 letters/digits, or a numeric short code.");
  if (!/^\d{1,4}$/.test(c.countryCode)) p.push("Country code must be 1–4 digits.");
  if (provider === "AFRICASTALKING" && !c.atUsername) p.push("Africa's Talking username is not set.");
  if (provider === "SMARTFORE") {
    if (!/^https:\/\/[^\s]+$/.test(c.smartforeBaseUrl)) p.push("The Smartfore API base URL must be an https:// address.");
    // The sender ID must be one the provider reports as approved (refreshed by the balance check).
    if (c.senderId && !c.approvedSenderIds.includes(c.senderId)) p.push(c.approvedSenderIds.length ? `Sender ID "${c.senderId}" is not among the provider's approved sender names (${c.approvedSenderIds.join(", ")}).` : "Run the balance check to load the provider's approved sender names; the sender ID cannot be confirmed yet.");
  }
  if (!c.secretsSet[provider]) p.push(provider === "SMARTFORE" ? "The Smartfore API key is not set (enter it on the configuration page or set ZPS_SMARTFORE_API_KEY)." : provider === "BEEM" ? "ZPS_BEEM_API_KEY and ZPS_BEEM_SECRET_KEY must be set in the environment." : "ZPS_AT_API_KEY must be set in the environment.");
  return p;
}
/** Problems of the primary provider (kept for existing callers). */
export const smsProblems = (c: SmsConfig) => providerProblems(c, c.provider);

/**
 * Normalises a phone number to international digits without "+": "0971234567" → "260971234567" (country code
 * setting), "+260 97 123 4567" → "260971234567". Returns null when the result is not 8–15 digits (E.164 bounds).
 */
export function normalisePhone(raw: string | null | undefined, countryCode: string): string | null {
  if (!raw) return null;
  let d = raw.replace(/[\s\-().]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  else if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0")) d = countryCode + d.slice(1);
  if (!/^\d{8,15}$/.test(d)) return null;
  return d;
}

interface HttpResult { status: number; body: string; headers: Headers }
async function call(url: string, init: RequestInit, timeoutMs: number): Promise<HttpResult> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(url, { ...init, signal: ctl.signal });
    return { status: r.status, body: (await r.text()).slice(0, 4000), headers: r.headers ?? new Headers() };
  } catch (e) {
    throw new ChannelError(ctl.signal.aborted ? "The SMS provider did not respond in time." : `Could not reach the SMS provider (${(e as Error).name}).`, false, undefined, true);
  } finally { clearTimeout(timer); }
}
const parse = (body: string): Record<string, unknown> | null => { try { const j = JSON.parse(body); return j && typeof j === "object" ? j as Record<string, unknown> : null; } catch { return null; } };

// ── Smartfore ─────────────────────────────────────────────────────────────────────────────────────────────────────

async function recordProviderState(db: DB, ok: boolean, detail: string, headers?: Headers) {
  const t = new Date().toISOString();
  const set = (k: string, v: string) => run(db, "INSERT INTO app_settings (`key`, value, description) VALUES (?,?,'') ON DUPLICATE KEY UPDATE value = VALUES(value)", k, v);
  if (ok) await set("sms.last_success_at", t); else await set("sms.last_error", `${t} ${detail}`.slice(0, 300));
  const limit = headers?.get("x-ratelimit-limit"), remaining = headers?.get("x-ratelimit-remaining");
  if (limit || remaining) await set("sms.rate_limit", `${remaining ?? "?"} of ${limit ?? "?"} requests remaining (${t})`);
}

/** One Smartfore API call with the documented error mapping. Returns the parsed body of a successful response. */
async function smartfore(db: DB, c: SmsConfig, method: "GET" | "POST", path: string, body?: unknown): Promise<Record<string, unknown>> {
  const key = await getSecret(db, SMARTFORE_KEY.name, SMARTFORE_KEY.env);
  if (!key) throw new ChannelError("The Smartfore API key is not set.", true, undefined, true);
  let r: HttpResult;
  try {
    r = await call(`${c.smartforeBaseUrl}${path}`, { method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }, c.timeoutMs);
  } catch (e) {
    await recordProviderState(db, false, (e as Error).message);
    throw e;
  }
  const j = parse(r.body);
  if (r.status >= 200 && r.status < 300 && j?.ok === true) { await recordProviderState(db, true, "", r.headers); return j; }
  const code = typeof j?.error === "string" ? j.error : "";
  const msg = `Smartfore: ${typeof j?.message === "string" ? j.message : j ? "unexpected response" : "invalid JSON response"} (HTTP ${r.status}${code ? `, ${code}` : ""})`.slice(0, 300);
  await recordProviderState(db, false, msg, r.headers);
  // Classification: 401 revoked/missing key and 403 suspended account are permanent account-level faults; 402 no credits
  // may be resolved by a top-up (retryable, account level); 404/422 are request faults (permanent); 429 and 5xx retry.
  if (r.status === 401 || r.status === 403) throw new ChannelError(msg, true, r.body.slice(0, 500), true, code || String(r.status));
  if (r.status === 402) throw new ChannelError(msg, false, r.body.slice(0, 500), true, "insufficient_credits");
  if (r.status === 404 || r.status === 422) throw new ChannelError(msg, true, r.body.slice(0, 500), false, code || String(r.status));
  if (r.status === 429) throw new ChannelError(msg, false, r.body.slice(0, 500), false, code || "rate_limited");
  if (r.status >= 500 || !j) throw new ChannelError(msg, false, r.body.slice(0, 500), true, "provider_unavailable");
  throw new ChannelError(msg, false, r.body.slice(0, 500), false, code || "unexpected");
}

async function sendSmartfore(db: DB, c: SmsConfig, to: string | string[], message: string, reference?: string): Promise<SmsSendResult> {
  const j = await smartfore(db, c, "POST", "/sms", { to, sender_id: c.senderId, message, ...(reference ? { reference: reference.slice(0, 60) } : {}) });
  const accepted = Number(j.accepted ?? 0), skipped = Number(j.skipped ?? 0);
  if (j.send_id === undefined || j.send_id === null) throw new ChannelError("Smartfore: no send_id in the response.", false, JSON.stringify(j).slice(0, 500), true, "unexpected");
  if (accepted === 0) throw new ChannelError("Smartfore: the number was skipped (invalid or duplicate).", true, JSON.stringify(j).slice(0, 500), false, "skipped");
  return { reference: String(j.send_id), response: JSON.stringify(j).slice(0, 500), state: "SUBMITTED", accepted, skipped, creditsUsed: Number(j.credits_used ?? 0) };
}

export interface SendStatus { status: string; accepted: number; sent: number; failed: number; scheduledFor: string | null }
/** GET /sends/{id}: counts for the whole send (no per-handset receipts exist). */
export async function smartforeSendStatus(db: DB, sendId: string): Promise<SendStatus> {
  const c = await smsConfig(db);
  const j = await smartfore(db, c, "GET", `/sends/${encodeURIComponent(sendId)}`);
  return { status: String(j.status ?? "unknown"), accepted: Number(j.accepted ?? 0), sent: Number(j.sent ?? 0), failed: Number(j.failed ?? 0), scheduledFor: (j.scheduled_for as string | null) ?? null };
}
/** GET /balance: credits and approved sender names; refreshes `sms.approved_sender_ids` and `sms.last_balance`. */
export async function smartforeBalance(db: DB): Promise<{ balance: number; senderIds: string[] }> {
  const c = await smsConfig(db);
  const j = await smartfore(db, c, "GET", "/balance");
  const senderIds = Array.isArray(j.sender_ids) ? (j.sender_ids as unknown[]).map(String) : [];
  const balance = Number(j.balance ?? 0);
  const set = (k: string, v: string) => run(db, "INSERT INTO app_settings (`key`, value, description) VALUES (?,?,'') ON DUPLICATE KEY UPDATE value = VALUES(value)", k, v);
  await set("sms.approved_sender_ids", senderIds.join(","));
  await set("sms.last_balance", `${balance} (${new Date().toISOString()})`);
  return { balance, senderIds };
}
/** POST /sends/{id}/cancel: cancels a scheduled send; credits for unsent messages are refunded. */
export async function smartforeCancel(db: DB, sendId: string): Promise<{ refunded: number; balance: number }> {
  const c = await smsConfig(db);
  const j = await smartfore(db, c, "POST", `/sends/${encodeURIComponent(sendId)}/cancel`);
  return { refunded: Number(j.credits_refunded ?? 0), balance: Number(j.balance ?? 0) };
}
/** Bulk submission (at most 1,000 numbers per request, per the documentation). */
export async function smartforeBulk(db: DB, numbers: string[], message: string, reference: string): Promise<SmsSendResult> {
  if (numbers.length < 1 || numbers.length > 1000) throw new ChannelError("A bulk request carries 1 to 1,000 numbers.", true);
  const c = await smsConfig(db);
  const p = providerProblems(c, "SMARTFORE");
  if (p.length) throw new ChannelError(p.join(" "), true);
  return sendSmartfore(db, c, numbers, message, reference);
}

export const OTP_REASONS: Record<string, string> = {
  wrong_code: "The code is not correct.", expired: "The code has expired. Request a new code.", too_many_attempts: "Too many wrong attempts: the code is locked. Request a new code.",
  already_used: "This code has already been used.", not_found: "No active code was found. Request a new code.",
};
export const OTP_ERRORS: Record<string, string> = {
  otp_off: "The provider's OTP service is not enabled for this account.", too_soon: "Wait 30 seconds before requesting another code.", phone_limit: "At most 3 codes per number in 10 minutes.",
  daily_limit: "The daily sending limit has been reached.", paused: "The provider has paused OTP on this account.", invalid_phone: "The phone number is not valid.",
  invalid_brand: "The configured OTP brand name is not valid.", send_failed: "The code could not be sent (nothing was charged).",
};
/** POST /otp/send. The provider generates and keeps the code; only a request id is returned. */
export async function smartforeOtpSend(db: DB, input: { to: string; brand: string; length: number; expiresIn: number; reference: string }): Promise<{ requestId: string; expiresInSeconds: number }> {
  const c = await smsConfig(db);
  try {
    const j = await smartfore(db, c, "POST", "/otp/send", { to: input.to, brand: input.brand, ...(c.senderId ? { sender_id: c.senderId } : {}), length: input.length, expires_in: input.expiresIn, reference: input.reference.slice(0, 60) });
    if (j.request_id === undefined || j.request_id === null) throw new ChannelError("Smartfore: no request_id in the OTP response.", false, undefined, true, "unexpected");
    return { requestId: String(j.request_id), expiresInSeconds: Number(j.expires_in ?? input.expiresIn * 60) };
  } catch (e) {
    if (e instanceof ChannelError && e.code && OTP_ERRORS[e.code]) throw new ChannelError(OTP_ERRORS[e.code], e.permanent, e.providerResponse, e.accountLevel, e.code);
    throw e;
  }
}
/** POST /otp/verify → { valid, reason }. */
export async function smartforeOtpVerify(db: DB, input: { to: string; code: string; requestId: string }): Promise<{ valid: boolean; reason: string | null }> {
  const c = await smsConfig(db);
  const j = await smartfore(db, c, "POST", "/otp/verify", { to: input.to, code: input.code, request_id: /^\d+$/.test(input.requestId) ? Number(input.requestId) : input.requestId });
  return { valid: j.valid === true, reason: typeof j.reason === "string" ? j.reason : null };
}
/** GET /otp/{id}: the documented status (pending, verified, expired, locked, failed). Other fields are not relied on. */
export async function smartforeOtpStatus(db: DB, requestId: string): Promise<string> {
  const c = await smsConfig(db);
  const j = await smartfore(db, c, "GET", `/otp/${encodeURIComponent(requestId)}`);
  return String(j.status ?? "unknown");
}

// ── Beem Africa ───────────────────────────────────────────────────────────────────────────────────────────────────

// Beem response codes that will not succeed on retry (docs.beem.africa, SMS API responses).
const BEEM_PERMANENT = new Set([101, 102, 104, 109, 110, 111, 113, 114, 115, 116, 118, 119, 120, 121, 122, 123]);
async function sendBeem(c: SmsConfig, to: string, message: string): Promise<SmsSendResult> {
  const auth = Buffer.from(`${process.env.ZPS_BEEM_API_KEY ?? ""}:${process.env.ZPS_BEEM_SECRET_KEY ?? ""}`).toString("base64");
  const r = await call("https://apisms.beem.africa/v1/send", {
    method: "POST", headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ source_addr: c.senderId, schedule_time: "", encoding: 0, message, recipients: [{ recipient_id: 1, dest_addr: to }] }),
  }, c.timeoutMs);
  const j = parse(r.body);
  const code = Number(j?.code);
  if (r.status === 200 && j?.successful === true && code === 100 && j.request_id !== undefined) return { reference: String(j.request_id), response: r.body.slice(0, 500), state: "PROVIDER_ACCEPTED" };
  const msg = `Beem: ${String(j?.message ?? j?.error ?? `HTTP ${r.status}`)}${Number.isFinite(code) && code ? ` (code ${code})` : ""}`.slice(0, 300);
  const permanent = r.status === 401 || BEEM_PERMANENT.has(code) || (r.status === 400 && !Number.isFinite(code));
  throw new ChannelError(msg, permanent, r.body.slice(0, 500), r.status === 401 || code === 120 || code === 102 || r.status >= 500, Number.isFinite(code) ? String(code) : undefined);
}
/** Beem delivery report (pull). Returns null when the provider does not know the message yet. */
export async function beemDeliveryState(db: DB, destAddr: string, requestId: string): Promise<DeliveryState | null> {
  const c = await smsConfig(db);
  const auth = Buffer.from(`${process.env.ZPS_BEEM_API_KEY ?? ""}:${process.env.ZPS_BEEM_SECRET_KEY ?? ""}`).toString("base64");
  const url = `https://dlrapi.beem.africa/public/v1/delivery-reports?dest_addr=${encodeURIComponent(destAddr)}&request_id=${encodeURIComponent(requestId)}`;
  const r = await call(url, { method: "GET", headers: { Authorization: `Basic ${auth}`, Accept: "application/json" } }, c.timeoutMs);
  if (r.status === 404) return null;
  const list = parse(`{"a":${r.body}}`)?.a;
  const item = Array.isArray(list) ? (list as Array<{ status?: string }>).find((x) => x && typeof x.status === "string") : null;
  if (!item) return null;
  return item.status === "DELIVERED" ? "DELIVERED" : item.status === "UNDELIVERED" ? "UNDELIVERED" : "PENDING";
}

// ── Africa's Talking ─────────────────────────────────────────────────────────────────────────────────────────────

// Per-recipient status codes: 100–102 accepted; 500–502 provider-side (retryable); others permanent.
const AT_ACCEPTED = new Set([100, 101, 102]);
const AT_RETRYABLE = new Set([500, 501, 502]);
async function sendAfricasTalking(c: SmsConfig, to: string, message: string): Promise<SmsSendResult> {
  const r = await call("https://api.africastalking.com/version1/messaging/bulk", {
    method: "POST", headers: { apiKey: process.env.ZPS_AT_API_KEY ?? "", Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ username: c.atUsername, message, senderId: c.senderId, phoneNumbers: [`+${to}`] }),
  }, c.timeoutMs);
  const j = parse(r.body) as { SMSMessageData?: { Message?: string; Recipients?: Array<{ statusCode?: number; status?: string; messageId?: string }> } } | null;
  const rec = j?.SMSMessageData?.Recipients?.[0];
  if (rec && AT_ACCEPTED.has(Number(rec.statusCode)) && rec.messageId) return { reference: rec.messageId, response: r.body.slice(0, 500), state: "PROVIDER_ACCEPTED" };
  if (rec) throw new ChannelError(`Africa's Talking: ${rec.status ?? "rejected"} (status ${rec.statusCode})`.slice(0, 300), !AT_RETRYABLE.has(Number(rec.statusCode)), r.body.slice(0, 500), Number(rec.statusCode) === 405 || AT_RETRYABLE.has(Number(rec.statusCode)));
  const permanent = r.status === 401 || r.status === 403;
  throw new ChannelError(`Africa's Talking: ${j?.SMSMessageData?.Message ?? `HTTP ${r.status}`}`.slice(0, 300), permanent, r.body.slice(0, 500), permanent || r.status >= 500);
}
/**
 * Maps an Africa's Talking delivery-report `status` to a delivery state. The documentation marks Success, Failed and
 * Rejected as final; Expired ("discarded by the telco") is also treated as undelivered because the message was dropped.
 */
export function africasTalkingState(status: string): DeliveryState {
  if (status === "Success") return "DELIVERED";
  if (status === "Failed" || status === "Rejected" || status === "Expired") return "UNDELIVERED";
  return "PENDING"; // Sent, Submitted, Buffered, AbsentSubscriber: not final
}

// ── Gateway ──────────────────────────────────────────────────────────────────────────────────────────────────────

async function sendVia(db: DB, c: SmsConfig, provider: SmsProviderCode, to: string, message: string, reference?: string): Promise<SmsSendResult> {
  const p = providerProblems(c, provider);
  if (p.length) throw new ChannelError(p.join(" "), true, undefined, true, "not_configured");
  if (provider === "SMARTFORE") return sendSmartfore(db, c, to, message, reference);
  if (provider === "BEEM") return sendBeem(c, to, message);
  return sendAfricasTalking(c, to, message);
}

/**
 * Sends one SMS through the primary provider; on an account- or service-level failure, through the fallback provider
 * when one is configured and ready. `to` is already normalised. Throws ChannelError.
 */
export async function sendSms(db: DB, to: string, message: string, reference?: string): Promise<SmsSendResult & { provider: SmsProviderCode }> {
  const c = await smsConfig(db);
  if (!c.provider) throw new ChannelError("No SMS provider is selected.", true, undefined, true, "not_configured");
  try {
    return { ...(await sendVia(db, c, c.provider, to, message, reference)), provider: c.provider };
  } catch (e) {
    if (!(e instanceof ChannelError) || !e.accountLevel || !c.fallback || providerProblems(c, c.fallback).length) throw e;
    const r = await sendVia(db, c, c.fallback, to, message, reference);
    return { ...r, provider: c.fallback, response: `${r.response} [fallback after: ${e.message}]`.slice(0, 500) };
  }
}
