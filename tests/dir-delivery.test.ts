/**
 * Full-content delivery of Daily Incident Reports through the DIR inbox, email and Smartfore SMS (DEC-111).
 * Synthetic officers and text only; the SMTP server and the Smartfore API are mocked.
 * Seeded chain used: Constable (u_mu_cst) → Sergeant's office (pos_mu_sgt, u_mu_sgt) → Inspector's office (pos_mu_insp, u_mu_sec).
 */
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { all, one, run } from "@/server/db/connection";
import type { DB } from "@/server/db/connection";
import { acknowledgeReport, dirSettings, forwardReport, getReport, saveDirSettings, saveReport, submissionEstimate, submitReport } from "@/server/domain/daily-reports";
import { dirDeliveries, retryDirDelivery, sha256 } from "@/server/domain/dir-delivery";
import { dispatchDue, pollDeliveryStatus } from "@/server/domain/notifications";
import { setClock } from "@/server/domain/core";
import { setEmailTransportFactory, type EmailMessage } from "@/server/integrations/email";
import { setSmsFetch } from "@/server/integrations/sms";
import { smsSegments } from "@/server/lib/sms-segments";
import { actor, withDb } from "./helpers";

const ENV = { ...process.env };
beforeEach(() => { process.env.ZPS_SMARTFORE_API_KEY = "sk_test_" + "d".repeat(40); process.env.ZPS_SECRETS_KEY = crypto.randomBytes(32).toString("base64"); });
afterEach(() => { process.env = { ...ENV }; setSmsFetch(null); setEmailTransportFactory(null); setClock(null); });

// ── Mocks ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const mail: EmailMessage[] = [];
function mockMail(mode: "ok" | "down" = "ok") {
  mail.length = 0;
  setEmailTransportFactory(() => ({
    async verify() { /* reachable */ },
    async send(m) {
      if (mode === "down") throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNECTION" });
      mail.push(m); return { accepted: true, messageId: `<m${mail.length}@example.test>`, response: "250 OK" };
    },
  }));
}
type SmsPost = { to: string; sender_id: string; message: string; reference: string };
const posts: SmsPost[] = [];
let smsMode: "ok" | "credits" | "timeout" | "invalid" = "ok";
const sendStatus: Record<string, unknown> = { ok: true, status: "done", accepted: 1, sent: 1, failed: 0, scheduled_for: null };
function mockSmartfore() {
  posts.length = 0;
  setSmsFetch((async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname.replace("/api/bulk/v1", "");
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (init?.method === "POST" && path === "/sms") {
      if (smsMode === "timeout") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } });
      if (smsMode === "credits") return json(402, { ok: false, error: "insufficient_credits", message: "Not enough credits. Buy more in your account." });
      if (smsMode === "invalid") return json(422, { ok: false, error: "no_valid_numbers", message: "No valid phone numbers." });
      posts.push(JSON.parse(String(init.body)));
      return json(202, { ok: true, send_id: 900 + posts.length, accepted: 1, skipped: 0, credits_used: 1, scheduled: false, balance: 4000 });
    }
    if (path.startsWith("/sends/")) return json(200, sendStatus);
    if (path === "/balance") return json(200, { ok: true, balance: 4000, sender_ids: ["ZPSOMS"] });
    return json(404, { ok: false, error: "not_found", message: "Not found." });
  }) as typeof fetch);
}

// ── Set-up ────────────────────────────────────────────────────────────────────────────────────────────────────────
async function setup(db: DB, extra: Record<string, string> = {}) {
  const kv: Record<string, string> = {
    "notify.email.enabled": "1", "notify.sms.enabled": "1", "smtp.host": "smtp.example.test", "smtp.port": "587", "smtp.security": "STARTTLS", "smtp.from_address": "noreply@example.test",
    "sms.provider": "SMARTFORE", "sms.sender_id": "ZPSOMS", "sms.approved_sender_ids": "ZPSOMS", "sms.country_code": "260", "notify.max_attempts": "3",
    "dir.channel_policy.UNCLASSIFIED": "EMAIL,SMS", "dir.channel_policy.RESTRICTED": "", "dir.channel_policy.CONFIDENTIAL": "", "dir.sms_max_parts": "0", "dir.sms_require_verified_phone": "0", ...extra,
  };
  for (const [k, v] of Object.entries(kv)) await run(db, "INSERT INTO app_settings (`key`, value, description) VALUES (?,?,'') ON DUPLICATE KEY UPDATE value = VALUES(value)", k, v);
  for (const [u, email, phone] of [["u_mu_sgt", "sergeant@example.test", "0971234567"], ["u_mu_sec", "inspector@example.test", "0961234567"]]) {
    await run(db, "UPDATE personnel_records SET email = ?, phone = ? WHERE id = (SELECT personnel_id FROM users WHERE id = ?)", email, phone, u);
  }
  mockMail(); smsMode = "ok"; mockSmartfore();
}
const SUMMARY = "Demo administrative summary (synthetic): two public complaints were received and recorded at the front office; both were referred to the duty officer for follow-up tomorrow morning.";

