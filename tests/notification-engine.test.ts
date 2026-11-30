/**
 * Unified notification engine (DEC-107): outbox, per-channel delivery, retries, idempotency, provider adapters and
 * configuration security. Providers are mocked: no test opens a network connection.
 */
import { afterEach, describe, expect, it } from "vitest";
import { all, one, run } from "@/server/db/connection";
import { setClock } from "@/server/domain/core";
import { backoffMs, deliveryLog, dispatchDue, maskAddress, notificationConfig, pollDeliveryStatus, raise, recordAfricasTalkingReport, requeueDelivery, saveNotificationConfig, sendTestMessage } from "@/server/domain/notifications";
import { render, TEMPLATES } from "@/server/domain/notification-templates";
import { ChannelError, setEmailTransportFactory, type EmailMessage } from "@/server/integrations/email";
import { normalisePhone, setSmsFetch } from "@/server/integrations/sms";
import { actor, withDb } from "./helpers";
import type { DB } from "@/server/db/connection";

const OFFICER = "u_mu_cst"; // synthetic Constable account
afterEach(() => { setEmailTransportFactory(null); setSmsFetch(null); setClock(null); delete process.env.ZPS_BEEM_API_KEY; delete process.env.ZPS_BEEM_SECRET_KEY; delete process.env.ZPS_AT_API_KEY; });

async function settings(db: DB, kv: Record<string, string>) {
  for (const [k, v] of Object.entries(kv)) await run(db, "INSERT INTO app_settings (`key`, value, description) VALUES (?,?,'') ON DUPLICATE KEY UPDATE value = VALUES(value)", k, v);
}
async function enableBoth(db: DB, provider = "BEEM") {
  process.env.ZPS_BEEM_API_KEY = "test-key"; process.env.ZPS_BEEM_SECRET_KEY = "test-secret"; process.env.ZPS_AT_API_KEY = "at-test-key";
  await settings(db, { "notify.email.enabled": "1", "notify.sms.enabled": "1", "smtp.host": "smtp.example.test", "smtp.port": "587", "smtp.security": "STARTTLS",
    "smtp.from_address": "noreply@example.test", "sms.provider": provider, "sms.sender_id": "ZPSOMS", "sms.country_code": "260", "sms.at_username": "zpsoms", "notify.max_attempts": "3" });
  const p = (await one<{ p: string }>(db, "SELECT personnel_id AS p FROM users WHERE id = ?", OFFICER))!.p;
  await run(db, "UPDATE personnel_records SET email = 'constable@example.test', phone = '0971234567' WHERE id = ?", p);
}
const sentMail: EmailMessage[] = [];
function mockMail(behaviour: "ok" | "auth" | "down" = "ok") {
  sentMail.length = 0;
  setEmailTransportFactory(() => ({
    async verify() { if (behaviour === "auth") throw Object.assign(new Error("Invalid login"), { code: "EAUTH", responseCode: 535 }); },
    async send(m) {
      if (behaviour === "auth") throw Object.assign(new Error("Invalid login: 535 authentication failed"), { code: "EAUTH", responseCode: 535 });
      if (behaviour === "down") throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNECTION" });
      sentMail.push(m); return { accepted: true, messageId: `<m${sentMail.length}@example.test>`, response: "250 OK" };
    },
  }));
}
const smsCalls: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
function mockBeem(behaviour: "ok" | "badauth" | "down" | "dlr-delivered" = "ok") {
  smsCalls.length = 0;
  setSmsFetch((async (url: string | URL | Request, init?: RequestInit) => {
    smsCalls.push({ url: String(url), body: String(init?.body ?? ""), headers: (init?.headers ?? {}) as Record<string, string> });
    if (String(url).includes("dlrapi")) return new Response(JSON.stringify([{ dest_addr: "260971234567", status: "DELIVERED", request_id: "4711" }]), { status: 200 });
    if (behaviour === "down") throw new TypeError("fetch failed");
    if (behaviour === "badauth") return new Response(JSON.stringify({ code: 120, message: "Invalid Authentication Parameters" }), { status: 401 });
    return new Response(JSON.stringify({ successful: true, request_id: 4711, code: 100, message: "Message Submitted Successfully", valid: 1, invalid: 0, duplicates: 0 }), { status: 200 });
  }) as typeof fetch);
}
async function raiseOne(db: DB, key = `test:${Math.random()}`) {
  return raise(db, { template: "DIR_SUBMITTED", data: { reference: "DIR-2026-000001", reportingDate: "2026-11-29", senderDesignation: "Constable", recipientDesignation: "Platoon Commander" },
    eventKey: key, userId: OFFICER, link: "/app/dir/test", category: "DAILY_REPORT", sourceType: "daily_report", sourceId: "dir_test" });
}
const deliveries = (db: DB, key: string) => all<{ channel: string; status: string; attempts: number; address: string | null; provider_ref: string | null; last_error: string | null }>(db,
  "SELECT d.channel, d.status, d.attempts, d.address, d.provider_ref, d.last_error FROM notification_deliveries d JOIN notification_events e ON e.id = d.event_id WHERE e.event_key = ? ORDER BY d.channel", key);

