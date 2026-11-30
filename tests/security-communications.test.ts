/**
 * Security verification for the communications and reporting work (Phase 9): callback authentication, separation of
 * platform, technical and command authority, and refusal of configuration changes by anyone but the platform owner.
 */
import { afterEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/notifications/sms/africastalking/[token]/route";
import { coverageOffices, getReport, reporterOf, saveDirSettings, saveReport, submitReport } from "@/server/domain/daily-reports";
import { deliveryLog, notificationConfig, requeueDelivery, sendTestMessage } from "@/server/domain/notifications";
import { reviseExpectedEnd } from "@/server/domain/deployments";
import { actor, withDb } from "./helpers";
import { testDatabaseUrl } from "./env";

const ORIGINAL = process.env.ZPS_SMS_CALLBACK_TOKEN;
afterEach(() => { if (ORIGINAL === undefined) delete process.env.ZPS_SMS_CALLBACK_TOKEN; else process.env.ZPS_SMS_CALLBACK_TOKEN = ORIGINAL; });
const call = (token: string, body = "id=ATXid_unknown&status=Success") =>
  POST(new Request(`http://localhost/api/notifications/sms/africastalking/${token}`, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" } }), { params: Promise.resolve({ token }) });

describe("Africa's Talking delivery-report callback", () => {
  it("1. refused (404) when no token is configured, when it is too short, and for a wrong token", async () => {
    delete process.env.ZPS_SMS_CALLBACK_TOKEN;
    expect((await call("anything")).status).toBe(404);
    process.env.ZPS_SMS_CALLBACK_TOKEN = "short-token";
    expect((await call("short-token")).status).toBe(404);
    process.env.ZPS_SMS_CALLBACK_TOKEN = "a".repeat(40);
    expect((await call("b".repeat(40))).status).toBe(404);
  });

  it("2. accepted with the right token; an unknown message id changes nothing and reveals nothing", async () => {
    process.env.ZPS_SMS_CALLBACK_TOKEN = "c".repeat(48);
    // The route uses the application pool. Point it at the test database even where DATABASE_URL is already set
    // (CI sets it to a database the test job never creates), and restore it afterwards.
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = testDatabaseUrl();
    try {
      const r = await call("c".repeat(48));
      expect(r.status).toBe(200);
      expect(await r.text()).toBe("OK");
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previous;
    }
  });
});

describe("separation of platform, technical and command authority", () => {
  it("3. Superadmin and Technical Services administrators get no report content or coverage view", () => withDb(async (db) => {
    const cst = await actor(db, "u_mu_cst");
    const r = await submitReport(db, cst, (await saveReport(db, cst, { outcome: "NO_REPORTABLE_INCIDENT" })).id);
    for (const u of ["u_plat", "u_mu_tech", "u_kitc_tech"]) {
      const a = await actor(db, u);
      await expect(getReport(db, a, r.id)).rejects.toThrow(/not found|scope/i);
      expect(await coverageOffices(db, a)).toEqual([]);
    }
  }));

  it("4. only the platform owner changes notification or reporting configuration; command offices cannot", () => withDb(async (db) => {
    for (const u of ["u_rom", "u_dig", "u_mu_cmd", "u_mu_tech"]) {
      const a = await actor(db, u);
      await expect(saveDirSettings(db, a, { deadline: "08:00", reminderMinutesBefore: 60, supervisorAlertMinutesAfter: 60, ackReminderHours: 24, backdateDays: 7 })).rejects.toThrow(/not authorised/);
      await expect(sendTestMessage(db, a, "EMAIL", "x@example.test")).rejects.toThrow(/not authorised/);
      await expect(requeueDelivery(db, a, "ndl_none")).rejects.toThrow(/not authorised/);
    }
    // HQ technical administration may monitor deliveries (platform.view) but not configure.
    const hqTech = await actor(db, "u_sec");
    const cfg = await notificationConfig(db, hqTech);
    expect(cfg.canConfigure).toBe(false);
    await deliveryLog(db, hqTech);
  }));

  it("5. a technical administrator who is an officer may report, but never decides deployments", () => withDb(async (db) => {
    const tech = await actor(db, "u_mu_tech");
    expect((await reporterOf(db, tech)).ok).toBe(true);
    const a = await db.query("SELECT id FROM personnel_assignments WHERE status = 'ACTIVE' LIMIT 1") as unknown as [[{ id: string }]];
    if (a[0][0]) await expect(reviseExpectedEnd(db, tech, a[0][0].id, { expectedEndDate: "2030-01-01", reason: "Attempted by a technical administrator." })).rejects.toThrow(/delegated/);
  }));
});
