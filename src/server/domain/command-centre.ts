/**
 * Superadmin Command Centre (owner directive of 1 Dec 2026, v0.25).
 *
 * The data and actions behind the Superadmin's technical administration workspace. Every function checks its own
 * permission on the server (platform.view to read, platform.operate to act); the dashboard never authorises alone.
 *
 * Honesty rules, enforced here rather than in the page:
 *  - every figure comes from a query, a provider response already recorded, or a measurement taken now; nothing is a
 *    literal, and a measurement that cannot be taken is reported as `null` (shown NOT AVAILABLE), never guessed;
 *  - "installed" is not "connected": an integration is ONLINE only after a recorded successful check;
 *  - only technical METADATA is read: counts, timestamps, statuses. No audit details, DIR text, message bodies,
 *    personnel data or provider secrets leave this module;
 *  - expensive work (audit-chain verification, provider calls, backups) runs only on an explicit action.
 *
 * Platform alerts are derived from real conditions by `refreshPlatformAlerts` (automation job `platform.alerts` and on
 * demand), deduplicated by key, and moved through an audited lifecycle. Acknowledging or resolving an alert never
 * changes the condition behind it; a condition that returns after resolution reopens the alert.
 */
import fs from "node:fs";
import os from "node:os";
import { z } from "zod";
import type { DB } from "../db/connection";
import { all, one, run, tx } from "../db/connection";
import { audit, verifyAuditChain } from "./audit";
import { conflict, forbidden, invalid, newId, notFound, now, nowIso } from "./core";
import { HQ_ID, hasPermission, requirePermission, type Actor } from "./policy";
import { VERSION } from "./version";
import { RELEASE, STAGE_LABEL } from "../lib/release";
import { MODULES } from "@/lib/modules";
import { smsConfig } from "../integrations/sms";
import { smtpConfig, smtpProblems } from "../integrations/email";
import { environment } from "../lib/environment";

