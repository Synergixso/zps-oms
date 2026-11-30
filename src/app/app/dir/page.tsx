/** Daily Incident Report — the officer's own reports and today's submission (DEC-108). */
import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { getDb } from "@/server/db/connection";
import { DIR_STATUS, OUTCOME, lusakaNow, myReports, reporterOf, routingFor } from "@/server/domain/daily-reports";
import { CLASSIFICATION, CLASSIFICATIONS, channelPolicy } from "@/server/domain/dir-delivery";
import { saveDailyReportAction } from "@/server/actions/daily-reports";
import { Badge, Card, Notice, PageHeader, Table, td, fmtDate, fmtDateTime } from "@/components/ui";
import { ActionForm, Hidden, Select, Submit, TextArea, TextField } from "@/components/forms";

export const metadata = { title: "Daily Incident Reports" };
export const dynamic = "force-dynamic";

export default async function DailyReportsPage() {
  const actor = await requireActor();
  const db = getDb();
  const elig = await reporterOf(db, actor);
  const today = lusakaNow().date;
  const mine = elig.ok ? await myReports(db, actor) : [];
  const todays = mine.find((r) => r.reporting_date === today);
  const routing = elig.ok ? await routingFor(db, actor, elig.reporter) : null;
  const policy = await channelPolicy(db);
  return (
    <>
      <PageHeader eyebrow="Daily reporting" title="Daily Incident Reports"
        description="Your daily report to your immediate supervisory office. It is forwarded upward through the authorised command hierarchy; the Inspector General of Police is the final destination." />
      {!elig.ok ? <Notice tone="info">{elig.reason}</Notice> : (
        <>
          <div className="grid gap-4 xl:grid-cols-3">
            <Card title={`Report for ${fmtDate(today)}`} subtitle="Administrative summary only: no investigation details, intelligence, informants, tactical, location or equipment information." className="xl:col-span-2">
              {todays && todays.status !== "DRAFT" && todays.status !== "RETURNED" ? (
                <Notice tone="ok" title="Submitted">Your report for today is <Link className="underline" href={`/app/dir/${todays.id}`}>{todays.reference}</Link> ({DIR_STATUS[todays.status]}).</Notice>
              ) : !routing ? (
                <Notice tone="warn" title="No receiving office">No receiving office can be determined for your report. Ask for the Daily Incident Report receiving office of your unit to be configured.</Notice>
              ) : (
                <ActionForm action={saveDailyReportAction} className="space-y-4">
                  <Hidden name="reportingDate" value={today} />
                  <Select label="Outcome" name="outcome" required defaultValue={todays?.outcome ?? "NO_REPORTABLE_INCIDENT"} options={Object.entries(OUTCOME).map(([value, label]) => ({ value, label }))} />
                  <Select label="Classification" name="classification" required placeholder="Select the classification" defaultValue={todays?.classification ?? ""}
                    options={Object.entries(CLASSIFICATION).map(([value, label]) => ({ value, label }))}
                    hint={`The complete report always reaches your receiving office in ZPS-OMS. ${CLASSIFICATIONS.map((c) => `${CLASSIFICATION[c]}: ${policy[c].length ? `also by ${policy[c].map((x) => (x === "SMS" ? "SMS" : "email")).join(" and ")}` : "ZPS-OMS only"}`).join("; ")}.`} />
                  <TextArea label="Daily incident summary" name="incidentSummary" rows={5} maxLength={3000} defaultValue={todays?.incident_summary ?? ""} hint="Required when incidents are reported; leave empty for a no-reportable-incident report." />
                  <TextArea label="Administrative or operational matters requiring attention" name="mattersAttention" rows={3} maxLength={1500} defaultValue={todays?.matters_attention ?? ""} />
                  <TextArea label="Matters requiring supervisory action" name="supervisoryAction" rows={3} maxLength={1500} defaultValue={todays?.supervisory_action ?? ""} />
                  <TextField label="Supporting references (reference numbers only)" name="supportingRefs" maxLength={200} defaultValue={todays?.supporting_refs ?? ""} />
                  <div className="flex flex-wrap gap-2"><Submit name="submit" value="1">Submit report</Submit><Submit variant="secondary" name="submit" value="0">Save draft</Submit></div>
                </ActionForm>
              )}
            </Card>
            <Card title="Where your report goes">
              {routing ? (
                <ul className="space-y-1 text-[13px]">
                  {routing.primary.map((p) => <li key={p.positionId}><span className="font-semibold">{p.title}</span> <span className="text-muted">(immediate supervisory office)</span></li>)}
                  {routing.parallel.map((p) => <li key={p.positionId}>{p.title} <span className="text-muted">(parallel recipient)</span></li>)}
                  <li className="pt-2 text-[12px] text-ink-2">{routing.via === "OFFICE" ? `As ${routing.appointment}, through your designated reporting relationship.` : routing.via === "CONFIGURED" ? "The receiving office configured for your unit." : "The head office of your unit."}</li>
                </ul>
              ) : <p className="text-sm text-ink-2">Not determined.</p>}
            </Card>
          </div>
          <Card title="My reports" className="mt-4">
            <Table caption="My Daily Incident Reports" head={["Date", "Reference", "Outcome", "Status", "Submitted"]} empty="No reports yet.">
              {mine.map((r) => (
                <tr key={r.id}>
                  <td className={td}>{fmtDate(r.reporting_date)}</td>
                  <td className={td}><Link className="font-mono text-zp-blue hover:underline" href={`/app/dir/${r.id}`}>{r.reference}</Link></td>
                  <td className={td}>{OUTCOME[r.outcome]}{r.priority === "URGENT" ? <span className="ml-2 text-[11px] font-bold text-red-700">URGENT</span> : null}</td>
                  <td className={td}><Badge status={r.status === "CLOSED" ? "COMPLETED" : r.status} label={DIR_STATUS[r.status]} /></td>
                  <td className={td}>{r.submitted_at ? fmtDateTime(r.submitted_at) : "—"}</td>
                </tr>
              ))}
            </Table>
          </Card>
        </>
      )}
    </>
  );
}
