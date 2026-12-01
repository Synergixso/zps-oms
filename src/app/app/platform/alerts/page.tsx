import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { pageAllowed } from "@/server/auth/guard";
import { getDb } from "@/server/db/connection";
import { hasPermission } from "@/server/domain/policy";
import { alertAssignees, alertDetail, listAlerts, type AlertRow, type Severity } from "@/server/domain/command-centre";
import { alertAction, refreshAlertsAction } from "@/server/actions/command-centre";
import { ActionForm, Hidden, Select, Submit, TextArea } from "@/components/forms";
import { AccessDenied, Card, DL, PageHeader, Table, Timeline, fmtDateTime, td } from "@/components/ui";

export const metadata = { title: "Alerts and incidents" };

const SEV: Record<Severity, string> = { CRITICAL: "bg-err text-white", HIGH: "bg-[#c2410c] text-white", MEDIUM: "bg-warn-bg text-warn", LOW: "bg-info-bg text-info", INFORMATIONAL: "bg-slate-100 text-slate-700" };
const sev = (s: Severity) => <span className={`rounded px-1.5 py-0.5 text-[10.5px] font-bold uppercase ${SEV[s]}`}>{s}</span>;

export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireActor();
  if (!await pageAllowed(actor, "platform.view")) return <AccessDenied what="platform alerts" />;
  const sp = await searchParams;
  const db = getDb();
  const all = sp.view === "all";
  const rows = await listAlerts(db, actor, { open: !all });
  const operate = hasPermission(actor, "platform.operate");
  const detail = sp.id ? await alertDetail(db, actor, sp.id).catch(() => null) : null;
  const assignees = operate ? await alertAssignees(db, actor) : [];
  return (
    <>
      <p className="mb-2 text-sm"><Link href="/app" className="text-zp-blue hover:underline">← Command Centre</Link></p>
      <PageHeader eyebrow="Platform administration" title="Alerts and incidents"
        description="Technical platform alerts derived from real conditions: backups, automation, application errors, providers and audit-chain checks. Acknowledging an alert never resolves the condition behind it; a condition that returns reopens its alert." />
      <div className="mb-4 flex flex-wrap items-center gap-2 text-[13px]">
        <Link href="/app/platform/alerts" aria-current={!all ? "page" : undefined} className={`rounded-md px-3 py-1.5 font-semibold ${!all ? "bg-zp-green text-white" : "border border-line-2 bg-white text-ink"}`}>Open</Link>
        <Link href="/app/platform/alerts?view=all" aria-current={all ? "page" : undefined} className={`rounded-md px-3 py-1.5 font-semibold ${all ? "bg-zp-green text-white" : "border border-line-2 bg-white text-ink"}`}>Incident log (all)</Link>
        {operate && <ActionForm action={refreshAlertsAction} className=""><Submit variant="secondary">Check conditions now</Submit></ActionForm>}
      </div>

      {detail && <AlertDetail a={detail.alert} events={detail.events} operate={operate} assignees={assignees} />}

      <Card title={all ? "Incident log" : "Open alerts"} subtitle={`${rows.length} alert(s), most severe first`} bodyClass="p-0">
        <Table head={["Reference", "Severity", "Alert", "Component", "Status", "Occurrences", "Last seen"]} empty="No alerts." caption="Platform alerts">
          {rows.map((a) => (
            <tr key={a.id}>
              <td className={`${td} font-semibold`}><Link href={`/app/platform/alerts?id=${a.id}${all ? "&view=all" : ""}`} className="text-zp-blue hover:underline">{a.reference}</Link></td>
              <td className={td}>{sev(a.severity)}</td>
              <td className={td}><span className="font-semibold">{a.title}</span><span className="block text-xs text-muted">{a.description}</span></td>
              <td className={`${td} text-xs`}>{a.component}<span className="block text-muted">{a.source}</span></td>
              <td className={`${td} text-xs`}>{a.status.toLowerCase()}{a.condition_active ? "" : <span className="block font-semibold text-ok">condition cleared</span>}</td>
              <td className={`${td} text-xs`}>{a.occurrences}</td>
              <td className={`${td} text-xs`}>{fmtDateTime(a.last_seen_at)}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}

function AlertDetail({ a, events, operate, assignees }: { a: AlertRow; events: Array<{ from_status: string | null; to_status: string; note: string | null; created_at: string; actor: string | null }>; operate: boolean; assignees: Array<{ id: string; name: string }> }) {
  const can = (ss: string[]) => operate && ss.includes(a.status);
  return (
    <div className="mb-4 grid gap-4 lg:grid-cols-2">
      <Card title={<span className="flex flex-wrap items-center gap-2">{a.reference} {sev(a.severity)}</span>} subtitle={a.title}>
        <DL items={[
          ["Description", a.description], ["Source / component", `${a.source} · ${a.component}`], ["Recommended action", a.recommended_action],
          ["Status", a.status.toLowerCase()], ["Condition", a.condition_active ? "Still holds" : `Cleared ${fmtDateTime(a.cleared_at)}`],
          ["First / last seen", `${fmtDateTime(a.first_seen_at)} · ${fmtDateTime(a.last_seen_at)}`], ["Occurrences", String(a.occurrences)],
          ["Assigned to", a.assignee ?? "—"], ["Resolution", a.resolved_at ? `${fmtDateTime(a.resolved_at)} by ${a.resolver ?? "—"}: ${a.resolution_note ?? ""}` : "—"],
        ]} />
      </Card>
      <Card title="Lifecycle">
        {operate ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {can(["NEW"]) && <ActionForm action={alertAction} className=""><Hidden name="id" value={a.id} /><Hidden name="op" value="acknowledge" /><Submit variant="secondary">Acknowledge</Submit></ActionForm>}
              {can(["ACKNOWLEDGED", "ASSIGNED"]) && <ActionForm action={alertAction} className=""><Hidden name="id" value={a.id} /><Hidden name="op" value="investigate" /><Submit variant="secondary">Start investigating</Submit></ActionForm>}
              {can(["RESOLVED"]) && <ActionForm action={alertAction} className=""><Hidden name="id" value={a.id} /><Hidden name="op" value="close" /><Submit variant="secondary">Close</Submit></ActionForm>}
            </div>
            {can(["NEW", "ACKNOWLEDGED", "ASSIGNED", "INVESTIGATING"]) && (
              <ActionForm action={alertAction} className="flex flex-wrap items-end gap-2"><Hidden name="id" value={a.id} /><Hidden name="op" value="assign" />
                <Select label="Assign to" name="assignee" required options={assignees.map((u) => ({ value: u.id, label: u.name }))} defaultValue={a.assigned_to ?? undefined} />
                <Submit variant="secondary">Assign</Submit>
              </ActionForm>
            )}
            {can(["ACKNOWLEDGED", "ASSIGNED", "INVESTIGATING"]) && (
              <ActionForm action={alertAction}><Hidden name="id" value={a.id} /><Hidden name="op" value="resolve" />
                <TextArea label="Resolution" name="note" required rows={2} maxLength={300} hint="What was done. Resolving does not clear the condition; closing needs the condition to have cleared." />
                <Submit>Mark resolved</Submit>
              </ActionForm>
            )}
            {can(["RESOLVED"]) && (
              <ActionForm action={alertAction}><Hidden name="id" value={a.id} /><Hidden name="op" value="reopen" />
                <TextArea label="Reason to reopen" name="note" required rows={2} maxLength={300} /><Submit variant="secondary">Reopen</Submit>
              </ActionForm>
            )}
          </div>
        ) : <p className="text-sm text-muted">You can view alerts; acting on them needs platform operation rights.</p>}
        <div className="mt-4">
          <Timeline items={events.map((e, i) => ({ key: String(i), title: `${e.from_status ? `${e.from_status.toLowerCase()} → ` : ""}${e.to_status.toLowerCase()}`, meta: `${fmtDateTime(e.created_at)} · ${e.actor ?? "System"}`, body: e.note ?? undefined }))} />
        </div>
      </Card>
    </div>
  );
}