const n = (v: unknown) => Number(v ?? 0) || 0;
const ago = (ms: number) => new Date(now().getTime() - ms).toISOString();
const H = 3600_000, D = 86400_000;
const count = async (db: DB, sql: string, ...p: unknown[]) => n((await one<{ c: number }>(db, sql, ...p))?.c);
const setting = async (db: DB, key: string) => ((await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = ?", key))?.value ?? "").trim();

/** Descriptive designation of the platform owner (directive §3). Never a Police rank, appointment or permission. */
export const CUSTODIAN = {
  designation: "Superadmin — Chief Platform Custodian",
  responsibilities: ["Chief Developer", "Chief Designer", "Principal Technical Administrator", "Platform Security Custodian", "System Architecture Steward", "Platform Configuration Administrator", "Release and Quality Assurance Custodian"],
  boundaries: [
    "Technical authority over the platform only: not a Police rank, command appointment or policy authority.",
    "Cannot change or extend its own access, approve its own elevation, or alter or delete audit events.",
    "Cannot approve business requests or issue Police instructions; command authority comes only from a held office.",
    "No access to DIR content, personnel records, intelligence or investigations through this role.",
  ],
};

export type ComponentStatus = "ONLINE" | "DEGRADED" | "OFFLINE" | "NOT CONFIGURED" | "NOT VERIFIED";
export interface HealthRow { key: string; label: string; status: ComponentStatus; detail: string; lastSuccess: string | null; lastFailure: string | null; responseMs: number | null; href?: string }

async function requireView(db: DB, actor: Actor) { await requirePermission(db, actor, "platform.view", HQ_ID); }
async function requireOperate(db: DB, actor: Actor) { await requirePermission(db, actor, "platform.operate", HQ_ID); }

// ── Executive overview ─────────────────────────────────────────────────────────────────────────────────────────────

export async function overviewKpis(db: DB, actor: Actor) {
  await requireView(db, actor);
  const t = nowIso();
  return {
    tenants: await count(db, "SELECT COUNT(*) AS c FROM tenants WHERE status = 'ACTIVE'"),
    divisions: await count(db, "SELECT COUNT(*) AS c FROM org_units WHERE unit_type = 'PROVINCIAL_DIVISION' AND status = 'ACTIVE'"),
    orgUnits: await count(db, "SELECT COUNT(*) AS c FROM org_units WHERE status = 'ACTIVE'"),
    activeAccounts: await count(db, "SELECT COUNT(*) AS c FROM users WHERE status = 'ACTIVE'"),
    pendingRegistrations: await count(db, "SELECT COUNT(*) AS c FROM officer_registrations WHERE status IN ('PENDING_VERIFICATION','PENDING_APPROVAL')"),
    activeSessions: await count(db, "SELECT COUNT(*) AS c FROM sessions WHERE expires_at > ?", t),
    failedLogins24h: await count(db, "SELECT COUNT(*) AS c FROM login_attempts WHERE succeeded = 0 AND created_at > ?", ago(D)),
    /** No availability monitoring exists in ZPS-OMS: never invented. */
    availabilityPct: null as number | null,
    processUptimeSeconds: Math.round(process.uptime()),
    at: t,
  };
}

// ── System health ──────────────────────────────────────────────────────────────────────────────────────────────────

export async function systemHealth(db: DB, actor: Actor): Promise<HealthRow[]> {
  await requireView(db, actor);
  const rows: HealthRow[] = [];
  const maintenance = (await setting(db, "platform.maintenance_mode")) === "ON";
  rows.push({ key: "app", label: "Application service", status: maintenance ? "DEGRADED" : "ONLINE", detail: maintenance ? "Maintenance mode is on" : `Process up ${Math.round(process.uptime() / 60)} min`, lastSuccess: nowIso(), lastFailure: null, responseMs: null, href: "/app/platform" });

  let dbMs: number | null = null;
  try { const t0 = performance.now(); await one(db, "SELECT 1 AS ok"); dbMs = Math.round(performance.now() - t0); } catch { /* reported below */ }
  rows.push({ key: "db", label: "MySQL / MariaDB database", status: dbMs === null ? "OFFLINE" : dbMs > 500 ? "DEGRADED" : "ONLINE", detail: dbMs === null ? "Did not answer" : `Answered in ${dbMs} ms`, lastSuccess: dbMs === null ? null : nowIso(), lastFailure: dbMs === null ? nowIso() : null, responseMs: dbMs, href: "/app/platform" });

  // Authentication: the session and account tables answer and the last sign-in time is known.
  const lastSignIn = await one<{ at: string }>(db, "SELECT MAX(created_at) AS at FROM login_attempts WHERE succeeded = 1");
  rows.push({ key: "auth", label: "Authentication and RBAC", status: dbMs === null ? "OFFLINE" : "ONLINE", detail: lastSignIn?.at ? "Sign-in and session checks answering" : "No successful sign-in recorded yet", lastSuccess: lastSignIn?.at ?? null, lastFailure: null, responseMs: null, href: "/app/security" });

  const interval = n(await setting(db, "automation.interval_minutes")) || 5;
  const lastRun = await one<{ started_at: string }>(db, "SELECT started_at FROM job_runs ORDER BY id DESC LIMIT 1");
  const lastOk = await one<{ started_at: string }>(db, "SELECT started_at FROM job_runs WHERE status = 'SUCCESS' ORDER BY id DESC LIMIT 1");
  const lastFail = await one<{ started_at: string }>(db, "SELECT started_at FROM job_runs WHERE status = 'FAILED' ORDER BY id DESC LIMIT 1");
  const failed24 = await count(db, "SELECT COUNT(*) AS c FROM job_runs WHERE status = 'FAILED' AND started_at > ?", ago(D));
  const fresh = !!lastRun && Date.parse(lastRun.started_at) > now().getTime() - interval * 3 * 60_000;
  rows.push({ key: "jobs", label: "Background-job engine", status: !lastRun ? "NOT VERIFIED" : !fresh ? "DEGRADED" : failed24 ? "DEGRADED" : "ONLINE",
    detail: !lastRun ? "No run recorded" : !fresh ? `No run in the last ${interval * 3} minutes` : failed24 ? `${failed24} failed run(s) in 24 h` : "Running on schedule", lastSuccess: lastOk?.started_at ?? null, lastFailure: lastFail?.started_at ?? null, responseMs: null, href: "/app/platform" });

  const smtp = await smtpConfig(db);
  const smtpTest = await one<{ occurred_at: string; outcome: string }>(db, "SELECT occurred_at, outcome FROM audit_events WHERE action IN ('notify.smtp.test','notify.test.email') ORDER BY seq DESC LIMIT 1");
  const smtpOk = await one<{ occurred_at: string }>(db, "SELECT occurred_at FROM audit_events WHERE action IN ('notify.smtp.test','notify.test.email') AND outcome = 'SUCCESS' ORDER BY seq DESC LIMIT 1");
  rows.push({ key: "smtp", label: "Email service (SMTP)", status: smtpProblems(smtp).length ? "NOT CONFIGURED" : !smtpTest ? "NOT VERIFIED" : smtpTest.outcome === "SUCCESS" ? "ONLINE" : "DEGRADED",
    detail: smtpProblems(smtp)[0] ?? (!smtpTest ? "Configured; no connection test recorded" : smtpTest.outcome === "SUCCESS" ? "Last connection test succeeded" : "Last connection test failed"), lastSuccess: smtpOk?.occurred_at ?? null, lastFailure: smtpTest?.outcome === "SUCCESS" ? null : smtpTest?.occurred_at ?? null, responseMs: null, href: "/app/platform/notifications" });

  const sms = await smsIntegration(db);
  rows.push({ key: "sms", label: `SMS service${sms.provider ? ` (${sms.provider === "SMARTFORE" ? "Smartfore" : sms.provider})` : ""}`, status: sms.status, detail: sms.detail, lastSuccess: sms.lastSuccessAt, lastFailure: sms.lastError ? sms.lastErrorAt : null, responseMs: null, href: "/app/platform/notifications" });

  const otpOk = sms.status === "ONLINE";
  rows.push({ key: "otp", label: "OTP service", status: sms.provider !== "SMARTFORE" ? "NOT CONFIGURED" : otpOk ? "ONLINE" : sms.status === "NOT VERIFIED" ? "NOT VERIFIED" : "DEGRADED", detail: sms.provider !== "SMARTFORE" ? "Requires the Smartfore provider" : otpOk ? "Provider answering" : "Depends on the SMS provider state", lastSuccess: null, lastFailure: null, responseMs: null, href: "/app/platform/notifications" });

  const queued = await count(db, "SELECT COUNT(*) AS c FROM notification_deliveries WHERE status IN ('QUEUED','RETRY_PENDING') AND created_at < ?", ago(H));
  rows.push({ key: "notify", label: "Notification engine", status: queued ? "DEGRADED" : "ONLINE", detail: queued ? `${queued} external deliveries waiting over an hour` : "No delivery backlog", lastSuccess: null, lastFailure: null, responseMs: null, href: "/app/platform/notifications" });

  const pdf = await one<{ at: string }>(db, "SELECT MAX(occurred_at) AS at FROM audit_events WHERE action LIKE '%.pdf' OR action LIKE '%pdf%'");
  rows.push({ key: "pdf", label: "Report and PDF generation", status: pdf?.at ? "ONLINE" : "NOT VERIFIED", detail: pdf?.at ? "Last PDF produced successfully" : "No PDF generation recorded", lastSuccess: pdf?.at ?? null, lastFailure: null, responseMs: null, href: "/app/reports" });

  const maxAge = n(await setting(db, "backup.max_age_hours")) || 24;
  const backup = await one<{ finished_at: string }>(db, "SELECT finished_at FROM backup_runs WHERE status = 'SUCCESS' AND verified = 1 ORDER BY id DESC LIMIT 1");
  const backupFail = await one<{ started_at: string }>(db, "SELECT started_at FROM backup_runs WHERE status <> 'SUCCESS' ORDER BY id DESC LIMIT 1");
  const backupFresh = !!backup && Date.parse(backup.finished_at) > now().getTime() - maxAge * H;
  rows.push({ key: "backup", label: "Database backups", status: !backup ? "NOT VERIFIED" : backupFresh ? "ONLINE" : "DEGRADED", detail: !backup ? "No verified backup" : backupFresh ? "Verified backup within policy" : `Last verified backup older than ${maxAge} h`, lastSuccess: backup?.finished_at ?? null, lastFailure: backupFail?.started_at ?? null, responseMs: null, href: "/app/platform" });

  const v = await lastAuditVerification(db);
  rows.push({ key: "audit", label: "Audit-chain integrity", status: !v ? "NOT VERIFIED" : v.ok ? "ONLINE" : "OFFLINE", detail: !v ? "Not verified from the Command Centre yet" : v.ok ? `${v.events_checked.toLocaleString()} events verified` : `Chain broken at event ${v.broken_at}`, lastSuccess: v?.ok ? v.started_at : null, lastFailure: v && !v.ok ? v.started_at : null, responseMs: v?.duration_ms ?? null, href: "/app" });

  const scanner = (process.env.ZPS_MALWARE_SCANNER ?? "").trim();
  rows.push({ key: "scan", label: "File malware scanning", status: scanner ? "NOT VERIFIED" : "NOT CONFIGURED", detail: scanner ? `Scanner "${scanner}" configured; no check recorded` : "No scanner configured (uploads refused in production)", lastSuccess: null, lastFailure: null, responseMs: null });
  return rows;
}

// ── Integrations ───────────────────────────────────────────────────────────────────────────────────────────────────

/** SMS state from configuration and the provider responses already recorded (no provider call on page load). */
async function smsIntegration(db: DB) {
  const c = await smsConfig(db);
  const lastBalance = await setting(db, "sms.last_balance");
  const m = lastBalance.match(/^(-?\d+(?:\.\d+)?)\s*\((.+)\)$/);
  const lastSuccessAt = (await setting(db, "sms.last_success_at")) || null;
  const lastErrorRaw = await setting(db, "sms.last_error");
  const em = lastErrorRaw.match(/^(.*)\((\d{4}-\d{2}-\d{2}T[^)]+)\)$/);
  const lastError = em ? em[1].trim() : lastErrorRaw || null;
  const lastErrorAt = em ? em[2] : null;
  const threshold = n(await setting(db, "sms.low_credit_threshold"));
  const balance = m ? Number(m[1]) : null;
  const keySet = c.provider ? c.secretsSet[c.provider] : false;
  let status: ComponentStatus; let detail: string;
  if (!c.provider) { status = "NOT CONFIGURED"; detail = "No SMS provider selected"; }
  else if (!keySet) { status = "NOT CONFIGURED"; detail = "Provider credential not set"; }
  else if (!lastSuccessAt && !m) { status = "NOT VERIFIED"; detail = "No successful provider response recorded"; }
  else if (lastError && lastErrorAt && (!lastSuccessAt || lastErrorAt > lastSuccessAt)) { status = "DEGRADED"; detail = "Last provider call failed"; }
  else if (balance !== null && balance <= 0) { status = "DEGRADED"; detail = "No SMS credits"; }
  else if (c.provider === "SMARTFORE" && c.senderId && !c.approvedSenderIds.includes(c.senderId)) { status = "DEGRADED"; detail = "Sender ID not approved by the provider"; }
  else { status = "ONLINE"; detail = "Provider answering"; }
  return { provider: c.provider, senderId: c.senderId || null, approvedSenderIds: c.approvedSenderIds, credentialSet: keySet, balance, balanceAt: m ? m[2] : null, lowCredit: balance !== null && threshold > 0 && balance < threshold, threshold, lastSuccessAt, lastError, lastErrorAt, status, detail };
}

export async function integrations(db: DB, actor: Actor) {
  await requireView(db, actor);
  const since7 = ago(7 * D), since30 = ago(30 * D);
  const smtp = await smtpConfig(db);
  const smtpEnabled = (await setting(db, "notify.email.enabled")) === "1";
  const smsEnabled = (await setting(db, "notify.sms.enabled")) === "1";
  const lastSmtpTest = await one<{ occurred_at: string; outcome: string }>(db, "SELECT occurred_at, outcome FROM audit_events WHERE action IN ('notify.smtp.test','notify.test.email') ORDER BY seq DESC LIMIT 1");
  const deliveries = await all<{ channel: string; status: string; c: number }>(db, "SELECT channel, status, COUNT(*) AS c FROM notification_deliveries WHERE created_at >= ? GROUP BY channel, status", since7);
  const byChannel = (ch: string) => {
    const r = deliveries.filter((d) => d.channel === ch);
    const sum = (ss: string[]) => r.filter((d) => ss.includes(d.status)).reduce((a, d) => a + n(d.c), 0);
    return { total: r.reduce((a, d) => a + n(d.c), 0), pending: sum(["QUEUED", "PROCESSING", "RETRY_PENDING"]), accepted: sum(["SUBMITTED", "PROVIDER_ACCEPTED", "SENT"]), delivered: sum(["DELIVERED"]), failed: sum(["FAILED", "PERMANENTLY_FAILED"]), withheld: sum(["WITHHELD", "SKIPPED"]) };
  };
  const otp = await all<{ status: string; c: number }>(db, "SELECT status, COUNT(*) AS c FROM otp_requests WHERE created_at >= ? GROUP BY status", since30);
  const o = (s: string) => n(otp.find((x) => x.status === s)?.c);
  const otpThrottled = await count(db, "SELECT COUNT(*) AS c FROM audit_events WHERE action LIKE 'otp.%' AND outcome = 'DENIED' AND occurred_at >= ?", since30);
  return {
    email: { configured: smtpProblems(smtp).length === 0, problem: smtpProblems(smtp)[0] ?? null, enabled: smtpEnabled, host: smtp.host || null, lastTest: lastSmtpTest ?? null, ...byChannel("EMAIL") },
    sms: { ...(await smsIntegration(db)), enabled: smsEnabled, ...byChannel("SMS") },
    inApp: byChannel("IN_APP"),
    otp: { requested: otp.reduce((a, x) => a + n(x.c), 0), verified: o("VERIFIED"), failed: o("FAILED"), expired: o("EXPIRED"), locked: o("LOCKED"), throttled: otpThrottled },
  };
}

// ── Security operations and account provisioning ──────────────────────────────────────────────────────────────────

export async function securityOverview(db: DB, actor: Actor, days = 30) {
  await requireView(db, actor);
  const since = ago(days * D);
  const series = await all<{ d: string; ok: number; bad: number }>(db,
    "SELECT LEFT(created_at, 10) AS d, SUM(succeeded = 1) AS ok, SUM(succeeded = 0) AS bad FROM login_attempts WHERE created_at >= ? GROUP BY LEFT(created_at, 10) ORDER BY d", since);
  const t = nowIso();
  return {
    failedLogins24h: await count(db, "SELECT COUNT(*) AS c FROM login_attempts WHERE succeeded = 0 AND created_at > ?", ago(D)),
    lockedAccounts: await count(db, "SELECT COUNT(*) AS c FROM users WHERE locked_until IS NOT NULL AND locked_until > ?", t),
    activeSessions: await count(db, "SELECT COUNT(*) AS c FROM sessions WHERE expires_at > ?", t),
    deniedSecurityEvents: await count(db, "SELECT COUNT(*) AS c FROM audit_events WHERE category = 'SECURITY' AND outcome = 'DENIED' AND occurred_at > ?", since),
    roleChanges: await count(db, "SELECT COUNT(*) AS c FROM audit_events WHERE category = 'IAM' AND occurred_at > ?", since),
    configChanges: await count(db, "SELECT COUNT(*) AS c FROM audit_events WHERE category = 'CONFIG' AND occurred_at > ?", since),
    privilegedActions: await count(db, "SELECT COUNT(*) AS c FROM audit_events e JOIN role_assignments a ON a.user_id = e.actor_id AND a.revoked_at IS NULL AND a.role_code IN ('SUPERADMIN','HQ_TECH_ADMIN') WHERE e.occurred_at > ?", since),
    suspended: await count(db, "SELECT COUNT(*) AS c FROM users WHERE status = 'SUSPENDED'"),
    series: series.map((r) => ({ date: r.d, ok: n(r.ok), failed: n(r.bad) })),
    days,
  };
}

export async function provisioningOverview(db: DB, actor: Actor) {
  await requireView(db, actor);
  const reg = await all<{ status: string; c: number }>(db, "SELECT status, COUNT(*) AS c FROM officer_registrations GROUP BY status");
  const r = (s: string) => n(reg.find((x) => x.status === s)?.c);
  const t = nowIso();
  return {
    pendingVerification: r("PENDING_VERIFICATION"), pendingApproval: r("PENDING_APPROVAL"), approvedAwaitingActivation: r("APPROVED"), activated: r("ACTIVATED"), rejected: r("REJECTED"),
    adminCreated: await count(db, "SELECT COUNT(*) AS c FROM officer_registrations WHERE origin = 'ADMIN_ASSISTED'"),
    activeAccounts: await count(db, "SELECT COUNT(*) AS c FROM users WHERE status = 'ACTIVE'"),
    suspendedAccounts: await count(db, "SELECT COUNT(*) AS c FROM users WHERE status = 'SUSPENDED'"),
    lockedAccounts: await count(db, "SELECT COUNT(*) AS c FROM users WHERE locked_until IS NOT NULL AND locked_until > ?", t),
    temporaryCredentials: await count(db, "SELECT COUNT(*) AS c FROM users WHERE status = 'ACTIVE' AND must_change_password = 1"),
    accessReviewsOpen: await count(db, "SELECT COUNT(*) AS c FROM access_reviews WHERE status = 'OPEN'"),
    expiringActing30d: await count(db, "SELECT COUNT(*) AS c FROM acting_appointments WHERE revoked_at IS NULL AND valid_to IS NOT NULL AND valid_to >= ? AND valid_to <= ?", t.slice(0, 10), ago(-30 * D).slice(0, 10)),
  };
}

// ── Automation ─────────────────────────────────────────────────────────────────────────────────────────────────────

export async function automationOverview(db: DB, actor: Actor) {
  await requireView(db, actor);
  const since = ago(D);
  const interval = n(await setting(db, "automation.interval_minutes")) || 5;
  const agg = await one<{ total: number; ok: number; failed: number; retried: number; avg_ms: number | null }>(db,
    `SELECT COUNT(*) AS total, SUM(status = 'SUCCESS') AS ok, SUM(status = 'FAILED') AS failed, SUM(attempts > 1) AS retried,
            AVG(CASE WHEN finished_at IS NOT NULL THEN TIMESTAMPDIFF(MICROSECOND, STR_TO_DATE(LEFT(started_at, 23), '%Y-%m-%dT%H:%i:%s.%f'), STR_TO_DATE(LEFT(finished_at, 23), '%Y-%m-%dT%H:%i:%s.%f')) / 1000 END) AS avg_ms
       FROM job_runs WHERE started_at > ?`, since);
  const running = await count(db, "SELECT COUNT(*) AS c FROM job_runs WHERE status = 'RUNNING' AND started_at > ?", ago(H));
  const last = await one<{ started_at: string }>(db, "SELECT started_at FROM job_runs ORDER BY id DESC LIMIT 1");
  const lastOk = await one<{ started_at: string }>(db, "SELECT started_at FROM job_runs WHERE status = 'SUCCESS' ORDER BY id DESC LIMIT 1");
  const recent = await all<{ id: number; job: string; trigger_type: string; started_at: string; finished_at: string | null; status: string; attempts: number; processed: number; message: string | null }>(db,
    "SELECT id, job, trigger_type, started_at, finished_at, status, attempts, processed, message FROM job_runs ORDER BY id DESC LIMIT 12");
  const schedulerOn = (process.env.ZPS_AUTOMATION ?? "").toLowerCase() !== "off";
  return {
    // Imported lazily: the job engine imports this module for the alerts job (no static cycle).
    registered: (await import("../jobs/engine")).JOBS.length, intervalMinutes: interval, schedulerOn,
    runs24h: n(agg?.total), succeeded24h: n(agg?.ok), failed24h: n(agg?.failed), retried24h: n(agg?.retried), running,
    averageMs: agg?.avg_ms === null || agg?.avg_ms === undefined ? null : Math.round(Number(agg.avg_ms)),
    lastRunAt: last?.started_at ?? null, lastSuccessAt: lastOk?.started_at ?? null,
    nextRunAt: schedulerOn && last ? new Date(Date.parse(last.started_at) + interval * 60_000).toISOString() : null,
    // The message is the job's own technical summary (counts), never a business payload.
    recent: recent.map((r) => ({ ...r, durationMs: r.finished_at ? Date.parse(r.finished_at) - Date.parse(r.started_at) : null, message: r.message ? r.message.slice(0, 160) : null })),
  };
}

// ── Audit and compliance (metadata only) ───────────────────────────────────────────────────────────────────────────

async function lastAuditVerification(db: DB) {
  return (await one<{ id: number; started_at: string; duration_ms: number; events_checked: number; ok: number; broken_at: number | null; requested_by: string | null; name: string | null }>(db,
    "SELECT v.*, u.display_name AS name FROM audit_verifications v LEFT JOIN users u ON u.id = v.requested_by ORDER BY v.id DESC LIMIT 1")) ?? null;
}

export async function auditOverview(db: DB, actor: Actor) {
  await requireView(db, actor);
  const since = ago(30 * D);
  const cats = await all<{ category: string; outcome: string; c: number }>(db, "SELECT category, outcome, COUNT(*) AS c FROM audit_events WHERE occurred_at > ? GROUP BY category, outcome", since);
  const sum = (f: (r: { category: string; outcome: string }) => boolean) => cats.filter(f).reduce((a, r) => a + n(r.c), 0);
  const last = await one<{ occurred_at: string }>(db, "SELECT occurred_at FROM audit_events ORDER BY seq DESC LIMIT 1");
  return {
    events30d: sum(() => true), lastEventAt: last?.occurred_at ?? null,
    iamChanges: sum((r) => r.category === "IAM"), configChanges: sum((r) => r.category === "CONFIG"), exports: sum((r) => r.category === "EXPORT"),
    denied: sum((r) => r.outcome === "DENIED"),
    adminActions24h: await count(db, "SELECT COUNT(*) AS c FROM audit_events e JOIN role_assignments a ON a.user_id = e.actor_id AND a.revoked_at IS NULL AND a.role_code IN ('SUPERADMIN','HQ_TECH_ADMIN') WHERE e.occurred_at > ?", ago(D)),
    lastVerification: await lastAuditVerification(db),
  };
}

/** Verifies the whole audit hash chain on request, records the result and who asked, and audits the check. */
export async function runAuditVerification(db: DB, actor: Actor) {
  await requireOperate(db, actor);
  const recent = await one<{ started_at: string }>(db, "SELECT started_at FROM audit_verifications ORDER BY id DESC LIMIT 1");
  if (recent && Date.parse(recent.started_at) > now().getTime() - 60_000) throw conflict("The audit chain was verified less than a minute ago. Try again shortly.");
  const t = nowIso();
  const t0 = performance.now();
  const r = await verifyAuditChain(db);
  const ms = Math.round(performance.now() - t0);
  await run(db, "INSERT INTO audit_verifications (requested_by, started_at, duration_ms, events_checked, ok, broken_at) VALUES (?,?,?,?,?,?)", actor.userId, t, ms, r.checked, r.ok ? 1 : 0, r.brokenAt ?? null);
  await audit(db, { actorId: actor.userId, action: "audit.chain.verify", outcome: r.ok ? "SUCCESS" : "FAILURE", category: "SECURITY", details: { checked: r.checked, brokenAt: r.brokenAt ?? null, ms } });
  return { ok: r.ok, checked: r.checked, brokenAt: r.brokenAt ?? null, ms };
}

// ── Infrastructure (measured now; null when a measurement is not possible) ───────────────────────────────────────

async function cpuPercent(sampleMs = 150): Promise<number | null> {
  const snap = () => os.cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.total += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, total: 0 });
  try {
    const a = snap(); await new Promise((r) => setTimeout(r, sampleMs)); const b = snap();
    const total = b.total - a.total;
    return total > 0 ? Math.round((1 - (b.idle - a.idle) / total) * 100) : null;
  } catch { return null; }
}

