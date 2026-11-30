/**
 * Smartfore Lending Bulk SMS integration (DEC-110): encrypted credentials, configuration validation, submission,
 * send status (network acceptance only), error classification, fallback, provider limits, bulk SMS, OTP, configurable
 * templates and notification hooks. The provider is mocked with the request and response formats of its published
 * documentation (and the live 401 format observed on 29 Nov 2026); no test calls the real provider.
 */
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { all, one, run } from "@/server/db/connection";
import { setClock } from "@/server/domain/core";
import { decrypt, encrypt, getSecret, secretStatus } from "@/server/lib/secrets";
import { dispatchDue, notificationConfig, pollDeliveryStatus, raise, renderWithOverrides, saveSmsApiKey, saveTemplateOverride, testSmsConnection } from "@/server/domain/notifications";
import { previewBulk, sendBulk, smsParts } from "@/server/domain/bulk-sms";
import { requestOtp, verifyOtp, phoneVerification } from "@/server/domain/otp";
import { assignRole } from "@/server/domain/iam";
import { setSmsFetch, smsConfig, providerProblems } from "@/server/integrations/sms";
import { setEmailTransportFactory } from "@/server/integrations/email";
import { actor, withDb } from "./helpers";
import type { DB } from "@/server/db/connection";

const KEY = "sk_live_" + "x".repeat(40);
const ENV = { ...process.env };
beforeEach(() => { process.env.ZPS_SMARTFORE_API_KEY = KEY; process.env.ZPS_SECRETS_KEY = crypto.randomBytes(32).toString("base64"); });
afterEach(() => { process.env = { ...ENV }; setSmsFetch(null); setEmailTransportFactory(null); setClock(null); });

type Call = { method: string; path: string; body: Record<string, unknown> | null; headers: Record<string, string> };
const calls: Call[] = [];
/** Mock Smartfore: `routes` maps "METHOD /path" to [status, body]. Unlisted routes answer 404. */
function mock(routes: Record<string, [number, unknown] | (() => [number, unknown])>) {
  calls.length = 0;
  setSmsFetch((async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const path = u.pathname.replace("/api/bulk/v1", "");
    const method = init?.method ?? "GET";
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : null, headers: (init?.headers ?? {}) as Record<string, string> });
    const r = routes[`${method} ${path}`] ?? routes[`${method} ${path.replace(/\/\d+(\/cancel)?$/, "/:id$1")}`];
    const [status, body] = typeof r === "function" ? r() : r ?? [404, { ok: false, error: "not_found", message: "No such send on your account." }];
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "x-ratelimit-limit": "120", "x-ratelimit-remaining": "117" } });
  }) as typeof fetch);
}
const BALANCE: [number, unknown] = [200, { ok: true, balance: 4998, sender_ids: ["ZPSOMS"] }];
async function setup(db: DB, extra: Record<string, string> = {}) {
  const kv = { "notify.sms.enabled": "1", "sms.provider": "SMARTFORE", "sms.sender_id": "ZPSOMS", "sms.approved_sender_ids": "ZPSOMS", "sms.country_code": "260", "notify.max_attempts": "3",
    "otp.enabled": "1", "otp.brand": "ZPS OMS", ...extra };
  for (const [k, v] of Object.entries(kv)) await run(db, "INSERT INTO app_settings (`key`, value, description) VALUES (?,?,'') ON DUPLICATE KEY UPDATE value = VALUES(value)", k, v);
  const p = (await one<{ p: string }>(db, "SELECT personnel_id AS p FROM users WHERE id = 'u_mu_cst'"))!.p;
  await run(db, "UPDATE personnel_records SET phone = '0971234567' WHERE id = ?", p);
  return p;
}
const raiseOne = (db: DB, key: string) => raise(db, { template: "DIR_SUBMITTED", data: { reference: "DIR-2026-000001" }, eventKey: key, userId: "u_mu_cst", link: "/app/dir/x", category: "DAILY_REPORT" });
const sms = (db: DB, key: string) => one<{ status: string; attempts: number; provider: string | null; provider_ref: string | null; last_error: string | null; next_attempt_at: string }>(db,
  "SELECT d.status, d.attempts, d.provider, d.provider_ref, d.last_error, d.next_attempt_at FROM notification_deliveries d JOIN notification_events e ON e.id = d.event_id WHERE e.event_key = ? AND d.channel = 'SMS'", key);

