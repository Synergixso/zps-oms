/**
 * Daily reporting accountability (DEC-108): who is expected to report, who has, and what is outstanding or explained,
 * for the scope of each office the user holds. Names appear only for officers who report directly to the office;
 * the Service-level view is for the Operations line at Headquarters, up to the Inspector General.
 */
import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { getDb } from "@/server/db/connection";
import { EXEMPTION_CATEGORY, coverage, coverageOffices, escalatedReports, exemptionsRecordedBy } from "@/server/domain/daily-reports";
import { recordExemptionAction, revokeExemptionAction } from "@/server/actions/daily-reports";
import { Badge, Card, Notice, PageHeader, Stat, Table, td, fmtDate } from "@/components/ui";
import { ActionForm, Hidden, Select, Submit, TextField } from "@/components/forms";

export const metadata = { title: "Daily reporting coverage" };
export const dynamic = "force-dynamic";

const STATE: Record<string, string> = { SUBMITTED: "Reported", RETURNED: "Returned for correction", DRAFT: "Draft (not submitted)", EXEMPT: "Explained (exempt)", OUTSTANDING: "Outstanding" };

export default async function DirCoverage({ searchParams }: { searchParams: Promise<{ office?: string; date?: string }> }) {
  const actor = await requireActor();
  const db = getDb();
  const sp = await searchParams;
  const offices = await coverageOffices(db, actor);
  if (!offices.length) return (<><PageHeader eyebrow="Daily reporting" title="Daily reporting coverage" /><Notice>You hold no office with a reporting coverage view.</Notice></>);
  const office = offices.find((o) => o.positionId === sp.office) ?? offices[0];
  const c = await coverage(db, actor, office.positionId, sp.date);
  const escalated = await escalatedReports(db, actor, office.positionId, c.date);
  const exemptions = await exemptionsRecordedBy(db, actor, office.positionId).catch(() => []);
  return (
    <>
      <PageHeader eyebrow="Daily reporting" title="Daily reporting coverage" description={`${office.title}${office.national ? " · Service-wide view" : ""} · ${fmtDate(c.date)}`} />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-2 text-sm">
        <label className="flex min-w-0 max-w-full flex-col"><span className="text-[12px] font-semibold">Office</span>
          <select name="office" defaultValue={office.positionId} className="w-full max-w-full truncate rounded border border-line-2 px-2 py-1">{offices.map((o) => <option key={o.positionId} value={o.positionId}>{o.title}</option>)}</select></label>
        <label className="flex flex-col"><span className="text-[12px] font-semibold">Date</span><input type="date" name="date" defaultValue={c.date} className="rounded border border-line-2 px-2 py-1" /></label>
        <button className="rounded border border-line-2 px-3 py-1 font-semibold">Show</button>
      </form>
      {c.deadline === null
        ? <div className="mb-4"><Notice tone="info" title="Deadline not configured">The official daily submission time has not been confirmed, so no deadline reminders are sent. Reports are counted as received or outstanding for the day.</Notice></div>
        : <div className="mb-4"><Notice tone={c.afterDeadline ? "warn" : "info"}>Deadline {c.deadline} (Africa/Lusaka){c.afterDeadline ? " has passed." : "."} An outstanding report is not treated as misconduct: record an explanation where one applies.</Notice></div>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Stat label="Expected" value={c.totals.expected} /><Stat label="Reported" value={c.totals.submitted} tone="ok" />
        <Stat label="Outstanding" value={c.totals.outstanding} tone={c.totals.outstanding ? (c.afterDeadline ? "err" : "warn") : "default"} hint={c.afterDeadline ? "Overdue" : undefined} />
        <Stat label="Returned" value={c.totals.returned} /><Stat label="Explained" value={c.totals.exempt} />
        <Stat label="Awaiting my acknowledgement" value={c.totals.awaitingAck} href="/app/dir/inbox" /><Stat label="Escalated / urgent" value={c.totals.escalated} tone={c.totals.escalated ? "warn" : "default"} />
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card title="Officers reporting directly to this office">
          <Table caption="Direct reporters" head={["Officer", "Unit", "State", "Report"]} empty="No officer reports directly to this office.">
            {c.direct.map((d) => (
              <tr key={d.user_id}>
                <td className={td}>{d.name}</td><td className={td}>{d.unit}</td>
                <td className={td}><Badge status={d.state === "SUBMITTED" ? "COMPLETED" : d.state === "OUTSTANDING" ? (c.afterDeadline ? "OVERDUE" : "PENDING") : d.state === "RETURNED" ? "RETURNED" : "NEUTRAL"} label={STATE[d.state]} />{d.exemption && <span className="block text-[11px] text-muted">{d.exemption}</span>}</td>
                <td className={td}>{d.report_id ? <Link className="font-mono text-zp-blue hover:underline" href={`/app/dir/${d.report_id}`}>{d.reference}</Link> : "—"}</td>
              </tr>
            ))}
          </Table>
          {c.direct.some((d) => d.state === "OUTSTANDING" || d.state === "DRAFT") && (
            <ActionForm action={recordExemptionAction} className="mt-4 grid gap-3 md:grid-cols-2">
              <Hidden name="positionId" value={office.positionId} />
              <Select label="Officer" name="personnelId" required options={c.direct.filter((d) => d.state === "OUTSTANDING" || d.state === "DRAFT").map((d) => ({ value: d.personnel_id, label: `${d.name} — ${d.unit}` }))} />
              <Select label="Reason" name="category" required options={Object.entries(EXEMPTION_CATEGORY).map(([value, label]) => ({ value, label }))} />
              <TextField label="From" name="dateFrom" type="date" required defaultValue={c.date} />
              <TextField label="To" name="dateTo" type="date" required defaultValue={c.date} />
              <div className="md:col-span-2"><TextField label="Explanation (administrative)" name="explanation" required maxLength={300} /></div>
              <div className="md:col-span-2"><Submit variant="secondary">Record explanation</Submit></div>
            </ActionForm>
          )}
        </Card>
        <Card title="Coverage by unit" subtitle="Counts only">
          <Table caption="Coverage by unit" head={["Unit", "Expected", "Reported", "Outstanding", "Returned", "Explained"]} empty="No officers expected to report in this scope.">
            {c.units.map((u) => (
              <tr key={u.unit_id}><td className={td}>{u.unit}</td><td className={td}>{u.expected}</td><td className={td}>{u.submitted}</td><td className={td}>{u.outstanding}</td><td className={td}>{u.returned}</td><td className={td}>{u.exempt}</td></tr>
            ))}
          </Table>
        </Card>
      </div>
      {exemptions.length > 0 && (
        <Card title="Explanations recorded by this office" subtitle="Current and future exemptions. Revoke one recorded in error; the officer is then counted as expected to report again." className="mt-4">
          <Table caption="Exemptions recorded by this office" head={["Officer", "From", "To", "Reason", "Explanation", ""]} empty="None.">
            {exemptions.map((e) => (
              <tr key={e.id}>
                <td className={td}>{e.officer}</td><td className={td}>{fmtDate(e.date_from)}</td><td className={td}>{fmtDate(e.date_to)}</td>
                <td className={td}>{EXEMPTION_CATEGORY[e.category as keyof typeof EXEMPTION_CATEGORY] ?? e.category}</td><td className={`${td} max-w-[280px]`}>{e.explanation}</td>
                <td className={td}><ActionForm action={revokeExemptionAction}><Hidden name="id" value={e.id} /><Submit variant="secondary" confirm="Revoke this explanation?">Revoke</Submit></ActionForm></td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      <Card title="Escalated and urgent reports" subtitle="References only; a report opens for offices it has reached" className="mt-4">
        <Table caption="Escalated reports" head={["Reference", "Unit", "Priority", "Status"]} empty="None for this date.">
          {escalated.map((e) => <tr key={e.id}><td className={td}><Link className="font-mono text-zp-blue hover:underline" href={`/app/dir/${e.id}`}>{e.reference}</Link></td><td className={td}>{e.origin_name}</td><td className={td}>{e.priority === "URGENT" ? "Urgent" : "Escalated"}</td><td className={td}>{e.status.toLowerCase()}</td></tr>)}
        </Table>
      </Card>
    </>
  );
}