export async function infrastructure(db: DB, actor: Actor) {
  await requireView(db, actor);
  let disk: { usedPct: number; freeGb: number } | null = null;
  try { const s = fs.statfsSync(process.cwd()); const total = s.blocks * s.bsize; const free = s.bavail * s.bsize; disk = total > 0 ? { usedPct: Math.round((1 - free / total) * 100), freeGb: Math.round(free / 1e9) } : null; } catch { disk = null; }
  let conns: { current: number; max: number } | null = null;
  try {
    const cur = await one<{ Value: string }>(db, "SHOW STATUS LIKE 'Threads_connected'");
    const max = await one<{ Value: string }>(db, "SHOW VARIABLES LIKE 'max_connections'");
    conns = cur && max ? { current: n(cur.Value), max: n(max.Value) } : null;
  } catch { conns = null; }
  let dbMs: number | null = null;
  try { const t0 = performance.now(); await one(db, "SELECT 1 AS ok"); dbMs = Math.round(performance.now() - t0); } catch { dbMs = null; }
  const size = await one<{ b: number }>(db, "SELECT COALESCE(SUM(data_length + index_length), 0) AS b FROM information_schema.tables WHERE table_schema = DATABASE()");
  const backups = await one<{ b: number; c: number }>(db, "SELECT COALESCE(SUM(size_bytes), 0) AS b, COUNT(*) AS c FROM backup_runs WHERE status = 'SUCCESS'");
  const errors24 = await count(db, "SELECT COUNT(*) AS c FROM error_logs WHERE occurred_at > ?", ago(D));
  return {
    environment: environment(), cpuPct: await cpuPercent(), memoryPct: Math.round((1 - os.freemem() / os.totalmem()) * 100), memoryTotalGb: Math.round(os.totalmem() / 1e9),
    processRssMb: Math.round(process.memoryUsage().rss / 1e6), disk, processUptimeSeconds: Math.round(process.uptime()), dbConnections: conns, dbResponseMs: dbMs,
    dbSizeMb: Math.round(n(size?.b) / 1e6), backupStorageMb: Math.round(n(backups?.b) / 1e6), backupCount: n(backups?.c), errors24h: errors24,
    availabilityPct: null as number | null,
  };
}