describe("credentials", () => {
  it("1. AES-256-GCM: round trip; tampering detected; the page sees only a hint; the audit never holds the key", () => withDb(async (db) => {
    const k = crypto.randomBytes(32);
    const e = encrypt("secret-value-123456", k);
    expect(decrypt({ ciphertext: e.ciphertext, iv: e.iv, auth_tag: e.authTag }, k)).toBe("secret-value-123456");
    expect(() => decrypt({ ciphertext: e.ciphertext, iv: e.iv, auth_tag: "00".repeat(16) }, k)).toThrow();
    const plat = await actor(db, "u_plat");
    const stored = "sk_live_" + "s".repeat(40) + "WXYZ";
    await saveSmsApiKey(db, plat, stored);
    expect(await getSecret(db, "SMARTFORE_API_KEY", "ZPS_SMARTFORE_API_KEY")).toBe(stored);
    expect(await secretStatus(db, "SMARTFORE_API_KEY", "ZPS_SMARTFORE_API_KEY")).toMatchObject({ source: "STORE", hint: "…WXYZ" });
    const row = (await one<{ ciphertext: string }>(db, "SELECT ciphertext FROM secret_store WHERE name = 'SMARTFORE_API_KEY'"))!;
    expect(row.ciphertext).not.toContain("sssss");
    const cfg = await notificationConfig(db, plat);
    expect(JSON.stringify(cfg)).not.toContain(stored);
    const ev = (await one<{ details: string }>(db, "SELECT details FROM audit_events WHERE action = 'notify.sms.key.set' ORDER BY seq DESC LIMIT 1"))!;
    expect(ev.details).not.toContain(stored);
    await expect(saveSmsApiKey(db, await actor(db, "u_sec"), stored)).rejects.toThrow(/not authorised/);
    delete process.env.ZPS_SECRETS_KEY;
    await expect(saveSmsApiKey(db, plat, stored)).rejects.toThrow(/ZPS_SECRETS_KEY/);
  }));
});