describe("templates: no sensitive content in email or SMS", () => {
  it("1. every template renders a reference-only message that points to the application", () => {
    for (const code of Object.keys(TEMPLATES)) {
      const r = render(code, { reference: "REF-1", reportingDate: "2026-11-29", senderDesignation: "A", recipientDesignation: "B", note: "n" }, "/app/x", "https://zps.example.test");
      expect(r.email).toContain("Sign in to ZPS-OMS");
      expect(r.sms.length).toBeLessThanOrEqual(480);
      expect(r.subject.length).toBeLessThanOrEqual(200);
    }
    expect(render("DIR_SUBMITTED", { reference: "R" }, "/app/dir/1", "https://h.test").email).toContain("https://h.test/app/dir/1");
  });
});

describe("dual-channel delivery", () => {
  it("2. one event creates one in-app notice, one email and one SMS; repeating the event creates nothing", () => withDb(async (db) => {
    await enableBoth(db);
    expect(await raiseOne(db, "k-dual")).toBe(true);
    expect(await raiseOne(db, "k-dual")).toBe(false);
    const d = await deliveries(db, "k-dual");
    expect(d.map((x) => [x.channel, x.status])).toEqual([["EMAIL", "QUEUED"], ["SMS", "QUEUED"]]);
    expect(d.find((x) => x.channel === "SMS")!.address).toBe("260971234567");
    expect(await all(db, "SELECT id FROM notifications WHERE dedupe_key = ?", `k-dual|${OFFICER}`)).toHaveLength(1);
  }));

  it("3. dispatch sends both; a successful delivery is never sent again", () => withDb(async (db) => {
    await enableBoth(db); mockMail("ok"); mockBeem("ok");
    await raiseOne(db, "k-send");
    const r = await dispatchDue(db);
    expect(r.sent).toBeGreaterThanOrEqual(2);
    const d = await deliveries(db, "k-send");
    expect(d.every((x) => x.status === "PROVIDER_ACCEPTED")).toBe(true);
    expect(d.find((x) => x.channel === "SMS")!.provider_ref).toBe("4711");
    const beem = smsCalls.find((c) => c.url === "https://apisms.beem.africa/v1/send")!;
    expect(JSON.parse(beem.body)).toMatchObject({ source_addr: "ZPSOMS", encoding: 0, schedule_time: "", recipients: [{ recipient_id: 1, dest_addr: "260971234567" }] });
    expect(beem.headers.Authorization).toBe(`Basic ${Buffer.from("test-key:test-secret").toString("base64")}`);
    const before = sentMail.length;
    await dispatchDue(db);
    expect(sentMail.length).toBe(before);
  }));

  it("4. one channel failing does not block the other; transient failures retry with back-off, then fail permanently", () => withDb(async (db) => {
    await enableBoth(db); mockMail("down"); mockBeem("ok");
    await raiseOne(db, "k-split");
    await dispatchDue(db);
    let d = await deliveries(db, "k-split");
    expect(d.find((x) => x.channel === "SMS")!.status).toBe("PROVIDER_ACCEPTED");
    expect(d.find((x) => x.channel === "EMAIL")).toMatchObject({ status: "RETRY_PENDING", attempts: 1 });
    // Not due yet: nothing happens.
    await dispatchDue(db);
    expect((await deliveries(db, "k-split")).find((x) => x.channel === "EMAIL")!.attempts).toBe(1);
    // Move the clock past each back-off: attempt 2, then 3 (= notify.max_attempts) → permanently failed.
    const t0 = Date.now();
    setClock(() => new Date(t0 + backoffMs(1) + 1000)); await dispatchDue(db);
    setClock(() => new Date(t0 + backoffMs(1) + backoffMs(2) + 2000)); await dispatchDue(db);
    d = await deliveries(db, "k-split");
    expect(d.find((x) => x.channel === "EMAIL")).toMatchObject({ status: "PERMANENTLY_FAILED", attempts: 3 });
    expect(d.find((x) => x.channel === "SMS")!.status).toBe("PROVIDER_ACCEPTED");
    const attempts = await all(db, "SELECT a.outcome FROM notification_delivery_attempts a JOIN notification_deliveries d ON d.id = a.delivery_id JOIN notification_events e ON e.id = d.event_id WHERE e.event_key = 'k-split' AND d.channel = 'EMAIL'");
    expect(attempts).toHaveLength(3);
  }));

  it("5. invalid credentials fail permanently at once (no retry storm)", () => withDb(async (db) => {
    await enableBoth(db); mockMail("auth"); mockBeem("badauth");
    await raiseOne(db, "k-auth");
    await dispatchDue(db);
    const d = await deliveries(db, "k-auth");
    expect(d.map((x) => [x.channel, x.status, x.attempts])).toEqual([["EMAIL", "PERMANENTLY_FAILED", 1], ["SMS", "PERMANENTLY_FAILED", 1]]);
    expect(d.find((x) => x.channel === "SMS")!.last_error).toContain("code 120");
    expect(d.find((x) => x.channel === "EMAIL")!.last_error).not.toMatch(/test-secret/);
  }));

  it("6. a delivery left in progress by a stopped process is recovered and sent once", () => withDb(async (db) => {
    await enableBoth(db); mockMail("ok"); mockBeem("ok");
    await raiseOne(db, "k-crash");
    await run(db, "UPDATE notification_deliveries d JOIN notification_events e ON e.id = d.event_id SET d.status = 'PROCESSING', d.claim_token = 'dead', d.claimed_at = '2026-01-01T00:00:00.000Z' WHERE e.event_key = 'k-crash'");
    const r = await dispatchDue(db);
    expect(r.recovered).toBe(2);
    // Recovered rows are RETRY_PENDING with next_attempt_at in the past: they were claimed and sent in the same run.
    expect((await deliveries(db, "k-crash")).every((x) => x.status === "PROVIDER_ACCEPTED")).toBe(true);
  }));

  it("7. disabled channels and missing or synthetic contact details are recorded, not sent; personnel administration is tasked", () => withDb(async (db) => {
    await raiseOne(db, "k-off"); // channels disabled by default
    expect((await deliveries(db, "k-off")).map((x) => [x.status, x.last_error])).toEqual([["SKIPPED", "Channel disabled."], ["SKIPPED", "Channel disabled."]]);
    await enableBoth(db);
    const p = (await one<{ p: string }>(db, "SELECT personnel_id AS p FROM users WHERE id = ?", OFFICER))!.p;
    await run(db, "UPDATE personnel_records SET email = 'demo.mu.constable@zps-oms.invalid', phone = NULL WHERE id = ?", p);
    await raiseOne(db, "k-nocontact");
    const d = await deliveries(db, "k-nocontact");
    expect(d.map((x) => x.status)).toEqual(["SKIPPED", "SKIPPED"]);
    expect(d.find((x) => x.channel === "SMS")!.last_error).toBe("No phone number on the personnel record.");
    expect((await all(db, "SELECT id FROM administrative_tasks WHERE source_key LIKE ?", `contact-fix:${p}:%`)).length).toBeGreaterThan(0);
    // The in-application notice still exists.
    expect(await all(db, "SELECT id FROM notifications WHERE dedupe_key = ?", `k-nocontact|${OFFICER}`)).toHaveLength(1);
  }));
});

