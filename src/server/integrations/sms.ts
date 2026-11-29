/**
 * Provider-independent SMS integration (DEC-107).
 *
 * One interface (`SmsProvider`), two adapters written strictly to the providers' published documentation (read
 * 29 Nov 2026; sources in docs/integrations/SMS_PROVIDERS.md). Nothing here is inferred beyond those documents.
 *
 *  - Beem Africa — POST https://apisms.beem.africa/v1/send, HTTP Basic (API key : secret key), JSON body
 *    { source_addr, schedule_time: "", encoding: 0, message, recipients: [{ recipient_id, dest_addr }] }, destination
 *    in international format without "+". Success: `successful: true` and `code: 100`; `request_id` is the reference.
 *    Delivery status is PULLED: GET https://dlrapi.beem.africa/public/v1/delivery-reports?dest_addr=&request_id=
 *    returning [{ dest_addr, status: DELIVERED | PENDING | UNDELIVERED, request_id }], at least 5 minutes after sending.
 *  - Africa's Talking — POST https://api.africastalking.com/version1/messaging/bulk, headers apiKey / Accept /
 *    Content-Type: application/json, body { username, message, senderId, phoneNumbers: ["+260…"] }. Per recipient
 *    `statusCode` 100 Processed, 101 Sent, 102 Queued = accepted; `messageId` is the reference. Delivery reports are
 *    PUSHED to a callback URL configured in the Africa's Talking dashboard (form fields id, status, failureReason;
 *    final statuses Success, Failed, Rejected). NOTE: the published network list includes no Zambian network — confirm
 *    Zambian coverage with the provider before relying on it.
 *
 * Secrets come only from the environment (ZPS_BEEM_API_KEY, ZPS_BEEM_SECRET_KEY, ZPS_AT_API_KEY); `fetch` is
 * injectable for tests (`setSmsFetch`) so automated tests never call a real provider.
 */
import type { DB } from "../db/connection";
import { all } from "../db/connection";
import { ChannelError } from "./email";

export type SmsProviderCode = "BEEM" | "AFRICASTALKING";
export const SMS_PROVIDERS: Record<SmsProviderCode, string> = { BEEM: "Beem Africa", AFRICASTALKING: "Africa's Talking" };
export interface SmsConfig { provider: SmsProviderCode | null; senderId: string; countryCode: string; timeoutMs: number; atUsername: string; secretsSet: boolean }
export interface SmsSendResult { reference: string; response: string }
export type DeliveryState = "DELIVERED" | "UNDELIVERED" | "PENDING";

type Fetch = typeof fetch;
let fetchImpl: Fetch = (...a) => fetch(...a);
/** Test hook: replace fetch (pass null to restore the global fetch). */
export function setSmsFetch(f: Fetch | null) { fetchImpl = f ?? ((...a) => fetch(...a)); }

const SETTINGS = ["sms.provider", "sms.sender_id", "sms.country_code", "sms.timeout_ms", "sms.at_username"];

export async function smsConfig(db: DB): Promise<SmsConfig> {
  const rows = await all<{ key: string; value: string }>(db, `SELECT \`key\`, value FROM app_settings WHERE \`key\` IN (${SETTINGS.map(() => "?").join(",")})`, ...SETTINGS);
  const v = Object.fromEntries(rows.map((r) => [r.key, r.value.trim()]));
  const provider = v["sms.provider"] === "BEEM" || v["sms.provider"] === "AFRICASTALKING" ? (v["sms.provider"] as SmsProviderCode) : null;
  const secretsSet = provider === "BEEM" ? Boolean(process.env.ZPS_BEEM_API_KEY && process.env.ZPS_BEEM_SECRET_KEY)
    : provider === "AFRICASTALKING" ? Boolean(process.env.ZPS_AT_API_KEY) : false;
  return { provider, senderId: v["sms.sender_id"] ?? "", countryCode: (v["sms.country_code"] || "260").replace(/\D/g, ""), timeoutMs: Number(v["sms.timeout_ms"]) || 15000, atUsername: v["sms.at_username"] ?? "", secretsSet };
}

export function smsProblems(c: SmsConfig): string[] {
  const p: string[] = [];
  if (!c.provider) p.push("No SMS provider is selected.");
  if (!c.senderId) p.push("Sender ID is not set.");
  else if (!/^[A-Za-z0-9 ]{1,11}$/.test(c.senderId) && !/^\d{3,15}$/.test(c.senderId)) p.push("Sender ID must be at most 11 letters/digits, or a numeric short code.");
  if (!/^\d{1,4}$/.test(c.countryCode)) p.push("Country code must be 1–4 digits.");
  if (c.provider === "AFRICASTALKING" && !c.atUsername) p.push("Africa's Talking username is not set.");
  if (c.provider && !c.secretsSet) p.push(c.provider === "BEEM" ? "ZPS_BEEM_API_KEY and ZPS_BEEM_SECRET_KEY must be set in the environment." : "ZPS_AT_API_KEY must be set in the environment.");
  return p;
}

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