// ── Activity analytics ─────────────────────────────────────────────────────────────────────────────────────────────

export const TREND_RANGES = { "24h": 1, "7d": 7, "30d": 30, "90d": 90 } as const;
export type TrendRange = keyof typeof TREND_RANGES;

export async function activityTrends(db: DB, actor: Actor, range: TrendRange = "30d") {
  await requireView(db, actor);
  const since = ago((TREND_RANGES[range] ?? 30) * D);
  return [
    { key: "runs", label: "Automation runs", value: await count(db, "SELECT COUNT(*) AS c FROM job_runs WHERE started_at > ?", since) },
    { key: "failedJobs", label: "Failed jobs", value: await count(db, "SELECT COUNT(*) AS c FROM job_runs WHERE status = 'FAILED' AND started_at > ?", since) },
    { key: "backups", label: "Verified backups", value: await count(db, "SELECT COUNT(*) AS c FROM backup_runs WHERE status = 'SUCCESS' AND verified = 1 AND started_at > ?", since) },
    { key: "accounts", label: "Accounts created", value: await count(db, "SELECT COUNT(*) AS c FROM users WHERE created_at > ?", since) },
    { key: "activations", label: "Accounts activated", value: await count(db, "SELECT COUNT(*) AS c FROM officer_registrations WHERE activated_at > ?", since) },
    { key: "signIns", label: "Sign-ins", value: await count(db, "SELECT COUNT(*) AS c FROM login_attempts WHERE succeeded = 1 AND created_at > ?", since) },
    { key: "notices", label: "Notifications submitted", value: await count(db, "SELECT COUNT(*) AS c FROM notification_deliveries WHERE channel <> 'IN_APP' AND created_at > ?", since) },
    { key: "failedDeliveries", label: "Failed deliveries", value: await count(db, "SELECT COUNT(*) AS c FROM notification_deliveries WHERE status IN ('FAILED','PERMANENTLY_FAILED') AND created_at > ?", since) },
  ];
}