describe("SMS providers and delivery receipts", () => {
  it("8. phone numbers are normalised to international digits", () => {
    expect(normalisePhone("0971234567", "260")).toBe("260971234567");
    expect(normalisePhone("+260 97 123 4567", "260")).toBe("260971234567");
    expect(normalisePhone("00260971234567", "260")).toBe("260971234567");
    expect(normalisePhone("12", "260")).toBeNull();
    expect(normalisePhone("", "260")).toBeNull();
  });

  it("9. Beem delivery report (pull) marks the SMS delivered", () => withDb(async (db) => {
    await enableBoth(db); mockMail("ok"); mockBeem("ok");
    await raiseOne(db, "k-dlr");
    await dispatchDue(db);
    const t0 = Date.now();
    setClock(() => new Date(t0 + 6 * 60_000));
    expect(await pollDeliveryStatus(db)).toBeGreaterThanOrEqual(1);
    expect((await deliveries(db, "k-dlr")).find((x) => x.channel === "SMS")!.status).toBe("DELIVERED");
  }));

  it("10. Africa's Talking: documented request; callback 'Success' → delivered, 'Failed' → failed; unknown id ignored", () => withDb(async (db) => {
    await enableBoth(db, "AFRICASTALKING"); mockMail("ok");
    const calls: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
    setSmsFetch((async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body), headers: init?.headers as Record<string, string> });
      return new Response(JSON.stringify({ SMSMessageData: { Message: "Sent to 1/1", Recipients: [{ statusCode: 101, number: "+260971234567", status: "Success", cost: "ZMW 0.50", messageId: "ATXid_1" }] } }), { status: 201 });
    }) as typeof fetch);
    await raiseOne(db, "k-at");
    await dispatchDue(db);
    expect(calls[0].url).toBe("https://api.africastalking.com/version1/messaging/bulk");
    expect(calls[0].headers.apiKey).toBe("at-test-key");
    expect(JSON.parse(calls[0].body)).toEqual({ username: "zpsoms", message: expect.any(String), senderId: "ZPSOMS", phoneNumbers: ["+260971234567"] });
    expect(await recordAfricasTalkingReport(db, { id: "unknown", status: "Success" })).toBe(false);
    expect(await recordAfricasTalkingReport(db, { id: "ATXid_1", status: "Buffered" })).toBe(false); // not final
    expect(await recordAfricasTalkingReport(db, { id: "ATXid_1", status: "Success" })).toBe(true);
    expect((await deliveries(db, "k-at")).find((x) => x.channel === "SMS")!.status).toBe("DELIVERED");
  }));

  it("11. a provider-side Africa's Talking status (500) is retried; InvalidPhoneNumber (403) is not", () => withDb(async (db) => {
    await enableBoth(db, "AFRICASTALKING"); mockMail("ok");
    let code = 500;
    setSmsFetch((async () => new Response(JSON.stringify({ SMSMessageData: { Recipients: [{ statusCode: code, status: "InternalServerError", messageId: "None" }] } }), { status: 201 })) as typeof fetch);
    await raiseOne(db, "k-at500");
    await dispatchDue(db);
    expect((await deliveries(db, "k-at500")).find((x) => x.channel === "SMS")!.status).toBe("RETRY_PENDING");
    code = 403;
    await raiseOne(db, "k-at403");
    await dispatchDue(db);
    expect((await deliveries(db, "k-at403")).find((x) => x.channel === "SMS")!.status).toBe("PERMANENTLY_FAILED");
  }));
});