async function call(url: string, init: RequestInit, timeoutMs: number): Promise<{ status: number; body: string }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(url, { ...init, signal: ctl.signal });
    return { status: r.status, body: (await r.text()).slice(0, 2000) };
  } catch (e) {
    throw new ChannelError(ctl.signal.aborted ? "The SMS provider did not respond in time." : `Could not reach the SMS provider (${(e as Error).name}).`, false);
  } finally { clearTimeout(timer); }
}
const parse = (body: string): Record<string, unknown> | null => { try { return JSON.parse(body) as Record<string, unknown>; } catch { return null; } };

// Beem response codes that will not succeed on retry (docs.beem.africa, SMS API responses).
const BEEM_PERMANENT = new Set([101, 102, 104, 109, 110, 111, 113, 114, 115, 116, 118, 119, 120, 121, 122, 123]);
// Africa's Talking per-recipient status codes: 100–102 accepted; 500–502 provider-side (retryable); others permanent.
const AT_ACCEPTED = new Set([100, 101, 102]);
const AT_RETRYABLE = new Set([500, 501, 502]);

async function sendBeem(c: SmsConfig, to: string, message: string): Promise<SmsSendResult> {
  const auth = Buffer.from(`${process.env.ZPS_BEEM_API_KEY ?? ""}:${process.env.ZPS_BEEM_SECRET_KEY ?? ""}`).toString("base64");
  const r = await call("https://apisms.beem.africa/v1/send", {
    method: "POST", headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ source_addr: c.senderId, schedule_time: "", encoding: 0, message, recipients: [{ recipient_id: 1, dest_addr: to }] }),
  }, c.timeoutMs);
  const j = parse(r.body);
  const code = Number(j?.code);
  if (r.status === 200 && j?.successful === true && code === 100 && j.request_id !== undefined) return { reference: String(j.request_id), response: r.body.slice(0, 500) };
  const msg = `Beem: ${String(j?.message ?? j?.error ?? `HTTP ${r.status}`)}${Number.isFinite(code) && code ? ` (code ${code})` : ""}`.slice(0, 300);
  const permanent = r.status === 401 || BEEM_PERMANENT.has(code) || (r.status === 400 && !Number.isFinite(code));
  throw new ChannelError(msg, permanent, r.body.slice(0, 500));
}

async function sendAfricasTalking(c: SmsConfig, to: string, message: string): Promise<SmsSendResult> {
  const r = await call("https://api.africastalking.com/version1/messaging/bulk", {
    method: "POST", headers: { apiKey: process.env.ZPS_AT_API_KEY ?? "", Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ username: c.atUsername, message, senderId: c.senderId, phoneNumbers: [`+${to}`] }),
  }, c.timeoutMs);
  const j = parse(r.body) as { SMSMessageData?: { Message?: string; Recipients?: Array<{ statusCode?: number; status?: string; messageId?: string }> } } | null;
  const rec = j?.SMSMessageData?.Recipients?.[0];
  if (rec && AT_ACCEPTED.has(Number(rec.statusCode)) && rec.messageId) return { reference: rec.messageId, response: r.body.slice(0, 500) };
  if (rec) throw new ChannelError(`Africa's Talking: ${rec.status ?? "rejected"} (status ${rec.statusCode})`.slice(0, 300), !AT_RETRYABLE.has(Number(rec.statusCode)), r.body.slice(0, 500));
  const permanent = r.status === 401 || r.status === 403;
  throw new ChannelError(`Africa's Talking: ${j?.SMSMessageData?.Message ?? `HTTP ${r.status}`}`.slice(0, 300), permanent, r.body.slice(0, 500));
}

/** Sends one SMS through the configured provider. `to` is already normalised. Throws ChannelError. */
export async function sendSms(db: DB, to: string, message: string): Promise<SmsSendResult & { provider: SmsProviderCode }> {
  const c = await smsConfig(db);
  const problems = smsProblems(c);
  if (problems.length) throw new ChannelError(problems.join(" "), true);
  const r = c.provider === "BEEM" ? await sendBeem(c, to, message) : await sendAfricasTalking(c, to, message);
  return { ...r, provider: c.provider! };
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

/**
 * Maps an Africa's Talking delivery-report `status` to a delivery state. The documentation marks Success, Failed and
 * Rejected as final; Expired ("discarded by the telco") is also treated as undelivered because the message was dropped.
 */
export function africasTalkingState(status: string): DeliveryState {
  if (status === "Success") return "DELIVERED";
  if (status === "Failed" || status === "Rejected" || status === "Expired") return "UNDELIVERED";
  return "PENDING"; // Sent, Submitted, Buffered, AbsentSubscriber: not final
}