// ── Modules and workspace ──────────────────────────────────────────────────────────────────────────────────────────

export async function moduleInventory(db: DB, actor: Actor) {
  await requireView(db, actor);
  const maintenance = (await setting(db, "platform.maintenance_mode")) === "ON";
  return MODULES.map((m) => ({
    no: m.no, name: m.name, description: m.description, icon: m.icon, href: m.href,
    status: m.planned ? "UNAVAILABLE" as const : maintenance ? "MAINTENANCE" as const : "ACTIVE" as const,
    accessible: !m.planned && (m.any.length === 0 || m.any.some((p) => hasPermission(actor, p))),
  }));
}

export async function workspaceDetails(db: DB, actor: Actor) {
  await requireView(db, actor);
  const mig = await one<{ version: number; name: string; applied_at: string }>(db, "SELECT version, name, applied_at FROM schema_migrations ORDER BY version DESC LIMIT 1");
  const backup = await one<{ finished_at: string }>(db, "SELECT finished_at FROM backup_runs WHERE status = 'SUCCESS' AND verified = 1 ORDER BY id DESC LIMIT 1");
  const drill = await one<{ finished_at: string | null; status: string }>(db, "SELECT finished_at, status FROM backup_restore_checks ORDER BY id DESC LIMIT 1");
  return {
    version: VERSION, environment: environment(), schemaVersion: mig?.version ?? null, lastMigration: mig ?? null,
    activeAccounts: await count(db, "SELECT COUNT(*) AS c FROM users WHERE status = 'ACTIVE'"), activeSessions: await count(db, "SELECT COUNT(*) AS c FROM sessions WHERE expires_at > ?", nowIso()),
    lastVerifiedBackup: backup?.finished_at ?? null, lastRestoreDrill: drill ?? null,
    releaseStage: STAGE_LABEL[RELEASE.stage], deploymentAuthorisation: RELEASE.institutional.deploymentAuthorisation.label, blockers: RELEASE.nextStageBlockers.length,
  };
}

// ── Platform alerts ────────────────────────────────────────────────────────────────────────────────────────────────

export const ALERT_STATUSES = ["NEW", "ACKNOWLEDGED", "ASSIGNED", "INVESTIGATING", "RESOLVED", "CLOSED"] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];
export type Severity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFORMATIONAL";
export const SEVERITY_ORDER: Record<Severity, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, INFORMATIONAL: 4 };
interface Condition { key: string; severity: Severity; title: string; description: string; source: string; component: string; action: string }

