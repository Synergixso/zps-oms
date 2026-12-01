/**
 * Superadmin Command Centre (v0.25): server-side authorisation, genuine figures, alert lifecycle, audit verification,
 * honest infrastructure values and per-account dashboard preferences. Synthetic data only.
 */
import { describe, expect, it } from "vitest";
import { one, run } from "@/server/db/connection";
import {
  actOnAlert, activityTrends, alertDetail, auditOverview, automationOverview, CUSTODIAN, infrastructure, integrations, listAlerts, moduleInventory,
  myDashboardPrefs, overviewKpis, provisioningOverview, refreshPlatformAlerts, resetDashboardPrefs, runAuditVerification, saveDashboardPrefs,
  securityOverview, systemHealth, workspaceDetails,
} from "@/server/domain/command-centre";
import { MODULES } from "@/lib/modules";
import { actor, withDb } from "./helpers";

const c = async (db: Parameters<typeof one>[0], sql: string, ...p: unknown[]) => Number((await one<{ c: number }>(db, sql, ...p))?.c ?? 0);

describe("Command Centre authorisation", () => {
  it("refuses accounts without platform rights (an operational executive and a unit technical administrator)", () => withDb(async (db) => {
    for (const id of ["u_dig", "u_cb_tech"]) {
      const a = await actor(db, id);
      await expect(overviewKpis(db, a)).rejects.toThrow(/not authorised/i);
      await expect(listAlerts(db, a)).rejects.toThrow(/not authorised/i);
      await expect(runAuditVerification(db, a)).rejects.toThrow(/not authorised/i);
    }
  }));
  it("the custodian designation is descriptive only: it grants no permission and is not a Police rank", () => {
    expect(CUSTODIAN.designation).toMatch(/Chief Platform Custodian/);
    expect(CUSTODIAN.boundaries.join(" ")).toMatch(/not a Police rank/);
  });
});

describe("Command Centre figures come from the database", () => {
  it("KPIs, provisioning and security counts match direct queries; availability is never invented", () => withDb(async (db) => {
    const a = await actor(db, "u_plat");
    const k = await overviewKpis(db, a);
    expect(k.activeAccounts).toBe(await c(db, "SELECT COUNT(*) AS c FROM users WHERE status = 'ACTIVE'"));
    expect(k.orgUnits).toBe(await c(db, "SELECT COUNT(*) AS c FROM org_units WHERE status = 'ACTIVE'"));
    expect(k.pendingRegistrations).toBe(await c(db, "SELECT COUNT(*) AS c FROM officer_registrations WHERE status IN ('PENDING_VERIFICATION','PENDING_APPROVAL')"));
    expect(k.availabilityPct).toBeNull();
    const p = await provisioningOverview(db, a);
    expect(p.temporaryCredentials).toBe(await c(db, "SELECT COUNT(*) AS c FROM users WHERE status = 'ACTIVE' AND must_change_password = 1"));
    // A failed sign-in appears in the security figures.
    const before = (await securityOverview(db, a)).failedLogins24h;
    await run(db, "INSERT INTO login_attempts (username, client_key, succeeded, created_at) VALUES ('nobody', 'test', 0, ?)", new Date().toISOString());
    expect((await securityOverview(db, a)).failedLogins24h).toBe(before + 1);
  }));
  it("modules come from the catalogue; infrastructure reports null rather than a guess", () => withDb(async (db) => {
    const a = await actor(db, "u_plat");
    const mods = await moduleInventory(db, a);
    expect(mods).toHaveLength(MODULES.length);
    expect(mods.find((m) => m.no === 3)!.accessible).toBe(false); // no personnel register for the Superadmin
    const inf = await infrastructure(db, a);
    expect(inf.availabilityPct).toBeNull();
    expect(inf.memoryPct).toBeGreaterThan(0);
    expect(inf.dbResponseMs).not.toBeNull();
    const t = await activityTrends(db, a, "7d");
    expect(t.find((x) => x.key === "runs")!.value).toBe(await c(db, "SELECT COUNT(*) AS c FROM job_runs WHERE started_at > ?", new Date(Date.now() - 7 * 86400000).toISOString()));
  }));
  it("health is honest: an unconfigured SMS or SMTP service is NOT CONFIGURED, never ONLINE", () => withDb(async (db) => {
    const a = await actor(db, "u_plat");
    await run(db, "UPDATE app_settings SET value = '' WHERE `key` IN ('sms.provider','smtp.host')");
    const h = await systemHealth(db, a);
    expect(h.find((r) => r.key === "sms")!.status).toBe("NOT CONFIGURED");
    expect(h.find((r) => r.key === "smtp")!.status).toBe("NOT CONFIGURED");
    expect(h.find((r) => r.key === "db")!.status).toBe("ONLINE");
    const i = await integrations(db, a);
    expect(JSON.stringify(i)).not.toMatch(/sk_(live|test)_/);
    expect(i.sms.status).toBe("NOT CONFIGURED");
  }));
  it("automation and workspace figures are read from job runs and migrations", () => withDb(async (db) => {
    const a = await actor(db, "u_plat");
    const au = await automationOverview(db, a);
    expect(au.registered).toBeGreaterThan(20);
    expect(au.runs24h).toBe(await c(db, "SELECT COUNT(*) AS c FROM job_runs WHERE started_at > ?", new Date(Date.now() - 86400000).toISOString()));
    const w = await workspaceDetails(db, a);
    expect(w.schemaVersion).toBe(await c(db, "SELECT MAX(version) AS c FROM schema_migrations"));
    expect(w.deploymentAuthorisation).toMatch(/not authorised/i);
  }));
});

