/**
 * SMS one-time passcodes through the provider's OTP service (DEC-110).
 *
 * What it is for: confirming that a signed-in officer controls the mobile number on his or her personnel record
 * (PHONE_VERIFICATION), and a reusable second check before sensitive account operations (SENSITIVE_OPERATION).
 * It never replaces Service Number + password sign-in, never signs anyone in, and verifying a phone grants no role,
 * scope or command authority. SMS alone is not an approved factor for privileged roles: privileged multi-factor
 * authentication (authenticator app or hardware key) remains an institutional decision (KNOWN_LIMITATIONS).
 *
 * Code handling: the PROVIDER generates, sends and checks the code and keeps only a scrambled copy. ZPS-OMS never sees
 * the code it sends, and the code a user types is passed straight to the provider for checking — it is never stored,
 * logged or audited. ZPS-OMS stores the provider request id, a salted hash and a hint of the number, the purpose,
 * the status and attempt counts.
 *
 * Abuse controls (application side, in addition to the provider's): only signed-in users; one code per user and per
 * number every 30 seconds; at most 3 per 10 minutes; at most `otp.daily_per_user` per day; five wrong attempts lock a
 * code; a new request supersedes the previous one; codes expire after the configured minutes.
 */
import crypto from "node:crypto";
import type { DB } from "../db/connection";
import { all, one, run, tx } from "../db/connection";
import { audit } from "./audit";
import { conflict, forbidden, invalid, newId, notFound, now, nowIso } from "./core";
import type { Actor } from "./policy";
import { raise } from "./notifications";
import { ChannelError } from "../integrations/email";
import { normalisePhone, OTP_REASONS, smartforeOtpSend, smartforeOtpVerify, smsConfig } from "../integrations/sms";

export type OtpPurpose = "PHONE_VERIFICATION" | "SENSITIVE_OPERATION";
const MAX_WRONG = 5;