/** The technical conditions that currently hold. Metadata only: no Police operational content ever enters an alert. */
export async function detectConditions(db: DB): Promise<Condition[]> {
  const out: Condition[] = [];
  const maxAge = n(await setting(db, "backup.max_age_hours")) || 24;
  const backup = await one<{ finished_at: string }>(db, "SELECT finished_at FROM backup_runs WHERE status = 'SUCCESS' AND verified = 1 ORDER BY id DESC LIMIT 1");
  if (!backup || Date.parse(backup.finished_at) < now().getTime() - maxAge * H) {
    out.push({ key: "backup.unverified", severity: backup ? "HIGH" : "CRITICAL", title: "No recent verified backup", description: backup ? `The last verified backup is older than ${maxAge} hours.` : "No verified database backup has been recorded.", source: "Backups", component: "Database backup system", action: "Run a backup from Platform administration and confirm it is verified." });
  }
  const drillDays = n(await setting(db, "backup.restore_drill_days")) || 7;
  const drill = await one<{ finished_at: string }>(db, "SELECT finished_at FROM backup_restore_checks WHERE status = 'PASSED' ORDER BY id DESC LIMIT 1");
  if (!drill || Date.parse(drill.finished_at) < now().getTime() - drillDays * D) {
    out.push({ key: "restore.drill.overdue", severity: "MEDIUM", title: "Restore drill overdue", description: drill ? `No restore drill has passed in the last ${drillDays} days.` : "No restore drill has passed yet.", source: "Backups", component: "Backup verification", action: "Run a restore drill from Platform administration." });
  }
  const failedJobs = await all<{ job: string; c: number }>(db, "SELECT job, COUNT(*) AS c FROM job_runs WHERE status = 'FAILED' AND started_at > ? GROUP BY job ORDER BY c DESC", ago(D));
  if (failedJobs.length) out.push({ key: "jobs.failed", severity: "HIGH", title: "Automation jobs failing", description: `${failedJobs.reduce((a, j) => a + n(j.c), 0)} failed run(s) in 24 h: ${failedJobs.slice(0, 4).map((j) => j.job).join(", ")}.`, source: "Automation", component: "Background-job engine", action: "Open the job history, read the error and run the job again once fixed." });
  const errors = await count(db, "SELECT COUNT(*) AS c FROM error_logs WHERE occurred_at > ?", ago(D));
  if (errors) out.push({ key: "app.errors", severity: errors >= 20 ? "HIGH" : "MEDIUM", title: "Application errors recorded", description: `${errors} unhandled error(s) logged in the last 24 hours.`, source: "Application", component: "Application service", action: "Review the error log on Platform administration." });
  const sms = await smsIntegration(db);
  if (sms.provider && sms.lastError && sms.lastErrorAt && (!sms.lastSuccessAt || sms.lastErrorAt > sms.lastSuccessAt)) {
    out.push({ key: "sms.provider.error", severity: "HIGH", title: "SMS provider error", description: `The last SMS provider call failed: ${sms.lastError.slice(0, 200)}`, source: "Integrations", component: "SMS service", action: "Run the connection test on Email & SMS and check the provider account." });
  }
  if (sms.provider && sms.balance !== null && (sms.balance <= 0 || sms.lowCredit)) {
    out.push({ key: "sms.credit.low", severity: "HIGH", title: sms.balance <= 0 ? "No SMS credits" : "SMS credits low", description: `The provider reported ${sms.balance} credit(s)${sms.threshold ? ` (threshold ${sms.threshold})` : ""} on its last balance check.`, source: "Integrations", component: "SMS service", action: "Buy SMS credits with the provider, then refresh the balance." });
  }
  if (!sms.provider) out.push({ key: "sms.not_configured", severity: "INFORMATIONAL", title: "SMS gateway not configured", description: "No SMS provider is selected; SMS notices and OTP are unavailable.", source: "Integrations", component: "SMS service", action: "Configure the provider on Email & SMS when the account is ready." });
  const smtp = await smtpConfig(db);
  if (smtpProblems(smtp).length) out.push({ key: "smtp.not_configured", severity: "INFORMATIONAL", title: "Email (SMTP) not configured", description: smtpProblems(smtp)[0]!, source: "Integrations", component: "Email service", action: "Configure the SMTP account on Email & SMS." });
  const failedDel = await count(db, "SELECT COUNT(*) AS c FROM notification_deliveries WHERE status IN ('FAILED','PERMANENTLY_FAILED') AND updated_at > ?", ago(D));
  if (failedDel) out.push({ key: "delivery.failed", severity: "MEDIUM", title: "Notification deliveries failed", description: `${failedDel} email or SMS deliveries failed in the last 24 hours.`, source: "Integrations", component: "Notification engine", action: "Open the delivery log and requeue eligible deliveries." });
  const v = await lastAuditVerification(db);
  if (v && !v.ok) out.push({ key: "audit.chain.broken", severity: "CRITICAL", title: "Audit chain verification failed", description: `The last verification found a break at event ${v.broken_at}.`, source: "Audit", component: "Audit-chain integrity", action: "Preserve the database, run the independent verifier and report the incident." });
  else if (!v || Date.parse(v.started_at) < now().getTime() - 7 * D) out.push({ key: "audit.chain.unverified", severity: "LOW", title: "Audit chain not verified recently", description: "No audit-chain verification in the last 7 days.", source: "Audit", component: "Audit-chain integrity", action: "Use Verify audit chain on the Command Centre." });
  const backlog = await count(db, "SELECT COUNT(*) AS c FROM officer_registrations WHERE status IN ('PENDING_VERIFICATION','PENDING_APPROVAL') AND created_at < ?", ago(3 * D));
  if (backlog) out.push({ key: "registrations.backlog", severity: "MEDIUM", title: "Registrations waiting over 3 days", description: `${backlog} officer registration(s) have waited more than 3 days for a decision.`, source: "Accounts", component: "Registration processing", action: "Review the queue on Officer accounts." });
  const failedLogins = await count(db, "SELECT COUNT(*) AS c FROM login_attempts WHERE succeeded = 0 AND created_at > ?", ago(H));
  if (failedLogins >= 20) out.push({ key: "auth.failed_logins", severity: "HIGH", title: "Unusual failed sign-ins", description: `${failedLogins} failed sign-in attempts in the last hour.`, source: "Security", component: "Authentication", action: "Review Security events for the affected accounts and devices." });
  if ((await setting(db, "platform.maintenance_mode")) === "ON") out.push({ key: "platform.maintenance", severity: "MEDIUM", title: "Maintenance mode is on", description: "Users other than technical administrators cannot work.", source: "Platform", component: "Application service", action: "Turn maintenance mode off when the work is complete." });
  if (RELEASE.nextStageBlockers.length) out.push({ key: "release.blockers", severity: "INFORMATIONAL", title: "Release readiness blockers open", description: `${RELEASE.nextStageBlockers.length} item(s) block the next release stage; production deployment is not authorised.`, source: "Release", component: "Release management", action: "Review the Developer & Design Studio release status." });
  return out;
}

async function nextAlertRef(db: DB) {
  const m = await one<{ m: string | null }>(db, "SELECT MAX(reference) AS m FROM platform_alerts");
  return `ALR-${String((m?.m ? Number(m.m.slice(4)) : 0) + 1).padStart(6, "0")}`;
}

/** Brings the alert register in line with the conditions that hold now. Idempotent; run by the automation job. */
export async function refreshPlatformAlerts(db: DB): Promise<{ opened: number; reopened: number; cleared: number }> {
  const conds = await detectConditions(db);
  const t = nowIso();
  let opened = 0, reopened = 0, cleared = 0;
  await tx(db, async (db) => {
    const existing = await all<{ id: string; alert_key: string; status: AlertStatus; condition_active: number }>(db, "SELECT id, alert_key, status, condition_active FROM platform_alerts FOR UPDATE");
    for (const c of conds) {
      const e = existing.find((x) => x.alert_key === c.key);
      const desc = { severity: c.severity, title: c.title, description: c.description, source: c.source, component: c.component, action: c.action };
      if (!e) {
        const id = newId("alr");
        await run(db, `INSERT INTO platform_alerts (id, reference, alert_key, severity, title, description, source, component, recommended_action, status, condition_active, occurrences, first_seen_at, last_seen_at)
                       VALUES (?,?,?,?,?,?,?,?,?, 'NEW', 1, 1, ?, ?)`, id, await nextAlertRef(db), c.key, desc.severity, desc.title, desc.description, desc.source, desc.component, desc.action, t, t);
        await run(db, "INSERT INTO platform_alert_events (alert_id, from_status, to_status, actor_id, note, created_at) VALUES (?, NULL, 'NEW', NULL, 'Condition detected', ?)", id, t);
        opened++;
        continue;
      }
      const recurs = e.condition_active === 0;
      const reopen = recurs && (e.status === "RESOLVED" || e.status === "CLOSED");
      await run(db, `UPDATE platform_alerts SET severity = ?, title = ?, description = ?, source = ?, component = ?, recommended_action = ?, last_seen_at = ?, condition_active = 1, cleared_at = NULL,
                     occurrences = occurrences + ?, status = ?, resolved_by = ?, resolved_at = ?, resolution_note = ?, version = version + 1 WHERE id = ?`,
        desc.severity, desc.title, desc.description, desc.source, desc.component, desc.action, t, recurs ? 1 : 0, reopen ? "NEW" : e.status,
        ...(reopen ? [null, null, null] : await keepResolution(db, e.id)), e.id);
      if (reopen) { await run(db, "INSERT INTO platform_alert_events (alert_id, from_status, to_status, actor_id, note, created_at) VALUES (?,?, 'NEW', NULL, 'Condition recurred after resolution', ?)", e.id, e.status, t); reopened++; }
    }
    for (const e of existing.filter((x) => x.condition_active === 1 && !conds.some((c) => c.key === x.alert_key))) {
      await run(db, "UPDATE platform_alerts SET condition_active = 0, cleared_at = ?, version = version + 1 WHERE id = ?", t, e.id);
      cleared++;
    }
  });
  return { opened, reopened, cleared };
}