/** Saves and submits a report as the Constable, confirming the estimated SMS credits as the page does. */
async function send(db: DB, input: Partial<Parameters<typeof saveReport>[2]> = {}) {
  const cst = await actor(db, "u_mu_cst");
  const r = await saveReport(db, cst, { outcome: "INCIDENTS", classification: "UNCLASSIFIED", incidentSummary: SUMMARY, mattersAttention: "Demo: front-office register to be checked by the supervisor.", ...input });
  const est = await submissionEstimate(db, cst, r.id);
  return { cst, est: est!, r: await submitReport(db, cst, r.id, { confirmedCredits: est!.sms.credits }) };
}
interface Row { id: string; channel: string; status: string; attempts: number; provider_ref: string | null; last_error: string | null; address: string | null }
const deliveries = async (db: DB, reportId: string, userId = "u_mu_sgt") => Object.fromEntries((await all<Row>(db,
  `SELECT d.id, d.channel, d.status, d.attempts, d.provider_ref, d.last_error, d.address FROM notification_deliveries d JOIN daily_report_message_targets t ON t.event_id = d.event_id
     JOIN daily_report_messages m ON m.id = t.message_id WHERE m.report_id = ? AND t.user_id = ?`, reportId, userId)).map((x) => [x.channel, x]));
const message = (db: DB, reportId: string) => one<{ id: string; body_text: string; body_sha256: string; sms_parts: number; sms_encoding: string; subject: string }>(db,
  "SELECT id, body_text, body_sha256, sms_parts, sms_encoding, subject FROM daily_report_messages WHERE report_id = ? ORDER BY created_at DESC LIMIT 1", reportId);

describe("one report, one recipient, three channels with the same complete text", () => {
  it("1–2. in-app, email and SMS carry exactly the authoritative message; SMS is not a sign-in notice", () => withDb(async (db) => {
    await setup(db);
    const { r } = await send(db);
    const m = (await message(db, r.id))!;
    for (const part of [r.reference, "Classification: UNCLASSIFIED", SUMMARY, "Demo: front-office register to be checked by the supervisor.", "Submitted by: ", "(Lusaka)", "Reporting date:"])
      expect(m.body_text).toContain(part);
    expect(m.body_sha256).toBe(sha256(m.body_text));
    let d = await deliveries(db, r.id);
    expect(d.IN_APP.status).toBe("DELIVERED");
    expect([d.EMAIL.status, d.SMS.status]).toEqual(["QUEUED", "QUEUED"]);
    await dispatchDue(db);
    d = await deliveries(db, r.id);
    expect(d.EMAIL.status).toBe("PROVIDER_ACCEPTED");
    expect(d.SMS).toMatchObject({ status: "SUBMITTED", provider_ref: "901", attempts: 1 });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ to: "260971234567", sender_id: "ZPSOMS", message: m.body_text });
    expect(posts[0].reference).toBe(`${d.SMS.id}.1`);
    expect(posts[0].message).not.toMatch(/sign in|log in|open (your )?email/i);
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ to: "sergeant@example.test", subject: m.subject, text: m.body_text });
    const inApp = (await one<{ body: string }>(db, "SELECT body FROM notifications WHERE user_id = 'u_mu_sgt' ORDER BY created_at DESC LIMIT 1"))!;
    expect(inApp.body).toBe(m.body_text);
    // The recipient sees the same report in the DIR inbox.
    expect((await getReport(db, await actor(db, "u_mu_sgt"), r.id)).incident_summary).toBe(SUMMARY);
  }));
});