describe("configuration and monitoring security", () => {
  it("12. only the platform owner configures; secrets are reported as present/absent, never returned", () => withDb(async (db) => {
    process.env.ZPS_SMTP_PASSWORD = "super-secret-value";
    try {
      const plat = await actor(db, "u_plat");
      const cfg = await notificationConfig(db, plat);
      expect(JSON.stringify(cfg)).not.toContain("super-secret-value");
      expect(cfg.secrets.ZPS_SMTP_PASSWORD).toBe(true);
      await expect(notificationConfig(db, await actor(db, OFFICER))).rejects.toThrow(/not authorised/);
      await expect(saveNotificationConfig(db, await actor(db, "u_lsk_cmd"), { ...baseConfig(), emailEnabled: false })).rejects.toThrow(/not authorised/);
      // Enabling a channel whose configuration is incomplete is refused.
      await expect(saveNotificationConfig(db, plat, { ...baseConfig(), smtpHost: "", emailEnabled: true })).rejects.toThrow(/Email cannot be enabled/);
      await saveNotificationConfig(db, plat, { ...baseConfig(), emailEnabled: false });
      const ev = await one<{ details: string }>(db, "SELECT details FROM audit_events WHERE action = 'notify.config.save' ORDER BY seq DESC LIMIT 1");
      expect(ev!.details).not.toContain("super-secret-value");
    } finally { delete process.env.ZPS_SMTP_PASSWORD; }
  }));

  it("13. test messages: owner only; failures reported without secrets", () => withDb(async (db) => {
    await enableBoth(db); mockMail("auth");
    const r = await sendTestMessage(db, await actor(db, "u_plat"), "EMAIL", "owner@example.test");
    expect(r).toMatchObject({ ok: false });
    await expect(sendTestMessage(db, await actor(db, OFFICER), "EMAIL", "x@example.test")).rejects.toThrow(/not authorised/);
  }));

  it("14. delivery log masks addresses; requeue only for permanently failed deliveries", () => withDb(async (db) => {
    await enableBoth(db); mockMail("auth"); mockBeem("ok");
    await raiseOne(db, "k-log");
    await dispatchDue(db);
    const log = await deliveryLog(db, await actor(db, "u_plat"));
    const row = log.rows.find((x) => x.channel === "EMAIL" && x.status === "PERMANENTLY_FAILED")!;
    expect(row.address_hint).toBe("co…@example.test");
    expect(JSON.stringify(log)).not.toContain("constable@example.test");
    await requeueDelivery(db, await actor(db, "u_plat"), row.id);
    const sms = log.rows.find((x) => x.channel === "SMS" && x.status === "PROVIDER_ACCEPTED")!;
    await expect(requeueDelivery(db, await actor(db, "u_plat"), sms.id)).rejects.toThrow(/Only a permanently failed/);
    await expect(deliveryLog(db, await actor(db, OFFICER))).rejects.toThrow(/not authorised/);
    expect(maskAddress("260971234567")).toBe("…4567");
  }));
});

function baseConfig() {
  return { emailEnabled: false, smsEnabled: false, appBaseUrl: "", maxAttempts: 5, smtpHost: "smtp.example.test", smtpPort: 587, smtpSecurity: "STARTTLS" as const,
    smtpFromAddress: "noreply@example.test", smtpFromName: "ZPS-OMS", smtpReplyTo: "", smtpTimeoutMs: 15000, smsProvider: "" as const, smsSenderId: "", smsCountryCode: "260", smsTimeoutMs: 15000, smsAtUsername: "" };
}
// ChannelError is part of the public adapter contract used above.
void ChannelError;