async function keepResolution(db: DB, id: string) {
  const r = await one<{ resolved_by: string | null; resolved_at: string | null; resolution_note: string | null }>(db, "SELECT resolved_by, resolved_at, resolution_note FROM platform_alerts WHERE id = ?", id);
  return [r?.resolved_by ?? null, r?.resolved_at ?? null, r?.resolution_note ?? null];
}

export interface AlertRow { id: string; reference: string; severity: Severity; title: string; description: string; source: string; component: string; recommended_action: string; status: AlertStatus; condition_active: number; occurrences: number; first_seen_at: string; last_seen_at: string; cleared_at: string | null; assigned_to: string | null; assignee: string | null; resolved_at: string | null; resolver: string | null; resolution_note: string | null; version: number }

export async function listAlerts(db: DB, actor: Actor, f: { open?: boolean } = {}): Promise<AlertRow[]> {
  await requireView(db, actor);
  const rows = await all<AlertRow>(db, `SELECT a.*, u.display_name AS assignee, r.display_name AS resolver FROM platform_alerts a
      LEFT JOIN users u ON u.id = a.assigned_to LEFT JOIN users r ON r.id = a.resolved_by ${f.open ? "WHERE a.status NOT IN ('RESOLVED','CLOSED')" : ""} ORDER BY a.last_seen_at DESC LIMIT 200`);
  return rows.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.last_seen_at.localeCompare(a.last_seen_at));
}

export async function alertDetail(db: DB, actor: Actor, id: string) {
  await requireView(db, actor);
  const a = (await listAlerts(db, actor)).find((x) => x.id === id);
  if (!a) throw notFound();
  const events = await all<{ from_status: string | null; to_status: string; note: string | null; created_at: string; actor: string | null }>(db,
    "SELECT e.from_status, e.to_status, e.note, e.created_at, u.display_name AS actor FROM platform_alert_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.alert_id = ? ORDER BY e.id", id);
  return { alert: a, events };
}

/** Accounts that may be assigned technical incidents: holders of platform.operate (Superadmin, HQ Tech). */
export async function alertAssignees(db: DB, actor: Actor) {
  await requireView(db, actor);
  return all<{ id: string; name: string }>(db, `SELECT DISTINCT u.id, u.display_name AS name FROM users u JOIN role_assignments a ON a.user_id = u.id AND a.revoked_at IS NULL
      WHERE u.status = 'ACTIVE' AND a.role_code IN ('SUPERADMIN','HQ_TECH_ADMIN') ORDER BY u.display_name`);
}

const TRANSITIONS: Record<string, AlertStatus[]> = {
  acknowledge: ["NEW"], assign: ["NEW", "ACKNOWLEDGED", "ASSIGNED", "INVESTIGATING"], investigate: ["ACKNOWLEDGED", "ASSIGNED"],
  resolve: ["ACKNOWLEDGED", "ASSIGNED", "INVESTIGATING"], close: ["RESOLVED"], reopen: ["RESOLVED"],
};
const TARGET: Record<string, AlertStatus> = { acknowledge: "ACKNOWLEDGED", assign: "ASSIGNED", investigate: "INVESTIGATING", resolve: "RESOLVED", close: "CLOSED", reopen: "INVESTIGATING" };
export const alertActionSchema = z.object({
  id: z.string().min(1), op: z.enum(["acknowledge", "assign", "investigate", "resolve", "close", "reopen"]),
  assignee: z.string().optional(), note: z.string().trim().max(300).optional(),
});

/** One lifecycle step on a platform alert. Audited; never changes the underlying condition. */
export async function actOnAlert(db: DB, actor: Actor, input: z.input<typeof alertActionSchema>) {
  await requireOperate(db, actor);
  const d = alertActionSchema.parse(input);
  await tx(db, async (db) => {
    const a = await one<{ id: string; reference: string; status: AlertStatus; condition_active: number }>(db, "SELECT id, reference, status, condition_active FROM platform_alerts WHERE id = ? FOR UPDATE", d.id);
    if (!a) throw notFound();
    if (!TRANSITIONS[d.op].includes(a.status)) throw conflict(`An alert that is ${a.status.toLowerCase()} cannot be ${d.op === "reopen" ? "reopened" : `${d.op}d`}.`);
    const note = d.note?.trim() || null;
    if ((d.op === "resolve" || d.op === "reopen") && (!note || note.length < 5)) throw invalid("Record what was done (at least 5 characters).");
    if (d.op === "close" && a.condition_active) throw conflict("The condition behind this alert still holds. Close it only once the condition has cleared.");
    let assignee: string | null = null;
    if (d.op === "assign") {
      const ok = (await alertAssignees(db, actor)).find((u) => u.id === d.assignee);
      if (!ok) throw invalid("Choose a technical administrator who holds platform operation rights.");
      assignee = ok.id;
    }
    const t = nowIso(), to = TARGET[d.op];
    if (d.op === "assign") await run(db, "UPDATE platform_alerts SET status = ?, assigned_to = ?, version = version + 1 WHERE id = ?", to, assignee, a.id);
    else if (d.op === "resolve") await run(db, "UPDATE platform_alerts SET status = ?, resolved_by = ?, resolved_at = ?, resolution_note = ?, version = version + 1 WHERE id = ?", to, actor.userId, t, note, a.id);
    else if (d.op === "reopen") await run(db, "UPDATE platform_alerts SET status = ?, resolved_by = NULL, resolved_at = NULL, resolution_note = NULL, version = version + 1 WHERE id = ?", to, a.id);
    else await run(db, "UPDATE platform_alerts SET status = ?, version = version + 1 WHERE id = ?", to, a.id);
    await run(db, "INSERT INTO platform_alert_events (alert_id, from_status, to_status, actor_id, note, created_at) VALUES (?,?,?,?,?,?)", a.id, a.status, to, actor.userId, note ?? (assignee ? `Assigned to ${assignee}` : null), t);
    await audit(db, { actorId: actor.userId, action: `platform.alert.${d.op}`, category: "CONFIG", entityType: "platform_alert", entityId: a.id, details: { reference: a.reference, from: a.status, to, assignee } });
  });
}

export async function refreshAlertsNow(db: DB, actor: Actor) {
  await requireOperate(db, actor);
  const r = await refreshPlatformAlerts(db);
  await audit(db, { actorId: actor.userId, action: "platform.alert.refresh", category: "CONFIG", details: r });
  return r;
}

// ── Dashboard preferences (one account's own layout) ───────────────────────────────────────────────────────────────