describe("Platform alerts", () => {
  it("are derived from real conditions, deduplicated, and keep their history", () => withDb(async (db) => {
    await run(db, "DELETE FROM backup_runs");
    const r1 = await refreshPlatformAlerts(db);
    expect(r1.opened).toBeGreaterThan(0);
    const r2 = await refreshPlatformAlerts(db);
    expect(r2.opened).toBe(0);
    const plat = await actor(db, "u_plat");
    const backup = (await listAlerts(db, plat)).find((x) => x.title.match(/verified backup/i))!;
    expect(backup).toMatchObject({ severity: "CRITICAL", status: "NEW", occurrences: 1, condition_active: 1 });
    expect(await c(db, "SELECT COUNT(*) AS c FROM platform_alerts WHERE alert_key = 'backup.unverified'")).toBe(1);
  }));
  it("acknowledging does not resolve; resolution needs a note; closing needs the condition to clear; a recurrence reopens", () => withDb(async (db) => {
    await run(db, "DELETE FROM backup_runs");
    await refreshPlatformAlerts(db);
    const plat = await actor(db, "u_plat");
    const id = (await one<{ id: string }>(db, "SELECT id FROM platform_alerts WHERE alert_key = 'backup.unverified'"))!.id;
    await actOnAlert(db, plat, { id, op: "acknowledge" });
    let d = await alertDetail(db, plat, id);
    expect(d.alert.status).toBe("ACKNOWLEDGED");
    expect(d.alert.condition_active).toBe(1);
    await expect(actOnAlert(db, plat, { id, op: "acknowledge" })).rejects.toThrow(/cannot be/);
    await expect(actOnAlert(db, plat, { id, op: "assign", assignee: "u_dig" })).rejects.toThrow(/technical administrator/);
    await actOnAlert(db, plat, { id, op: "assign", assignee: "u_sec" });
    await actOnAlert(db, plat, { id, op: "investigate" });
    await expect(actOnAlert(db, plat, { id, op: "resolve", note: "x" })).rejects.toThrow(/Record what was done/);
    await actOnAlert(db, plat, { id, op: "resolve", note: "Backup job configured (synthetic test)." });
    await expect(actOnAlert(db, plat, { id, op: "close" })).rejects.toThrow(/still holds/);
    // The condition clears (a verified backup now exists), then the alert can close.
    await run(db, "INSERT INTO backup_runs (file_name, size_bytes, sha256, started_at, finished_at, status, verified) VALUES ('syn.sql', 10, 'abc', ?, ?, 'SUCCESS', 1)", new Date().toISOString(), new Date().toISOString());
    await refreshPlatformAlerts(db);
    await actOnAlert(db, plat, { id, op: "close" });
    // The condition returns: the closed alert reopens as NEW with a second occurrence.
    await run(db, "DELETE FROM backup_runs");
    await refreshPlatformAlerts(db);
    d = await alertDetail(db, plat, id);
    expect(d.alert).toMatchObject({ status: "NEW", occurrences: 2 });
    expect(d.events.map((e) => e.to_status)).toEqual(["NEW", "ACKNOWLEDGED", "ASSIGNED", "INVESTIGATING", "RESOLVED", "CLOSED", "NEW"]);
    expect(await c(db, "SELECT COUNT(*) AS c FROM audit_events WHERE action LIKE 'platform.alert.%' AND entity_id = ?", id)).toBe(5);
    // A Security-dashboard technical administrator can view but the DIG cannot act.
    await expect(actOnAlert(db, await actor(db, "u_dig"), { id, op: "acknowledge" })).rejects.toThrow(/not authorised/i);
  }));
});

describe("Audit verification and preferences", () => {
  it("records each verification with the requesting administrator and refuses an immediate repeat", () => withDb(async (db) => {
    const plat = await actor(db, "u_plat");
    const r = await runAuditVerification(db, plat);
    expect(r.ok).toBe(true);
    const o = await auditOverview(db, plat);
    expect(o.lastVerification).toMatchObject({ ok: 1, requested_by: "u_plat", events_checked: r.checked });
    await expect(runAuditVerification(db, plat)).rejects.toThrow(/less than a minute/);
    expect(await c(db, "SELECT COUNT(*) AS c FROM audit_events WHERE action = 'audit.chain.verify' AND actor_id = 'u_plat'")).toBe(1);
  }));
  it("dashboard preferences persist per account and never affect another account", () => withDb(async (db) => {
    const plat = await actor(db, "u_plat"), org = await actor(db, "u_org");
    await saveDashboardPrefs(db, plat, { order: ["modules", "alerts"], hidden: ["infrastructure"], quick: ["alerts", "studio"], density: "compact" });
    const p = await myDashboardPrefs(db, plat);
    expect(p.order.slice(0, 2)).toEqual(["modules", "alerts"]);
    expect(p.order).toHaveLength(12);
    expect(p).toMatchObject({ hidden: ["infrastructure"], quick: ["alerts", "studio"], density: "compact" });
    expect((await myDashboardPrefs(db, org)).density).toBe("comfortable");
    await expect(saveDashboardPrefs(db, plat, { order: [], hidden: [], quick: ["<script>"], density: "compact" })).rejects.toThrow(/not valid/);
    await expect(saveDashboardPrefs(db, await actor(db, "u_dig"), { order: [], hidden: [], quick: ["alerts"], density: "compact" })).rejects.toThrow(/platform administrators/);
    await resetDashboardPrefs(db, plat);
    expect((await myDashboardPrefs(db, plat)).density).toBe("comfortable");
  }));
});