describe("long and Unicode messages: multipart, never truncated", () => {
  it("3–5. a report over 160 characters is sent whole in GSM-7 parts of 153; Unicode text in parts of 67", () => withDb(async (db) => {
    await setup(db);
    const long = Array.from({ length: 30 }, (_, i) => `Demo administrative item ${i + 1} recorded for follow-up.`).join(" ");
    const { r, est } = await send(db, { incidentSummary: long });
    const m = (await message(db, r.id))!;
    const seg = smsSegments(m.body_text);
    expect(m.body_text.length).toBeGreaterThan(1500);
    expect(seg).toMatchObject({ encoding: "GSM-7", perPart: 153 });
    expect(m.sms_parts).toBe(Math.ceil(m.body_text.length / 153));
    expect(est.sms).toMatchObject({ parts: m.sms_parts, recipients: 1, credits: m.sms_parts });
    await dispatchDue(db);
    expect(posts[0].message).toBe(m.body_text);
    expect(posts[0].message).toContain(long);
    expect((await one<{ sms_text: string }>(db, "SELECT e.sms_text FROM notification_events e JOIN daily_report_message_targets t ON t.event_id = e.id WHERE t.message_id = ?", m.id))!.sms_text).toBe(m.body_text);
  }));

  it("4. Unicode content switches to UCS-2 (67 per part); typographic punctuation alone does not", () => withDb(async (db) => {
    await setup(db);
    expect(smsSegments("a".repeat(160)).parts).toBe(1);
    expect(smsSegments("a".repeat(161)).parts).toBe(2);
    expect(smsSegments("a".repeat(306)).parts).toBe(2);
    expect(smsSegments("a".repeat(307)).parts).toBe(3);
    expect(smsSegments("{".repeat(80)).units).toBe(160);
    const text = "Demo officer Ŋoma reported the matter (synthetic name) " + "x".repeat(100);
    const { r } = await send(db, { incidentSummary: text, mattersAttention: "Demo “quoted” – dashes … ellipsis." });
    const m = (await message(db, r.id))!;
    expect(m.sms_encoding).toBe("UCS-2");
    expect(m.sms_parts).toBe(Math.ceil(m.body_text.length / 67));
    expect(m.body_text).toContain("Ŋoma");
    expect(m.body_text).toContain("Demo \"quoted\" - dashes ... ellipsis.");
    await dispatchDue(db);
    expect(posts[0].message).toBe(m.body_text);
  }));

  it("an owner-set maximum withholds the SMS (with the reason) instead of shortening it; email still goes", () => withDb(async (db) => {
    await setup(db, { "dir.sms_max_parts": "2" });
    const { r, est } = await send(db, { incidentSummary: "Demo administrative item recorded. ".repeat(40) });
    expect(est.sms.credits).toBe(0);
    const d = await deliveries(db, r.id);
    expect(d.SMS.status).toBe("WITHHELD");
    expect(d.SMS.last_error).toMatch(/configured maximum of 2.*not shortened/);
    await dispatchDue(db);
    expect(posts).toHaveLength(0);
    expect((await deliveries(db, r.id)).EMAIL.status).toBe("PROVIDER_ACCEPTED");
  }));
});

describe("cost estimate before sending", () => {
  it("the sender must confirm the estimated SMS credits; the estimate names each recipient's channels", () => withDb(async (db) => {
    await setup(db);
    const cst = await actor(db, "u_mu_cst");
    const r = await saveReport(db, cst, { outcome: "INCIDENTS", classification: "UNCLASSIFIED", incidentSummary: SUMMARY });
    const est = (await submissionEstimate(db, cst, r.id))!;
    expect(est.recipients.map((x) => [x.userId, x.channels.EMAIL.will, x.channels.SMS.will])).toEqual([["u_mu_sgt", true, true]]);
    expect(est.sms.credits).toBe(est.sms.parts);
    await expect(submitReport(db, cst, r.id)).rejects.toThrow(/SMS credit.*confirm/);
    await expect(submitReport(db, cst, r.id, { confirmedCredits: est.sms.credits + 1 })).rejects.toThrow(/confirm/);
    expect((await submitReport(db, cst, r.id, { confirmedCredits: est.sms.credits })).status).toBe("SUBMITTED");
    expect(await submissionEstimate(db, cst, r.id)).toBeNull();
  }));
});