export const WIDGETS = [
  { key: "alerts", label: "Alerts and incidents" }, { key: "health", label: "System health" }, { key: "security", label: "Security operations" },
  { key: "provisioning", label: "Account provisioning and access" }, { key: "integrations", label: "Email, SMS and OTP" }, { key: "automation", label: "Automation and background jobs" },
  { key: "audit", label: "Audit and compliance" }, { key: "infrastructure", label: "Infrastructure and resources" }, { key: "trends", label: "Key activity trends" },
  { key: "usage", label: "System usage" }, { key: "modules", label: "System modules" }, { key: "workspace", label: "Workspace details" },
] as const;
export type WidgetKey = (typeof WIDGETS)[number]["key"];
export const QUICK_ACTIONS = [
  { key: "createAccount", label: "Create Officer Account", href: "/app/admin/registrations/new", icon: "userPlus" },
  { key: "registrations", label: "Review Registrations", href: "/app/admin/registrations", icon: "clipboardCheck" },
  { key: "users", label: "Manage Users & Roles", href: "/app/admin/users", icon: "users" },
  { key: "health", label: "System Health", href: "/app/platform", icon: "chartMonitor" },
  { key: "integrations", label: "Email / SMS / OTP", href: "/app/platform/notifications", icon: "mail" },
  { key: "backup", label: "Run or Verify Backup", href: "/app/platform", icon: "database" },
  { key: "security", label: "Security Events", href: "/app/security", icon: "shield" },
  { key: "alerts", label: "Alerts & Incidents", href: "/app/platform/alerts", icon: "bell" },
  { key: "studio", label: "Developer & Design Studio", href: "/app/platform/studio", icon: "laptop" },
  { key: "release", label: "Release Status", href: "/app/platform/studio#release", icon: "starShield" },
] as const;
export type QuickKey = (typeof QUICK_ACTIONS)[number]["key"];

export interface DashboardPrefs { order: WidgetKey[]; hidden: WidgetKey[]; quick: QuickKey[]; density: "comfortable" | "compact" }
export const DEFAULT_PREFS: DashboardPrefs = { order: WIDGETS.map((w) => w.key), hidden: [], quick: ["createAccount", "registrations", "users", "health", "integrations", "backup"], density: "comfortable" };

const W = WIDGETS.map((w) => w.key) as [WidgetKey, ...WidgetKey[]];
const Qk = QUICK_ACTIONS.map((q) => q.key) as [QuickKey, ...QuickKey[]];
export const prefsSchema = z.object({ order: z.array(z.enum(W)).max(W.length), hidden: z.array(z.enum(W)).max(W.length), quick: z.array(z.enum(Qk)).min(1).max(Qk.length), density: z.enum(["comfortable", "compact"]) });

function normalise(p: DashboardPrefs): DashboardPrefs {
  const order = [...new Set(p.order)].filter((k) => W.includes(k));
  for (const k of W) if (!order.includes(k)) order.push(k);
  return { order, hidden: [...new Set(p.hidden)], quick: [...new Set(p.quick)], density: p.density };
}

/** The signed-in account's own layout; defaults when none saved or the stored value is unreadable. */
export async function myDashboardPrefs(db: DB, actor: Actor): Promise<DashboardPrefs> {
  const r = await one<{ prefs: string }>(db, "SELECT prefs FROM dashboard_preferences WHERE user_id = ?", actor.userId);
  if (!r) return DEFAULT_PREFS;
  try { const p = prefsSchema.safeParse(JSON.parse(r.prefs)); return p.success ? normalise(p.data) : DEFAULT_PREFS; } catch { return DEFAULT_PREFS; }
}

/** Saves the actor's OWN layout only (the user id comes from the session, never the browser). */
export async function saveDashboardPrefs(db: DB, actor: Actor, input: unknown) {
  if (!hasPermission(actor, "platform.view")) throw forbidden("Dashboard customisation is available to platform administrators.");
  const p = prefsSchema.safeParse(input);
  if (!p.success) throw invalid("The dashboard layout is not valid.");
  const v = JSON.stringify(normalise(p.data));
  await run(db, "INSERT INTO dashboard_preferences (user_id, prefs, updated_at) VALUES (?,?,?) ON DUPLICATE KEY UPDATE prefs = VALUES(prefs), updated_at = VALUES(updated_at)", actor.userId, v, nowIso());
  await audit(db, { actorId: actor.userId, action: "dashboard.preferences.save", category: "CONFIG", entityType: "user", entityId: actor.userId });
}

export async function resetDashboardPrefs(db: DB, actor: Actor) {
  await run(db, "DELETE FROM dashboard_preferences WHERE user_id = ?", actor.userId);
  await audit(db, { actorId: actor.userId, action: "dashboard.preferences.reset", category: "CONFIG", entityType: "user", entityId: actor.userId });
}

// ── Developer & Design Studio (read-only stewardship views) ───────────────────────────────────────────────────────

function gitInfo(): { commit: string | null; branch: string | null; repository: string | null } {
  try {
    const head = fs.readFileSync(".git/HEAD", "utf8").trim();
    const ref = head.startsWith("ref: ") ? head.slice(5) : null;
    let commit: string | null = ref ? null : head;
    if (ref) {
      try { commit = fs.readFileSync(`.git/${ref}`, "utf8").trim(); }
      catch { commit = fs.readFileSync(".git/packed-refs", "utf8").split(/\r?\n/).find((l) => l.endsWith(` ${ref}`))?.split(" ")[0] ?? null; }
    }
    const url = fs.readFileSync(".git/config", "utf8").match(/\[remote "origin"\][^[]*?url = (\S+)/)?.[1] ?? null;
    // Only a public https GitHub address is shown; any credential embedded in a remote URL is never returned.
    const repository = url && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+?(\.git)?$/.test(url) ? url.replace(/\.git$/, "") : null;
    return { commit: commit && /^[0-9a-f]{40}$/.test(commit) ? commit : null, branch: ref?.replace(/^refs\/heads\//, "") ?? null, repository };
  } catch {
    return { commit: null, branch: null, repository: null };
  }
}

/** Design tokens as declared in the stylesheet's @theme block (read-only). Null when the source is not deployed. */
function designTokens(): Array<{ name: string; value: string }> | null {
  try {
    const css = fs.readFileSync("src/app/globals.css", "utf8");
    const theme = css.match(/@theme[^{]*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    return [...theme.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => ({ name: m[1], value: m[2].trim() }));
  } catch { return null; }
}

export async function developerStudio(db: DB, actor: Actor) {
  await requireView(db, actor);
  const { QUALITY_EVIDENCE } = await import("../lib/release");
  const git = gitInfo();
  return {
    version: VERSION, environment: environment(), node: process.version, ...git,
    githubIntegration: process.env.ZPS_GITHUB_TOKEN ? "CONFIGURED" as const : "NOT CONFIGURED" as const,
    release: { stage: STAGE_LABEL[RELEASE.stage], stageDate: RELEASE.stageDate, blockers: RELEASE.nextStageBlockers, evidence: RELEASE.stageEvidence, institutional: Object.entries(RELEASE.institutional).map(([k, d]) => ({ key: k, state: d.state, label: d.label })) },
    quality: QUALITY_EVIDENCE.map((q) => ({ ...q, current: q.version === VERSION })),
    tokens: designTokens(),
    migrations: n((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM schema_migrations"))?.c),
  };
}