describe("configuration and connection", () => {
  it("2. the connection test reads the balance and approved sender names; an unapproved sender ID is refused", () => withDb(async (db) => {
    await setup(db, { "sms.approved_sender_ids": "", "sms.sender_id": "NOTAPPROVED" });
    mock({ "GET /balance": BALANCE });
    expect(providerProblems(await smsConfig(db), "SMARTFORE").join(" ")).toMatch(/balance check/);
    const r = await testSmsConnection(db, await actor(db, "u_plat"));
    expect(r).toMatchObject({ ok: true, balance: 4998, senderIds: ["ZPSOMS"] });
    expect(calls[0].headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(providerProblems(await smsConfig(db), "SMARTFORE").join(" ")).toMatch(/not among the provider's approved sender names/);
    expect((await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = 'sms.rate_limit'"))!.value).toMatch(/117 of 120/);
    // A wrong key: the live 401 body.
    mock({ "GET /balance": [401, { ok: false, error: "unauthorized", message: "Missing, wrong or revoked API key." }] });
    expect(await testSmsConnection(db, await actor(db, "u_plat"))).toMatchObject({ ok: false });
    expect((await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = 'sms.last_error'"))!.value).toMatch(/revoked API key/);
  }));
});

describe("submission and status", () => {
  it("3. an event's SMS is submitted with the documented body; status moves to network accepted, never delivered", () => withDb(async (db) => {
    await setup(db);
    let status = { ok: true, send_id: 184, status: "queued", accepted: 1, sent: 0, failed: 0, scheduled_for: null };
    mock({ "POST /sms": [202, { ok: true, send_id: 184, accepted: 1, skipped: 0, credits_used: 1, scheduled: false, balance: 4997 }], "GET /sends/:id": () => [200, status] });
    await raiseOne(db, "sf-1");
    await dispatchDue(db);
    const post = calls.find((c) => c.method === "POST" && c.path === "/sms")!;
    expect(post.body).toMatchObject({ to: "260971234567", sender_id: "ZPSOMS", message: expect.stringContaining("ZPS-OMS") });
    expect(String(post.body!.reference).length).toBeLessThanOrEqual(60);
    expect(await sms(db, "sf-1")).toMatchObject({ status: "SUBMITTED", provider: "SMARTFORE", provider_ref: "184" });
    const t0 = Date.now();
    setClock(() => new Date(t0 + 11 * 60_000));
    await pollDeliveryStatus(db);
    expect((await sms(db, "sf-1"))!.status).toBe("SUBMITTED"); // still queued at the provider
    status = { ...status, status: "done", sent: 1 };
    setClock(() => new Date(t0 + 22 * 60_000));
    await pollDeliveryStatus(db);
    expect((await sms(db, "sf-1"))!.status).toBe("PROVIDER_ACCEPTED");
    expect(await all(db, "SELECT id FROM notification_deliveries WHERE provider = 'SMARTFORE' AND status = 'DELIVERED'")).toEqual([]);
  }));

  it("4. errors: 422 permanent; 402 retryable and alerts technical administrators; 429 retryable; invalid JSON retryable", () => withDb(async (db) => {
    await setup(db);
    mock({ "POST /sms": [422, { ok: false, error: "invalid_sender", message: "Sender name not approved." }] });
    await raiseOne(db, "sf-422"); await dispatchDue(db);
    expect(await sms(db, "sf-422")).toMatchObject({ status: "PERMANENTLY_FAILED", attempts: 1 });
    mock({ "POST /sms": [402, { ok: false, error: "insufficient_credits", message: "Not enough credits." }] });
    await raiseOne(db, "sf-402"); await dispatchDue(db);
    expect((await sms(db, "sf-402"))!.status).toBe("RETRY_PENDING");
    expect(await all(db, "SELECT id FROM notifications WHERE dedupe_key LIKE 'provider-alert:SMS:insufficient_credits:%'")).not.toHaveLength(0);
    mock({ "POST /sms": [429, { ok: false, error: "rate_limited", message: "Too many requests." }] });
    await raiseOne(db, "sf-429"); await dispatchDue(db);
    expect((await sms(db, "sf-429"))!.status).toBe("RETRY_PENDING");
    mock({ "POST /sms": [502, "<html>Bad gateway</html>"] });
    await raiseOne(db, "sf-502"); await dispatchDue(db);
    expect(await sms(db, "sf-502")).toMatchObject({ status: "RETRY_PENDING" });
    expect((await sms(db, "sf-502"))!.last_error).toMatch(/invalid JSON/);
  }));

  it("5. a revoked key fails over to the configured fallback provider; the business event is never blocked", () => withDb(async (db) => {
    await setup(db, { "sms.fallback_provider": "BEEM" });
    process.env.ZPS_BEEM_API_KEY = "beem-key"; process.env.ZPS_BEEM_SECRET_KEY = "beem-secret";
    setSmsFetch((async (url: string | URL | Request) => String(url).includes("smartforelending")
      ? new Response(JSON.stringify({ ok: false, error: "unauthorized", message: "Missing, wrong or revoked API key." }), { status: 401 })
      : new Response(JSON.stringify({ successful: true, request_id: 77, code: 100, message: "ok", valid: 1, invalid: 0, duplicates: 0 }), { status: 200 })) as typeof fetch);
    await raiseOne(db, "sf-fb"); await dispatchDue(db);
    expect(await sms(db, "sf-fb")).toMatchObject({ status: "PROVIDER_ACCEPTED", provider: "BEEM", provider_ref: "77" });
  }));

  it("6. provider limits defer messages without consuming attempts; duplicates are impossible", () => withDb(async (db) => {
    await setup(db, { "sms.rate_per_minute": "1" });
    mock({ "POST /sms": [202, { ok: true, send_id: 1, accepted: 1, skipped: 0, credits_used: 1, scheduled: false, balance: 1 }] });
    await raiseOne(db, "sf-r1"); await raiseOne(db, "sf-r2"); await raiseOne(db, "sf-r1");
    await dispatchDue(db);
    const states = [(await sms(db, "sf-r1"))!, (await sms(db, "sf-r2"))!];
    expect(states.filter((x) => x.status === "SUBMITTED")).toHaveLength(1);
    expect(states.find((x) => x.status === "RETRY_PENDING")).toMatchObject({ attempts: 0 });
    expect(calls.filter((c) => c.path === "/sms")).toHaveLength(1);
    expect(await all(db, "SELECT id FROM notification_events WHERE event_key = 'sf-r1'")).toHaveLength(1);
  }));
});

describe("bulk SMS", () => {
  it("7. preview, authorisation, confirmation, screening, then one documented bulk request", () => withDb(async (db) => {
    await setup(db);
    const unit = (await one<{ u: string }>(db, "SELECT home_unit_id AS u FROM personnel_records p JOIN users x ON x.personnel_id = p.id WHERE x.id = 'u_mu_cst'"))!.u;
    const hqc = await actor(db, "u_hqc"); // Commissioner Operations HQ (national)
    await expect(previewBulk(db, await actor(db, "u_mu_cst"), { unitId: unit, purpose: "MEETING", message: "Parade at 08:00 tomorrow (synthetic)." })).rejects.toThrow(/not authorised/);
    await expect(previewBulk(db, hqc, { unitId: unit, purpose: "MEETING", message: "Collect the new password at the office." })).rejects.toThrow(/administrative notices only/);
    await expect(previewBulk(db, hqc, { unitId: unit, purpose: "MEETING", message: "See https://example.test for details." })).rejects.toThrow(/Links/);
    const p = await previewBulk(db, hqc, { unitId: unit, purpose: "MEETING", message: "Parade at 08:00 tomorrow (synthetic)." });
    expect(p.recipients).toBeGreaterThanOrEqual(1);
    expect(p.creditEstimate).toBe(p.recipients * p.parts);
    mock({ "POST /sms": [202, { ok: true, send_id: 900, accepted: p.recipients, skipped: 0, credits_used: p.recipients, scheduled: false, balance: 100 }] });
    await expect(sendBulk(db, hqc, { unitId: unit, purpose: "MEETING", message: "Parade at 08:00 tomorrow (synthetic).", confirmRecipients: p.recipients + 1 })).rejects.toThrow(/changed/);
    const r = await sendBulk(db, hqc, { unitId: unit, purpose: "MEETING", message: "Parade at 08:00 tomorrow (synthetic).", confirmRecipients: p.recipients });
    expect(r).toMatchObject({ status: "SUBMITTED", accepted: p.recipients });
    const post = calls.find((c) => c.path === "/sms")!;
    expect(Array.isArray(post.body!.to)).toBe(true);
    expect((post.body!.to as string[]).length).toBeLessThanOrEqual(1000);
    expect(await all(db, "SELECT id FROM audit_events WHERE action = 'comms.bulk.send' AND entity_id = ?", r.id)).toHaveLength(1);
    expect(smsParts("a".repeat(161)).parts).toBe(2);
    expect(smsParts("é".repeat(71)).parts).toBe(2);
  }));
});

describe("OTP", () => {
  it("8. signed-in officer only; code never stored; throttled; wrong codes lock; a valid code verifies the phone", () => withDb(async (db) => {
    await setup(db);
    let verify: unknown = { ok: true, valid: false, reason: "wrong_code", request_id: 17 };
    mock({ "POST /otp/send": [201, { ok: true, request_id: 17, expires_in: 300, credits_used: 1, balance: 4996 }], "POST /otp/verify": () => [200, verify] });
    const cst = await actor(db, "u_mu_cst");
    await expect(requestOtp(db, await actor(db, "u_plat"), "PHONE_VERIFICATION")).rejects.toThrow(/not linked|platform owner|no valid mobile/i);
    const r = await requestOtp(db, cst, "PHONE_VERIFICATION");
    expect(calls[0].body).toMatchObject({ to: "260971234567", brand: "ZPS OMS", length: 6, expires_in: 5, reference: r.id });
    await expect(requestOtp(db, cst, "PHONE_VERIFICATION")).rejects.toThrow(/30 seconds/);
    const cols = (await all<{ c: string }>(db, "SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'otp_requests'")).map((x) => x.c);
    expect(cols.some((c) => /code/.test(c))).toBe(false);
    for (let i = 0; i < 4; i++) await expect(verifyOtp(db, cst, r.id, "111111")).rejects.toThrow(/not correct/);
    await expect(verifyOtp(db, cst, r.id, "111111")).rejects.toThrow(/locked|Too many/);
    expect((await one<{ status: string }>(db, "SELECT status FROM otp_requests WHERE id = ?", r.id))!.status).toBe("LOCKED");
    const audits = await all<{ details: string }>(db, "SELECT details FROM audit_events WHERE action LIKE 'otp.%'");
    expect(audits.map((a) => a.details).join(" ")).not.toContain("111111");
    // A fresh code after 30 seconds: valid.
    const t0 = Date.now();
    setClock(() => new Date(t0 + 31_000));
    const r2 = await requestOtp(db, cst, "PHONE_VERIFICATION");
    verify = { ok: true, valid: true, reason: null, request_id: 17 };
    await verifyOtp(db, cst, r2.id, "123456");
    expect((await phoneVerification(db, cst))!.verified).toBe(true);
    // Verification grants no role.
    expect((await actor(db, "u_mu_cst")).assignments.length).toBe(cst.assignments.length);
    // At most 3 codes per 10 minutes.
    setClock(() => new Date(t0 + 62_000)); await requestOtp(db, cst, "PHONE_VERIFICATION");
    setClock(() => new Date(t0 + 93_000));
    await expect(requestOtp(db, cst, "PHONE_VERIFICATION")).rejects.toThrow(/3 codes/);
  }));

  it("9. provider OTP errors are reported clearly; an expired code is refused", () => withDb(async (db) => {
    await setup(db);
    mock({ "POST /otp/send": [422, { ok: false, error: "otp_off", message: "OTP is not enabled." }] });
    await expect(requestOtp(db, await actor(db, "u_mu_cst"), "PHONE_VERIFICATION")).rejects.toThrow(/OTP service is not enabled/);
    mock({ "POST /otp/send": [201, { ok: true, request_id: 18, expires_in: 300, credits_used: 1, balance: 1 }] });
    const t0 = Date.now();
    setClock(() => new Date(t0 + 31_000));
    const r = await requestOtp(db, await actor(db, "u_mu_cst"), "PHONE_VERIFICATION");
    setClock(() => new Date(t0 + 31_000 + 6 * 60_000));
    await expect(verifyOtp(db, await actor(db, "u_mu_cst"), r.id, "123456")).rejects.toThrow(/expired/);
  }));
});

describe("templates and hooks", () => {
  it("10. template overrides: placeholders only, restricted words refused, applied when rendering", () => withDb(async (db) => {
    const plat = await actor(db, "u_plat");
    await expect(saveTemplateOverride(db, plat, "DIR_SUBMITTED", "DIR {reference}", "ZPS-OMS: {secret} awaits")).rejects.toThrow(/Unknown placeholder/);
    await expect(saveTemplateOverride(db, plat, "DIR_SUBMITTED", "DIR {reference}", "ZPS-OMS: your password is ready")).rejects.toThrow(/restricted/);
    await saveTemplateOverride(db, plat, "DIR_SUBMITTED", "DIR {reference} awaits", "ZPS-OMS: A Daily Incident Report requires your attention ({reference}). Sign in to review it.");
    const r = await renderWithOverrides(db, "DIR_SUBMITTED", { reference: "DIR-2026-000009" }, "/app/dir/x", "");
    expect(r.sms).toBe("ZPS-OMS: A Daily Incident Report requires your attention (DIR-2026-000009). Sign in to review it.");
    await expect(saveTemplateOverride(db, await actor(db, "u_hqc"), "DIR_SUBMITTED", "x y z", "ZPS-OMS: something long enough")).rejects.toThrow(/not authorised/);
  }));

  it("11. account security notices reach email/SMS without a second in-app notice", () => withDb(async (db) => {
    await setup(db);
    const before = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM notifications WHERE user_id = 'u_mu_cst'"))!.c);
    const unit = (await one<{ u: string }>(db, "SELECT home_unit_id AS u FROM personnel_records p JOIN users x ON x.personnel_id = p.id WHERE x.id = 'u_mu_cst'"))!.u;
    await assignRole(db, await actor(db, "u_plat"), { userId: "u_mu_cst", roleCode: "SECTION_HEAD", orgUnitId: unit, justification: "Synthetic test grant for notification hooks." });
    const ev = await all<{ template_code: string; notification_id: string | null }>(db, "SELECT template_code, notification_id FROM notification_events WHERE user_id = 'u_mu_cst' AND template_code = 'AUTH_ACCESS_GRANTED'");
    expect(ev).toHaveLength(1);
    expect(ev[0].notification_id).toBeNull();
    const after = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM notifications WHERE user_id = 'u_mu_cst'"))!.c);
    expect(after).toBe(before + 1); // the module's own in-app notice only
    expect((await all<{ channel: string }>(db, "SELECT d.channel FROM notification_deliveries d JOIN notification_events e ON e.id = d.event_id WHERE e.user_id = 'u_mu_cst' AND e.template_code = 'AUTH_ACCESS_GRANTED'")).map((x) => x.channel).sort()).toEqual(["EMAIL", "SMS"]);
  }));
});