describe("provider failures: each channel on its own", () => {
  it("6 & 10. insufficient credits: SMS waits for a retry, email is delivered and stays delivered", () => withDb(async (db) => {
    await setup(db);
    smsMode = "credits";
    const { r } = await send(db);
    await dispatchDue(db);
    const d = await deliveries(db, r.id);
    expect(d.SMS.status).toBe("RETRY_PENDING");
    expect(d.SMS.last_error).toMatch(/credits/i);
    expect(d.EMAIL.status).toBe("PROVIDER_ACCEPTED");
    expect(d.IN_APP.status).toBe("DELIVERED");
  }));

  it("7. an invalid mobile number: SMS not sent (reason recorded); email and in-app unaffected", () => withDb(async (db) => {
    await setup(db);
    await run(db, "UPDATE personnel_records SET phone = '12' WHERE id = (SELECT personnel_id FROM users WHERE id = 'u_mu_sgt')");
    const { r, est } = await send(db);
    expect(est.recipients[0].channels.SMS).toMatchObject({ will: false });
    let d = await deliveries(db, r.id);
    expect(d.SMS.status).toBe("SKIPPED");
    expect(d.SMS.last_error).toMatch(/not valid/);
    await dispatchDue(db);
    d = await deliveries(db, r.id);
    expect(posts).toHaveLength(0);
    expect(d.EMAIL.status).toBe("PROVIDER_ACCEPTED");
    // The provider refusing the number is permanent, not retried.
    smsMode = "invalid";
    await run(db, "UPDATE personnel_records SET phone = '0971234567' WHERE id = (SELECT personnel_id FROM users WHERE id = 'u_mu_sgt')");
    await retryDirDelivery(db, await actor(db, "u_mu_cst"), d.SMS.id);
    await dispatchDue(db);
    expect((await deliveries(db, r.id)).SMS.status).toBe("PERMANENTLY_FAILED");
  }));

  it("8. timeouts and server errors are retried with back-off and end as permanently failed, never as sent", () => withDb(async (db) => {
    await setup(db);
    smsMode = "timeout";
    const { r } = await send(db);
    const t0 = Date.now();
    for (let i = 0; i < 3; i++) { setClock(() => new Date(t0 + i * 3600_000)); await dispatchDue(db); }
    const d = await deliveries(db, r.id);
    expect(d.SMS).toMatchObject({ status: "PERMANENTLY_FAILED", attempts: 3 });
    expect(Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM notification_delivery_attempts WHERE delivery_id = ?", d.SMS.id))!.c)).toBe(3);
    expect(d.EMAIL.status).toBe("PROVIDER_ACCEPTED");
  }));

  it("11. email failing does not affect the recorded SMS submission", () => withDb(async (db) => {
    await setup(db);
    mockMail("down");
    const { r } = await send(db);
    await dispatchDue(db);
    const d = await deliveries(db, r.id);
    expect(d.EMAIL.status).toBe("RETRY_PENDING");
    expect(d.SMS.status).toBe("SUBMITTED");
  }));
});

describe("no duplicates; status is network acceptance, not handset delivery", () => {
  it("9. repeated dispatch, repeated submit and repeated retry never send a second copy", () => withDb(async (db) => {
    await setup(db);
    smsMode = "invalid";
    const { cst, r } = await send(db);
    await dispatchDue(db); await dispatchDue(db);
    expect(mail).toHaveLength(1);
    let d = await deliveries(db, r.id);
    expect(d.SMS.status).toBe("PERMANENTLY_FAILED");
    await expect(submitReport(db, cst, r.id, { confirmedCredits: 1 })).rejects.toThrow(/draft or a returned/);
    smsMode = "ok";
    await retryDirDelivery(db, cst, d.SMS.id);
    await expect(retryDirDelivery(db, cst, d.SMS.id)).rejects.toThrow(/not in a failed state/);
    await dispatchDue(db); await dispatchDue(db);
    d = await deliveries(db, r.id);
    expect(posts).toHaveLength(1);
    expect(posts[0].reference).toBe(`${d.SMS.id}.2`);
    expect(mail).toHaveLength(1); // the successful email was not sent again
    await expect(retryDirDelivery(db, cst, d.EMAIL.id)).rejects.toThrow(/not in a failed state/);
  }));

  it("Smartfore `sent` becomes 'accepted by the network', never DELIVERED", () => withDb(async (db) => {
    await setup(db);
    const { r } = await send(db);
    await dispatchDue(db);
    setClock(() => new Date(Date.now() + 15 * 60_000));
    await pollDeliveryStatus(db);
    expect((await deliveries(db, r.id)).SMS.status).toBe("PROVIDER_ACCEPTED");
  }));
});

describe("classification policy, integrity and authorisation", () => {
  it("a RESTRICTED report stays in the application: email and SMS WITHHELD with the reason, audited", () => withDb(async (db) => {
    await setup(db);
    const { r, est } = await send(db, { classification: "RESTRICTED" });
    expect(est.sms.credits).toBe(0);
    const d = await deliveries(db, r.id);
    expect(d.IN_APP.status).toBe("DELIVERED");
    for (const ch of ["EMAIL", "SMS"]) { expect(d[ch].status).toBe("WITHHELD"); expect(d[ch].last_error).toMatch(/Classification RESTRICTED: .* not permitted/); }
    await dispatchDue(db);
    expect(posts).toHaveLength(0);
    expect(mail).toHaveLength(0);
    const ev = (await one<{ details: string }>(db, "SELECT details FROM audit_events WHERE action = 'dir.message.send' AND entity_id = ? ORDER BY seq DESC LIMIT 1", r.id))!;
    expect(JSON.parse(ev.details)).toMatchObject({ classification: "RESTRICTED", recipients: [{ userId: "u_mu_sgt", withheld: ["EMAIL", "SMS"] }] });
  }));

  it("the send-time check withholds a queued SMS when the policy changes and refuses altered text", () => withDb(async (db) => {
    await setup(db);
    const { r } = await send(db);
    await run(db, "UPDATE app_settings SET value = 'EMAIL' WHERE `key` = 'dir.channel_policy.UNCLASSIFIED'");
    await dispatchDue(db);
    let d = await deliveries(db, r.id);
    expect(d.SMS.status).toBe("WITHHELD");
    expect(posts).toHaveLength(0);
    expect(await one(db, "SELECT id FROM audit_events WHERE action = 'notify.delivery.withheld' AND entity_id = ?", d.SMS.id)).toBeTruthy();
    // Integrity: a stored text that no longer matches the authoritative message is never sent.
    await run(db, "UPDATE app_settings SET value = 'EMAIL,SMS' WHERE `key` = 'dir.channel_policy.UNCLASSIFIED'");
    const { r: r2 } = await send(db, { reportingDate: new Date(Date.now() - 86400_000 + 2 * 3600_000).toISOString().slice(0, 10) });
    await run(db, "UPDATE notification_events SET sms_text = CONCAT(sms_text, ' (altered)') WHERE id = (SELECT d.event_id FROM notification_deliveries d WHERE d.id = ?)", (await deliveries(db, r2.id)).SMS.id);
    await dispatchDue(db);
    d = await deliveries(db, r2.id);
    expect(d.SMS.status).toBe("PERMANENTLY_FAILED");
    expect(d.SMS.last_error).toMatch(/Integrity check failed/);
    expect(posts).toHaveLength(0);
  }));

  it("13. only office holders receive; a recipient who left the office is not sent to; others cannot send, see or retry", () => withDb(async (db) => {
    await setup(db);
    const { cst, r } = await send(db);
    // Recipients are exactly the holders of the receiving office.
    expect((await all<{ user_id: string }>(db, "SELECT t.user_id FROM daily_report_message_targets t JOIN daily_report_messages m ON m.id = t.message_id WHERE m.report_id = ?", r.id)).map((x) => x.user_id)).toEqual(["u_mu_sgt"]);
    // The holder leaves the office before dispatch: nothing is sent to them.
    await run(db, "UPDATE position_appointments SET ended_at = ? WHERE position_id = 'pos_mu_sgt' AND user_id = 'u_mu_sgt' AND ended_at IS NULL", new Date(Date.now() - 60_000).toISOString());
    await dispatchDue(db);
    const d = await deliveries(db, r.id);
    expect(d.SMS.status).toBe("WITHHELD");
    expect(d.SMS.last_error).toMatch(/no longer holds/);
    expect(posts).toHaveLength(0);
    // An unrelated officer neither sees the report nor its deliveries, nor retries them; nor can they submit it.
    const other = await actor(db, "u_mu_plt");
    await expect(getReport(db, other, r.id)).rejects.toThrow(/not found/i);
    await expect(retryDirDelivery(db, other, d.EMAIL.id)).rejects.toThrow(/Only the officer who sent/);
    await expect(submitReport(db, other, r.id)).rejects.toThrow();
    // Visibility of delivery details: the reporter sees all recipients.
    expect((await dirDeliveries(db, cst, r.id, cst.userId)).flatMap((m) => m.recipients.map((x) => x.userId))).toEqual(["u_mu_sgt"]);
  }));

  it("12. forwarding upward sends the full report with the forwarding note; every channel is audited on its own", () => withDb(async (db) => {
    await setup(db);
    const { r } = await send(db);
    const sgt = await actor(db, "u_mu_sgt");
    const rc = (await one<{ id: string }>(db, "SELECT id FROM daily_report_recipients WHERE report_id = ? AND position_id = 'pos_mu_sgt'", r.id))!;
    await acknowledgeReport(db, sgt, rc.id);
    await forwardReport(db, sgt, rc.id, "Demo: forwarded for the Inspector's information.");
    const m = (await message(db, r.id))!;
    expect(m.body_text).toContain("Forwarded by: ");
    expect(m.body_text).toContain("Forwarding note: Demo: forwarded for the Inspector's information.");
    expect(m.body_text).toContain(SUMMARY);
    await dispatchDue(db);
    const d = await deliveries(db, r.id, "u_mu_sec");
    expect(Object.keys(d).sort()).toEqual(["EMAIL", "IN_APP", "SMS"]);
    expect(posts.map((p) => p.to).sort()).toEqual(["260961234567", "260971234567"]);
    const attempts = await all<{ channel: string; outcome: string }>(db, `SELECT d.channel, a.outcome FROM notification_delivery_attempts a JOIN notification_deliveries d ON d.id = a.delivery_id
        JOIN daily_report_message_targets t ON t.event_id = d.event_id WHERE t.message_id = ? ORDER BY d.channel`, m.id);
    expect(attempts).toEqual([{ channel: "EMAIL", outcome: "ACCEPTED" }, { channel: "SMS", outcome: "SUBMITTED" }]);
    // The forwarding officer sees the deliveries of what they sent.
    const view = await dirDeliveries(db, sgt, r.id, r.reporter_user_id);
    expect(view.find((x) => x.messageId === m.id)!.recipients[0].channels.SMS!.status).toBe("SUBMITTED");
  }));

  it("only the platform owner sets the channel policy; the change is audited", () => withDb(async (db) => {
    await setup(db);
    const base = { deadline: "", reminderMinutesBefore: 60, supervisorAlertMinutesAfter: 60, ackReminderHours: 24, backdateDays: 7 };
    const policy = { UNCLASSIFIED: ["EMAIL" as const], RESTRICTED: [], CONFIDENTIAL: [] };
    await expect(saveDirSettings(db, await actor(db, "u_mu_cmd"), { ...base, policy })).rejects.toThrow(/not authorised/);
    await saveDirSettings(db, await actor(db, "u_plat"), { ...base, policy, smsMaxParts: 5, smsRequireVerifiedPhone: true });
    expect(await dirSettings(db)).toMatchObject({ policy: { UNCLASSIFIED: ["EMAIL"], RESTRICTED: [], CONFIDENTIAL: [] }, smsMaxParts: 5, smsRequireVerifiedPhone: true });
    const ev = (await one<{ details: string }>(db, "SELECT details FROM audit_events WHERE action = 'dir.settings.save' ORDER BY seq DESC LIMIT 1"))!;
    expect(JSON.parse(ev.details).policy).toEqual(policy);
    // With verification required, an unverified number is withheld from SMS (shown in the estimate before sending).
    await saveDirSettings(db, await actor(db, "u_plat"), { ...base, policy: { UNCLASSIFIED: ["EMAIL", "SMS"], RESTRICTED: [], CONFIDENTIAL: [] } });
    const cst = await actor(db, "u_mu_cst");
    const r = await saveReport(db, cst, { outcome: "INCIDENTS", classification: "UNCLASSIFIED", incidentSummary: SUMMARY });
    expect((await submissionEstimate(db, cst, r.id))!.recipients[0].channels.SMS.reason).toMatch(/not been verified/);
  }));
});