async function setting(db: DB, key: string) { return (await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = ?", key))?.value ?? ""; }
/** Salted hash of a phone number (the salt is per installation: the secrets key if set, else the database name). */
export function phoneHash(phone: string) {
  return crypto.createHash("sha256").update(`${process.env.ZPS_SECRETS_KEY ?? process.env.DATABASE_URL ?? "zps-oms"}|otp|${phone}`).digest("hex");
}
const hint = (phone: string) => `…${phone.slice(-4)}`;

async function officerPhone(db: DB, actor: Actor): Promise<{ personnelId: string; phone: string }> {
  if (actor.isPlatformOwner) throw forbidden("The platform owner has no officer record or mobile number.");
  const p = await one<{ id: string; phone: string | null; status: string }>(db, "SELECT p.id, p.phone, p.employment_status AS status FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = ?", actor.userId);
  if (!p) throw forbidden("Your account is not linked to an officer record.");
  const phone = normalisePhone(p.phone, (await smsConfig(db)).countryCode);
  if (!phone) throw invalid("There is no valid mobile number on your officer record. Ask personnel administration to correct it.");
  return { personnelId: p.id, phone };
}

/** Whether OTP is available: enabled, Smartfore provider with an approved brand. */
export async function otpAvailability(db: DB): Promise<{ ok: true } | { ok: false; reason: string }> {
  if ((await setting(db, "otp.enabled")) !== "1") return { ok: false, reason: "SMS verification codes are not enabled." };
  const c = await smsConfig(db);
  if (c.provider !== "SMARTFORE" || !c.secretsSet.SMARTFORE) return { ok: false, reason: "The SMS verification service is not configured." };
  if (!/^[A-Za-z0-9 ]{2,20}$/.test(await setting(db, "otp.brand"))) return { ok: false, reason: "The OTP brand name is not configured." };
  return { ok: true };
}

/** Requests a code to the actor's own number. Returns the local request id and its expiry. */
export async function requestOtp(db: DB, actor: Actor, purpose: OtpPurpose): Promise<{ id: string; expiresAt: string; phoneHint: string }> {
  const avail = await otpAvailability(db);
  if (!avail.ok) throw invalid(avail.reason);
  const { phone } = await officerPhone(db, actor);
  const h = phoneHash(phone);
  const t = now().getTime();
  const iso = (ms: number) => new Date(ms).toISOString();
  const count = async (where: string, ...p: unknown[]) => Number((await one<{ c: number }>(db, `SELECT COUNT(*) AS c FROM otp_requests WHERE ${where}`, ...p))?.c ?? 0);
  // Application-side throttling, before any provider call (and therefore before any credit is spent).
  if (await count("(user_id = ? OR phone_hash = ?) AND created_at > ?", actor.userId, h, iso(t - 30_000))) throw conflict("Wait 30 seconds before requesting another code.");
  if (await count("(user_id = ? OR phone_hash = ?) AND created_at > ?", actor.userId, h, iso(t - 10 * 60_000)) >= 3) throw conflict("At most 3 codes can be requested in 10 minutes. Try again later.");
  const daily = Math.max(1, Number(await setting(db, "otp.daily_per_user")) || 10);
  if (await count("user_id = ? AND created_at > ?", actor.userId, iso(t - 86400_000)) >= daily) throw conflict("The daily limit of verification codes has been reached.");
  const length = Math.min(8, Math.max(4, Number(await setting(db, "otp.length")) || 6));
  const minutes = Math.min(10, Math.max(1, Number(await setting(db, "otp.expires_minutes")) || 5));
  const id = newId("otp");
  let sent: { requestId: string; expiresInSeconds: number };
  try {
    sent = await smartforeOtpSend(db, { to: phone, brand: await setting(db, "otp.brand"), length, expiresIn: minutes, reference: id });
  } catch (e) {
    const msg = e instanceof ChannelError ? e.message : "The code could not be sent.";
    await run(db, "INSERT INTO otp_requests (id, user_id, purpose, phone_hash, phone_hint, provider, status, last_reason, expires_at, created_at) VALUES (?,?,?,?,?, 'SMARTFORE', 'FAILED', ?, ?, ?)",
      id, actor.userId, purpose, h, hint(phone), (e instanceof ChannelError ? e.code ?? "error" : "error").slice(0, 30), iso(t), iso(t));
    await audit(db, { actorId: actor.userId, action: "otp.request", outcome: "FAILURE", category: "SECURITY", details: { purpose, phone: hint(phone), error: msg } });
    throw invalid(msg);
  }
  const expiresAt = iso(t + sent.expiresInSeconds * 1000);
  await tx(db, async (c) => {
    // A new code cancels the previous one at the provider: mirror that locally.
    await run(c, "UPDATE otp_requests SET status = 'SUPERSEDED' WHERE user_id = ? AND purpose = ? AND status = 'SENT'", actor.userId, purpose);
    await run(c, "INSERT INTO otp_requests (id, user_id, purpose, phone_hash, phone_hint, provider, provider_request_id, status, expires_at, created_at) VALUES (?,?,?,?,?, 'SMARTFORE', ?, 'SENT', ?, ?)",
      id, actor.userId, purpose, h, hint(phone), sent.requestId, expiresAt, iso(t));
    await audit(c, { actorId: actor.userId, action: "otp.request", category: "SECURITY", entityType: "otp_request", entityId: id, details: { purpose, phone: hint(phone) } });
  });
  return { id, expiresAt, phoneHint: hint(phone) };
}

/**
 * Checks a code the actor typed against the provider. On success for PHONE_VERIFICATION the officer record is marked
 * verified for that number. Wrong codes count toward the lock (5); expired, used or unknown codes are refused.
 */
export async function verifyOtp(db: DB, actor: Actor, otpId: string, code: string): Promise<{ verified: true }> {
  const r = await one<{ id: string; user_id: string; purpose: OtpPurpose; phone_hash: string; phone_hint: string; provider_request_id: string | null; status: string; attempts: number; expires_at: string }>(db,
    "SELECT id, user_id, purpose, phone_hash, phone_hint, provider_request_id, status, attempts, expires_at FROM otp_requests WHERE id = ?", otpId);
  if (!r || r.user_id !== actor.userId) throw notFound();
  if (!/^\d{4,8}$/.test(code.trim())) throw invalid("Enter the code you received (digits only).");
  if (r.status !== "SENT") throw conflict(r.status === "VERIFIED" ? "This code has already been used." : r.status === "LOCKED" ? "Too many wrong attempts: request a new code." : "This code is no longer valid: request a new code.");
  if (Date.parse(r.expires_at) < now().getTime()) {
    await run(db, "UPDATE otp_requests SET status = 'EXPIRED', last_reason = 'expired' WHERE id = ?", r.id);
    throw conflict(OTP_REASONS.expired);
  }
  const { phone, personnelId } = await officerPhone(db, actor);
  if (phoneHash(phone) !== r.phone_hash) throw conflict("Your mobile number changed after the code was sent: request a new code.");
  let res: { valid: boolean; reason: string | null };
  try { res = await smartforeOtpVerify(db, { to: phone, code: code.trim(), requestId: r.provider_request_id ?? "" }); }
  catch (e) { throw invalid(e instanceof ChannelError ? e.message : "The code could not be checked. Try again."); }
  if (res.valid) {
    await tx(db, async (c) => {
      await run(c, "UPDATE otp_requests SET status = 'VERIFIED', verified_at = ?, last_reason = NULL WHERE id = ? AND status = 'SENT'", nowIso(), r.id);
      if (r.purpose === "PHONE_VERIFICATION") await run(c, "UPDATE personnel_records SET phone_verified_at = ?, phone_verified_hash = ? WHERE id = ?", nowIso(), r.phone_hash, personnelId);
      await audit(c, { actorId: actor.userId, action: "otp.verify", category: "SECURITY", entityType: "otp_request", entityId: r.id, details: { purpose: r.purpose, phone: r.phone_hint } });
      if (r.purpose === "PHONE_VERIFICATION") await raise(c, { template: "AUTH_PHONE_VERIFIED", data: {}, eventKey: `otp-verified:${r.id}`, userId: actor.userId, link: "/app/profile", category: "ACCOUNT", sourceType: "otp_request", sourceId: r.id });
    });
    return { verified: true };
  }
  const attempts = r.attempts + 1;
  const reason = res.reason ?? "wrong_code";
  const locked = reason === "too_many_attempts" || attempts >= MAX_WRONG;
  const status = locked ? "LOCKED" : reason === "expired" ? "EXPIRED" : reason === "already_used" ? "VERIFIED" : reason === "not_found" ? "EXPIRED" : "SENT";
  await run(db, "UPDATE otp_requests SET attempts = ?, status = ?, last_reason = ? WHERE id = ?", attempts, status, reason.slice(0, 30), r.id);
  await audit(db, { actorId: actor.userId, action: "otp.verify", outcome: "DENIED", category: "SECURITY", entityType: "otp_request", entityId: r.id, details: { purpose: r.purpose, reason, attempts } });
  throw invalid(locked ? OTP_REASONS.too_many_attempts : OTP_REASONS[reason] ?? "The code is not correct.");
}

/** Whether the actor verified a SENSITIVE_OPERATION code in the last `minutes` (for step-up checks). */
export async function recentlyVerified(db: DB, actor: Actor, minutes = 10): Promise<boolean> {
  return Boolean(await one(db, "SELECT id FROM otp_requests WHERE user_id = ? AND purpose = 'SENSITIVE_OPERATION' AND status = 'VERIFIED' AND verified_at > ?", actor.userId, new Date(now().getTime() - minutes * 60_000).toISOString()));
}

/** The actor's phone verification state (for the profile page). */
export async function phoneVerification(db: DB, actor: Actor) {
  const p = await one<{ phone: string | null; phone_verified_at: string | null; phone_verified_hash: string | null }>(db,
    "SELECT p.phone, p.phone_verified_at, p.phone_verified_hash FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = ?", actor.userId);
  if (!p) return null;
  const phone = normalisePhone(p.phone, (await smsConfig(db)).countryCode);
  return { hasPhone: Boolean(phone), phoneHint: phone ? hint(phone) : null, verified: Boolean(phone && p.phone_verified_at && p.phone_verified_hash === phoneHash(phone)), verifiedAt: p.phone_verified_at, available: await otpAvailability(db) };
}

/** Marks codes past their expiry as EXPIRED (job housekeeping). */
export async function expireOtps(db: DB): Promise<number> {
  return (await run(db, "UPDATE otp_requests SET status = 'EXPIRED', last_reason = COALESCE(last_reason, 'expired') WHERE status = 'SENT' AND expires_at < ?", nowIso())).changes;
}
export async function listOtpRequests(db: DB, actor: Actor) {
  return all<{ id: string; purpose: string; phone_hint: string; status: string; attempts: number; created_at: string }>(db,
    "SELECT id, purpose, phone_hint, status, attempts, created_at FROM otp_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 20", actor.userId);
}
