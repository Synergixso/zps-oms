/**
 * Superadmin Command Centre (owner directive of 1 Dec 2026, v0.25). Shown only to the Superadmin role.
 *
 * Every figure comes from `domain/command-centre.ts`, which checks platform.view on the server; this file only lays
 * the data out. Nothing here is a literal figure, and unavailable measurements read "Not available".
 * The panel order, visibility, quick actions and density follow the signed-in account's own saved preferences.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { getDb } from "@/server/db/connection";
import type { Actor } from "@/server/domain/policy";
import {
  activityTrends, alertAssignees, auditOverview, automationOverview, CUSTODIAN, infrastructure, integrations, listAlerts, moduleInventory, myDashboardPrefs,
  overviewKpis, provisioningOverview, QUICK_ACTIONS, securityOverview, systemHealth, TREND_RANGES, workspaceDetails,
  type ComponentStatus, type Severity, type TrendRange, type WidgetKey,
} from "@/server/domain/command-centre";
import { alertAction, refreshAlertsAction, verifyAuditChainAction } from "@/server/actions/command-centre";
import { ActionForm, Hidden, Submit } from "@/components/forms";
import { Icon } from "@/components/icons";
import { BarChart, DonutChart } from "@/components/charts";
import { fmtDateTime } from "@/components/ui";
import type { IconName } from "@/lib/nav";
import { KpiTile, Panel } from "./overview";

const NA = "Not available";
const when = (s: string | null | undefined) => (s ? fmtDateTime(s) : "—");

const STATUS_STYLE: Record<ComponentStatus, string> = {
  ONLINE: "bg-ok-bg text-ok", DEGRADED: "bg-warn-bg text-warn", OFFLINE: "bg-err-bg text-err", "NOT CONFIGURED": "bg-slate-100 text-slate-700", "NOT VERIFIED": "bg-info-bg text-info",
};
const STATUS_ICON: Record<ComponentStatus, IconName> = { ONLINE: "checkCircle", DEGRADED: "info", OFFLINE: "info", "NOT CONFIGURED": "gear", "NOT VERIFIED": "search" };
const SEV_STYLE: Record<Severity, string> = {
  CRITICAL: "bg-err text-white", HIGH: "bg-[#c2410c] text-white", MEDIUM: "bg-warn-bg text-warn", LOW: "bg-info-bg text-info", INFORMATIONAL: "bg-slate-100 text-slate-700",
};

function StatusPill({ s }: { s: ComponentStatus }) {
  return <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_STYLE[s]}`}><Icon name={STATUS_ICON[s]} className="h-3 w-3" />{s}</span>;
}
function Figure({ label, value, tone = "text-ink", href }: { label: string; value: ReactNode; tone?: string; href?: string }) {
  const body = (
    <div className="rounded-lg border border-line bg-white px-3 py-2">
      <p className={`text-[20px] font-extrabold leading-tight tabular-nums ${tone}`}>{value}</p>
      <p className="text-[11.5px] font-semibold leading-tight text-ink-2">{label}</p>
    </div>
  );
  return href ? <Link href={href} className="block rounded-lg hover:shadow-sm">{body}</Link> : body;
}
function Row({ label, value, href }: { label: string; value: ReactNode; href?: string }) {
  return (
    <li className="flex items-center justify-between gap-3 border-b border-line py-1.5 text-[13px] last:border-0">
      {href ? <Link href={href} className="min-w-0 font-semibold text-[#0d2149] hover:underline">{label}</Link> : <span className="min-w-0 font-semibold text-ink">{label}</span>}
      <span className="shrink-0 text-right font-bold tabular-nums text-ink">{value}</span>
    </li>
  );
}
const viewAll = (href: string, label = "View all") => <Link href={href} className="shrink-0 text-[12px] font-semibold text-white hover:underline">{label} →</Link>;

/** Successful and failed sign-ins per day: a simple accessible line chart with a data table for screen readers. */
function SignInChart({ series }: { series: Array<{ date: string; ok: number; failed: number }> }) {
  if (!series.length) return <p className="text-sm text-muted">No sign-in activity in this period.</p>;
  const W = 600, Hh = 150, max = Math.max(1, ...series.map((s) => Math.max(s.ok, s.failed)));
  const x = (i: number) => (series.length === 1 ? W / 2 : 10 + (i * (W - 20)) / (series.length - 1));
  const y = (v: number) => Hh - 10 - (v / max) * (Hh - 25);
  const line = (k: "ok" | "failed") => series.map((s, i) => `${x(i).toFixed(1)},${y(s[k]).toFixed(1)}`).join(" ");
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${Hh}`} className="h-[150px] w-full" role="img" aria-label={`Sign-in activity over ${series.length} days, highest ${max} in one day`}>
        {[0.25, 0.5, 0.75, 1].map((f) => <line key={f} x1="0" x2={W} y1={y(max * f)} y2={y(max * f)} stroke="currentColor" className="text-line" strokeWidth="1" />)}
        <polyline points={line("ok")} fill="none" stroke="#2a78d6" strokeWidth="2.5" strokeLinejoin="round" />
        <polyline points={line("failed")} fill="none" stroke="#b3261e" strokeWidth="2" strokeDasharray="5 4" strokeLinejoin="round" />
        {series.map((s, i) => <g key={s.date}><circle cx={x(i)} cy={y(s.ok)} r="3.5" fill="#2a78d6" /><circle cx={x(i)} cy={y(s.failed)} r="3" fill="#b3261e" /></g>)}
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-4 text-[12px] text-ink-2">
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-5 bg-[#2a78d6]" />Successful sign-ins</span>
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-5 border-t-2 border-dashed border-[#b3261e]" />Failed sign-ins</span>
        <span>Highest day: {max}</span>
      </figcaption>
      <table className="sr-only"><caption>Sign-ins per day</caption><thead><tr><th>Date</th><th>Successful</th><th>Failed</th></tr></thead>
        <tbody>{series.map((s) => <tr key={s.date}><td>{s.date}</td><td>{s.ok}</td><td>{s.failed}</td></tr>)}</tbody></table>
    </figure>
  );
}

export async function CommandCentre({ actor, range }: { actor: Actor; range: TrendRange }) {
  const db = getDb();
  const [prefs, kpi, health, alerts, assignees, security, prov, integ, auto, aud, infra, trends, modules, ws] = await Promise.all([
    myDashboardPrefs(db, actor), overviewKpis(db, actor), systemHealth(db, actor), listAlerts(db, actor, { open: true }), alertAssignees(db, actor),
    securityOverview(db, actor), provisioningOverview(db, actor), integrations(db, actor), automationOverview(db, actor), auditOverview(db, actor),
    infrastructure(db, actor), activityTrends(db, actor, range), moduleInventory(db, actor), workspaceDetails(db, actor),
  ]);
  const now = new Date();
  const compact = prefs.density === "compact";
  const healthIssues = health.filter((h) => h.status === "DEGRADED" || h.status === "OFFLINE").length;
  const quick = prefs.quick.map((k) => QUICK_ACTIONS.find((q) => q.key === k)!).filter(Boolean);
  const active = modules.filter((m) => m.status === "ACTIVE").length;

  const widgets: Record<WidgetKey, { node: ReactNode; wide?: boolean }> = {
    alerts: { node: (
      <Panel title="Alerts and incidents" icon="bell" action={<span className="flex items-center gap-2"><span className="rounded-full bg-white/20 px-2 text-[12px] font-bold">{alerts.length} open</span>{viewAll("/app/platform/alerts")}</span>}>
        {alerts.length ? (
          <ul className="space-y-2.5">
            {alerts.slice(0, 4).map((a) => (
              <li key={a.id} className="rounded-lg border border-line p-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <Link href={`/app/platform/alerts?id=${a.id}`} className="min-w-0 text-[13.5px] font-bold leading-tight text-[#0d2149] hover:underline">{a.title}</Link>
                  <span className={`rounded px-1.5 py-0.5 text-[10.5px] font-bold uppercase ${SEV_STYLE[a.severity]}`}>{a.severity}</span>
                </div>
                <p className="mt-1 text-[12px] text-ink-2">{a.description}</p>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 text-[11.5px] text-muted"><span>{a.reference}</span><span>{a.status.toLowerCase()}</span><span>Last seen {when(a.last_seen_at)}</span>{a.occurrences > 1 && <span>{a.occurrences} occurrences</span>}{!a.condition_active && <span className="font-semibold text-ok">condition cleared</span>}</p>
                {a.status === "NEW" && (
                  <ActionForm action={alertAction} className="mt-1.5"><Hidden name="id" value={a.id} /><Hidden name="op" value="acknowledge" /><Submit variant="secondary">Acknowledge</Submit></ActionForm>
                )}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">No open platform alerts.</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          <ActionForm action={refreshAlertsAction} className=""><Submit variant="secondary">Check conditions now</Submit></ActionForm>
          <Link href="/app/platform/alerts?view=all" className="rounded-md border border-line-2 px-3 py-2 text-[13px] font-semibold text-[#0d2149] hover:bg-slate-50">Incident log</Link>
        </div>
        <p className="mt-2 text-[11.5px] text-muted">{assignees.length} technical administrator(s) can be assigned incidents. Acknowledging never resolves the condition.</p>
      </Panel>) },
    health: { node: (
      <Panel title="System health" icon="chartMonitor" action={<span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${healthIssues ? "bg-[#a84a05]" : "bg-[#157a37]"} text-white`}>{healthIssues ? `${healthIssues} need attention` : "No component degraded"}</span>}>
        <ul>
          {health.map((h) => (
            <li key={h.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line py-1.5 last:border-0">
              <span className="min-w-0">
                {h.href ? <Link href={h.href} className="text-[13px] font-semibold text-ink hover:underline">{h.label}</Link> : <span className="text-[13px] font-semibold text-ink">{h.label}</span>}
                <span className="block text-[11.5px] text-ink-2">{h.detail}{h.lastSuccess ? ` · last success ${when(h.lastSuccess)}` : ""}{h.lastFailure ? ` · last failure ${when(h.lastFailure)}` : ""}</span>
              </span>
              <StatusPill s={h.status} />
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[11.5px] text-muted">Environment: <strong>{infra.environment}</strong>. A component is ONLINE only after a recorded successful check.</p>
      </Panel>) },
    security: { node: (
      <Panel title={`Security operations (last ${security.days} days)`} icon="shield" action={viewAll("/app/security", "Security events")}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Figure label="Failed sign-ins (24 h)" value={security.failedLogins24h} tone={security.failedLogins24h ? "text-err" : "text-ink"} href="/app/security" />
          <Figure label="Locked accounts" value={security.lockedAccounts} href="/app/admin/users" />
          <Figure label="Active sessions" value={security.activeSessions} />
          <Figure label="Denied security events" value={security.deniedSecurityEvents} href="/app/security" />
        </div>
        <div className="mt-3"><SignInChart series={security.series} /></div>
        <ul className="mt-2"><Row label="Role and access changes" value={security.roleChanges} href="/app/admin/users" /><Row label="Configuration changes" value={security.configChanges} /><Row label="Actions by technical administrators" value={security.privilegedActions} /><Row label="Suspended accounts" value={security.suspended} /></ul>
      </Panel>) },
    provisioning: { node: (
      <Panel title="Account provisioning and access" icon="userPlus" action={viewAll("/app/admin/registrations")}>
        <ul>
          <Row label="Pending verification" value={prov.pendingVerification} href="/app/admin/registrations?status=PENDING_VERIFICATION" />
          <Row label="Pending approval" value={prov.pendingApproval} href="/app/admin/registrations?status=PENDING_APPROVAL" />
          <Row label="Approved, awaiting activation" value={prov.approvedAwaitingActivation} href="/app/admin/registrations?status=APPROVED" />
          <Row label="Active accounts" value={prov.activeAccounts} href="/app/admin/users" />
          <Row label="Suspended accounts" value={prov.suspendedAccounts} href="/app/admin/users" />
          <Row label="Locked accounts" value={prov.lockedAccounts} />
          <Row label="Administrator-created accounts" value={prov.adminCreated} />
          <Row label="Temporary credentials to change" value={prov.temporaryCredentials} />
          <Row label="Access reviews open" value={prov.accessReviewsOpen} href="/app/admin/reviews" />
          <Row label="Acting appointments ending (30 days)" value={prov.expiringActing30d} />
        </ul>
        <div className="mt-3 flex flex-wrap gap-2 text-[13px]">
          <Link href="/app/admin/registrations/new" className="rounded-md bg-zp-green px-3 py-2 font-semibold text-white hover:bg-zp-green-dark">Create Officer Account</Link>
          <Link href="/app/admin/roles" className="rounded-md border border-line-2 px-3 py-2 font-semibold text-[#0d2149] hover:bg-slate-50">Roles and permissions</Link>
        </div>
      </Panel>) },
    integrations: { node: (
      <Panel title="Email, SMS and OTP" icon="mail" action={viewAll("/app/platform/notifications", "Configure")}>
        <div className="space-y-3 text-[13px]">
          <div className="rounded-lg border border-line p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-ink">Email (SMTP)</strong><StatusPill s={health.find((h) => h.key === "smtp")!.status} /></div>
            <p className="mt-1 text-[12px] text-ink-2">{integ.email.configured ? `Host configured · channel ${integ.email.enabled ? "enabled" : "disabled"}` : integ.email.problem} · last test {integ.email.lastTest ? `${when(integ.email.lastTest.occurred_at)} (${integ.email.lastTest.outcome.toLowerCase()})` : "never"}</p>
            <p className="text-[12px] text-ink-2">7 days: {integ.email.total} queued · {integ.email.accepted} accepted · {integ.email.failed} failed · {integ.email.pending} pending</p>
          </div>
          <div className="rounded-lg border border-line p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-ink">SMS {integ.sms.provider === "SMARTFORE" ? "(Smartfore)" : integ.sms.provider ? `(${integ.sms.provider})` : ""}</strong><StatusPill s={integ.sms.status} /></div>
            <p className="mt-1 text-[12px] text-ink-2">Sender ID {integ.sms.senderId ?? "not set"}{integ.sms.senderId ? (integ.sms.approvedSenderIds.includes(integ.sms.senderId) ? " (approved)" : " (not approved by provider)") : ""} · credits {integ.sms.balance === null ? NA : integ.sms.balance.toLocaleString()}{integ.sms.balanceAt ? ` at ${when(integ.sms.balanceAt)}` : ""}</p>
            <p className="text-[12px] text-ink-2">7 days: {integ.sms.total} queued · {integ.sms.accepted} accepted by the network (no handset receipt) · {integ.sms.failed} failed</p>
            {integ.sms.lastError && <p className="text-[12px] text-err">Last error: {integ.sms.lastError.slice(0, 140)}</p>}
          </div>
          <div className="rounded-lg border border-line p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-ink">OTP (30 days)</strong><StatusPill s={health.find((h) => h.key === "otp")!.status} /></div>
            <p className="mt-1 text-[12px] text-ink-2">{integ.otp.requested} requested · {integ.otp.verified} verified · {integ.otp.failed} failed · {integ.otp.expired} expired · {integ.otp.locked} locked · {integ.otp.throttled} throttled. Codes are never stored or shown.</p>
          </div>
          <p className="text-[12px] text-ink-2">In-application notices (7 days): {integ.inApp.total.toLocaleString()} recorded.</p>
        </div>
      </Panel>) },
    automation: { node: (
      <Panel title="Automation and background jobs" icon="flow" action={viewAll("/app/platform")}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Figure label="Registered jobs" value={auto.registered} />
          <Figure label="Runs (24 h)" value={auto.runs24h} />
          <Figure label="Succeeded (24 h)" value={auto.succeeded24h} tone="text-ok" />
          <Figure label="Failed (24 h)" value={auto.failed24h} tone={auto.failed24h ? "text-err" : "text-ink"} />
        </div>
        <ul className="mt-2">
          <Row label="Scheduler" value={auto.schedulerOn ? `On, every ${auto.intervalMinutes} min` : "Off in this process"} />
          <Row label="Average run duration" value={auto.averageMs === null ? NA : `${auto.averageMs.toLocaleString()} ms`} />
          <Row label="Retried runs (24 h)" value={auto.retried24h} />
          <Row label="Last successful run" value={when(auto.lastSuccessAt)} />
          <Row label="Next scheduled run" value={auto.nextRunAt ? when(auto.nextRunAt) : NA} />
        </ul>
        <p className="mt-2 text-[12px] font-bold text-ink">Recent runs</p>
        {!auto.recent.length && <p className="mt-1 text-[12px] text-muted">No job run recorded yet.</p>}
        <ul className="mt-1 space-y-1 text-[12px]">
          {auto.recent.slice(0, 6).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-all font-mono text-[11.5px] text-ink">{r.job}</span>
              <span className={`shrink-0 font-semibold ${r.status === "SUCCESS" ? "text-ok" : r.status === "FAILED" ? "text-err" : "text-warn"}`}>{r.status.toLowerCase()} · {when(r.started_at)}{r.durationMs !== null ? ` · ${r.durationMs} ms` : ""}</span>
            </li>
          ))}
        </ul>
      </Panel>) },
    audit: { node: (
      <Panel title="Audit and compliance" icon="shieldCheck">
        <ul>
          <Row label="Audit events (30 days)" value={aud.events30d.toLocaleString()} />
          <Row label="Last audit event" value={when(aud.lastEventAt)} />
          <Row label="Last chain verification" value={aud.lastVerification ? `${aud.lastVerification.ok ? "Verified" : "BROKEN"} · ${when(aud.lastVerification.started_at)}` : "Not verified here yet"} />
          <Row label="Role and permission changes (30 days)" value={aud.iamChanges} />
          <Row label="Configuration changes (30 days)" value={aud.configChanges} />
          <Row label="Data exports (30 days)" value={aud.exports} />
          <Row label="Denied actions (30 days)" value={aud.denied} />
          <Row label="Technical administrator actions (24 h)" value={aud.adminActions24h} />
        </ul>
        {aud.lastVerification && <p className="mt-2 text-[11.5px] text-muted">Last verification by {aud.lastVerification.name ?? "the system"}: {aud.lastVerification.events_checked.toLocaleString()} events in {aud.lastVerification.duration_ms} ms.</p>}
        <ActionForm action={verifyAuditChainAction} className="mt-2"><Submit variant="secondary">Verify audit chain</Submit></ActionForm>
        <p className="mt-2 text-[11.5px] text-muted">Counts only: the audit register stays append-only, and its contents are visible only to audit roles.</p>
      </Panel>) },
    infrastructure: { node: (
      <Panel title="Infrastructure and resources" icon="server">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Figure label="Host CPU (sampled)" value={infra.cpuPct === null ? NA : `${infra.cpuPct}%`} />
          <Figure label={`Host memory (${infra.memoryTotalGb} GB)`} value={`${infra.memoryPct}%`} />
          <Figure label="Application disk" value={infra.disk ? `${infra.disk.usedPct}%` : NA} />
          <Figure label="DB connections" value={infra.dbConnections ? `${infra.dbConnections.current} / ${infra.dbConnections.max}` : NA} />
        </div>
        <ul className="mt-2">
          <Row label="Database response" value={infra.dbResponseMs === null ? NA : `${infra.dbResponseMs} ms`} />
          <Row label="Database size" value={`${infra.dbSizeMb.toLocaleString()} MB`} />
          <Row label="Backup storage" value={`${infra.backupStorageMb.toLocaleString()} MB in ${infra.backupCount} backup(s)`} />
          <Row label="Application process uptime" value={`${Math.floor(infra.processUptimeSeconds / 3600)} h ${Math.floor((infra.processUptimeSeconds % 3600) / 60)} min`} />
          <Row label="Application memory (RSS)" value={`${infra.processRssMb} MB`} />
          <Row label="Errors logged (24 h)" value={infra.errors24h} />
          <Row label="Availability (%)" value={NA} />
        </ul>
        <p className="mt-2 text-[11.5px] text-muted">Measured now on this {infra.environment} host. Availability needs an external monitoring service and is not estimated.</p>
      </Panel>) },
    trends: { node: (
      <Panel title="Key activity trends" icon="chart" action={
        <nav aria-label="Trend period" className="flex flex-wrap gap-1">
          {(Object.keys(TREND_RANGES) as TrendRange[]).map((r) => <Link key={r} href={`/app?range=${r}`} aria-current={r === range ? "page" : undefined} className={`rounded px-1.5 py-0.5 text-[11.5px] font-bold ${r === range ? "bg-white text-[#0d2149]" : "text-white hover:bg-white/15"}`}>{r}</Link>)}
        </nav>}>
        <BarChart data={trends.map((t) => ({ label: t.label, value: t.value }))} caption={`Platform activity in the last ${range === "24h" ? "24 hours" : `${TREND_RANGES[range]} days`}`} />
      </Panel>) },
    usage: { node: (
      <Panel title="System usage" icon="gauge" action={viewAll("#modules", "Modules")}>
        <DonutChart data={[{ label: "Active", value: active }, { label: "Under maintenance", value: modules.filter((m) => m.status === "MAINTENANCE").length }, { label: "Unavailable", value: modules.filter((m) => m.status === "UNAVAILABLE").length }].filter((d) => d.value > 0)} centerLabel="Modules" />
        <p className="mt-2 text-[12px] text-ink-2">{modules.length} catalogued modules; {modules.filter((m) => m.accessible).length} open to your role. Availability is not the same as permission: every module checks role and scope on the server.</p>
      </Panel>) },
    modules: { wide: true, node: (
      <section id="modules"><Panel title="ZPS-OMS system modules" icon="sitemap" action={<span className="text-[12px] text-white/85">{active} of {modules.length} active</span>}>
        <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {modules.map((m) => {
            const body = (
              <div className="flex h-full items-start gap-2.5 rounded-lg border border-line bg-white p-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#173f8a] to-[#2a78d6] text-white"><Icon name={m.icon} className="h-5 w-5" /></span>
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-bold leading-tight text-[#0d2149]">{String(m.no).padStart(2, "0")}. {m.name}</span>
                  <span className="block text-[11.5px] leading-tight text-ink-2">{m.description}</span>
                  <span className={`mt-0.5 block text-[11px] font-semibold ${m.status === "ACTIVE" ? "text-ok" : "text-warn"}`}>{m.status === "ACTIVE" ? "Active" : m.status === "MAINTENANCE" ? "Under maintenance" : "Unavailable"}{m.accessible ? "" : " · not in your role"}</span>
                </span>
              </div>
            );
            return <li key={m.no}>{m.accessible ? <Link href={m.href} className="block h-full rounded-lg hover:shadow-sm">{body}</Link> : body}</li>;
          })}
        </ul>
      </Panel></section>) },
    workspace: { wide: true, node: (
      <Panel title="Workspace details and release status" icon="laptop">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          <Figure label="Application version" value={ws.version} />
          <Figure label={`Schema (${ws.lastMigration ? `applied ${when(ws.lastMigration.applied_at)}` : "—"})`} value={ws.schemaVersion ? `v${ws.schemaVersion}` : NA} />
          <Figure label="Active accounts" value={ws.activeAccounts} href="/app/admin/users" />
          <Figure label="Active sessions" value={ws.activeSessions} />
          <Figure label="Last verified backup" value={<span className="text-[14px]">{when(ws.lastVerifiedBackup)}</span>} href="/app/platform" />
          <Figure label="Last restore drill" value={<span className="text-[14px]">{ws.lastRestoreDrill ? `${ws.lastRestoreDrill.status.toLowerCase()} ${when(ws.lastRestoreDrill.finished_at)}` : "None"}</span>} />
        </div>
        <ul className="mt-3">
          <Row label="Environment" value={ws.environment} />
          <Row label="Release stage" value={ws.releaseStage} href="/app/platform/studio#release" />
          <Row label="Next-stage blockers" value={ws.blockers} href="/app/platform/studio#release" />
          <Row label="Production deployment" value={ws.deploymentAuthorisation} />
        </ul>
        <div className="mt-3 flex flex-wrap gap-2 text-[13px]">
          {[["System health", "/app/platform"], ["User provisioning", "/app/admin/users"], ["Integrations", "/app/platform/notifications"], ["Developer & Design Studio", "/app/platform/studio"], ["Backups and recovery", "/app/platform"], ["Release management", "/app/platform/studio#release"]].map(([l, h]) =>
            <Link key={l} href={h} className="rounded-md border border-line-2 px-3 py-2 font-semibold text-[#0d2149] hover:bg-slate-50">{l}</Link>)}
        </div>
        <p className="mt-3 text-[12px] text-ink-2">A successful build is not a production authorisation, and a successful backup is not a passed restore drill.</p>
      </Panel>) },
  };

  return (
    <div className={compact ? "space-y-3" : "space-y-5"}>
      <section className="relative -mx-4 -mt-6 overflow-hidden bg-gradient-to-r from-[#0a2557] via-[#123f8f] to-[#1d5fc4] text-white lg:-mx-8">
        <div className="absolute inset-y-0 right-0 hidden w-[46%] bg-[url('/hero/hero-02.webp')] bg-cover bg-[42%_22%] md:block" aria-hidden />
        <div className="absolute inset-y-0 right-0 hidden w-[46%] bg-gradient-to-r from-[#123f8f] via-[#123f8f]/40 to-transparent md:block" aria-hidden />
        <div className="relative px-5 py-6 lg:px-8">
          <h1 className="text-[22px] font-extrabold tracking-tight md:text-[28px]">Zambia Police Service – ZPS-OMS</h1>
          <p className="mt-1 max-w-[560px] text-[13.5px] text-white/90 md:text-[15px]">National Operations Administration, Manpower &amp; Personnel Management Platform</p>
          <p className="mt-3 flex flex-wrap gap-2 text-[12px] font-semibold">
            <span className="rounded-full bg-white/15 px-2.5 py-1">Service Headquarters</span>
            <span className="rounded-full bg-zp-green px-2.5 py-1">Role: Superadmin</span>
            {actor.isPlatformOwner && <span className="rounded-full bg-white/15 px-2.5 py-1">Chief Platform Custodian</span>}
          </p>
        </div>
        <svg viewBox="0 0 1440 40" preserveAspectRatio="none" className="relative block h-[14px] w-full" aria-hidden>
          <path d="M0 18 C 480 40, 960 0, 1440 22 L1440 40 L0 40 Z" fill="var(--color-zp-green)" />
          <path d="M0 26 C 480 44, 960 8, 1440 30 L1440 40 L0 40 Z" fill="var(--color-canvas)" />
        </svg>
      </section>

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#e8eef9] text-[#173f8a]"><Icon name="starShield" className="h-6 w-6" /></span>
          <div className="min-w-0">
            <h2 className="text-[22px] font-extrabold leading-tight text-[#0d2149] md:text-[26px]">Superadmin <span className="text-[#1f5fb0]">Command Centre</span></h2>
            <p className="text-[13.5px] text-ink-2">Platform administration, security, integrations, automation and operational assurance.</p>
            {actor.isPlatformOwner && <p className="mt-0.5 text-[12.5px] font-semibold text-[#173f8a]">{CUSTODIAN.designation} · {CUSTODIAN.responsibilities.slice(0, 3).join(" · ")}</p>}
            <p className="mt-0.5 text-[12px] font-semibold text-muted">Scope: Service Headquarters (platform-wide technical administration)</p>
          </div>
        </div>
        <div className="flex items-center gap-2.5 self-start rounded-xl border border-line bg-white px-3.5 py-2 shadow-sm md:self-auto">
          <Icon name="calendar" className="h-5 w-5 text-[#173f8a]" />
          <div className="text-right leading-tight">
            <p className="text-[13px] font-bold text-ink">{now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lusaka" })}</p>
            <p className="text-[12px] text-ink-2">{now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lusaka" })} (Lusaka) · figures as of this load</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4 2xl:grid-cols-8">
        <KpiTile k={{ key: "t", label: "Tenants", value: kpi.tenants, hint: "Active", href: "/app/org/tenants", icon: "bank", tone: "blue" }} />
        <KpiTile k={{ key: "d", label: "Divisions", value: kpi.divisions, hint: "Provincial", href: "/app/org", icon: "sitemap", tone: "green" }} />
        <KpiTile k={{ key: "o", label: "Org. units", value: kpi.orgUnits, hint: "Active", href: "/app/org", icon: "building", tone: "violet" }} />
        <KpiTile k={{ key: "a", label: "Active accounts", value: kpi.activeAccounts, hint: "Users", href: "/app/admin/users", icon: "users", tone: "indigo" }} />
        <KpiTile k={{ key: "r", label: "Pending registrations", value: kpi.pendingRegistrations, hint: "Verification or approval", href: "/app/admin/registrations", icon: "userPlus", tone: "orange" }} />
        <KpiTile k={{ key: "s", label: "Active sessions", value: kpi.activeSessions, hint: "Not expired", icon: "laptop", tone: "teal" }} />
        <KpiTile k={{ key: "f", label: "Failed sign-ins", value: kpi.failedLogins24h, hint: "Last 24 hours", href: "/app/security", icon: "shield", tone: "red" }} />
        <KpiTile k={{ key: "u", label: "Availability", value: kpi.availabilityPct === null ? "N/A" : `${kpi.availabilityPct}%`, hint: "No monitoring source", icon: "gauge", tone: "slate" }} />
      </div>

      <Panel title="Quick actions" icon="send" action={<Link href="/app/platform/studio#layout" className="text-[12px] font-semibold text-white hover:underline">Customise dashboard</Link>}>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {quick.map((q) => (
            <li key={q.key}>
              <Link href={q.href} className="flex h-full flex-col items-center justify-center gap-1.5 rounded-lg border border-line px-2 py-3 text-center text-[12.5px] font-semibold text-[#0d2149] transition hover:border-[#173f8a] hover:bg-[#f2f6fd]">
                <Icon name={q.icon as IconName} className="h-6 w-6 text-[#173f8a]" />{q.label}
              </Link>
            </li>
          ))}
        </ul>
      </Panel>

      <div className={`grid lg:grid-cols-2 ${compact ? "gap-3" : "gap-4"}`}>
        {prefs.order.filter((k) => !prefs.hidden.includes(k)).map((k) => <div key={k} className={widgets[k].wide ? "min-w-0 lg:col-span-2" : "min-w-0"}>{widgets[k].node}</div>)}
      </div>

      <section aria-label="Separation of duties" className="rounded-xl border border-line bg-white p-4 text-[12.5px] text-ink-2">
        <p className="font-bold text-ink">Separation of duties</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">{CUSTODIAN.boundaries.map((b) => <li key={b}>{b}</li>)}</ul>
      </section>
    </div>
  );
}
