/** Daily Incident Report detail: content, receiving offices, history, and the actions this user's offices may take. */
import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { loadOr404 } from "@/server/auth/guard";
import { getDb } from "@/server/db/connection";
import { DIR_RECIPIENT_STATUS, DIR_STATUS, OUTCOME, reportDetail } from "@/server/domain/daily-reports";
import { dailyReportStepAction, saveDailyReportAction, submitDailyReportAction } from "@/server/actions/daily-reports";
import { Badge, Card, DL, Notice, PageHeader, Table, Timeline, td, fmtDate, fmtDateTime } from "@/components/ui";
import { ActionForm, Hidden, Select, Submit, TextArea, TextField } from "@/components/forms";

export const metadata = { title: "Daily Incident Report" };
export const dynamic = "force-dynamic";

export default async function DailyReportDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireActor();
  const { report: r, recipients, events, mine } = await loadOr404(() => reportDetail(getDb(), actor, id));
  const isReporter = r.reporter_user_id === actor.userId;
  const editable = isReporter && (r.status === "DRAFT" || r.status === "RETURNED");
  const lastReturn = [...events].reverse().find((e) => e.action === "RETURN");
  return (
    <>
      <PageHeader eyebrow="Daily Incident Report" title={`${r.reference} · ${fmtDate(r.reporting_date)}`} description={`${r.reporter_name}${r.appointment ? `, ${r.appointment}` : ""} · ${r.origin_name}`}
        actions={<Link href={isReporter ? "/app/dir" : "/app/dir/inbox"} className="text-sm text-zp-blue hover:underline">← Back</Link>} />
      {r.priority === "URGENT" && <div className="mb-4"><Notice tone="err" title="Urgent attention">This report has been escalated for urgent attention.</Notice></div>}
      {isReporter && r.status === "RETURNED" && lastReturn && <div className="mb-4"><Notice tone="warn" title="Returned for correction">{lastReturn.note}</Notice></div>}
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Report" className="xl:col-span-2">
          <DL items={[
            ["Status", <Badge key="s" status={r.status === "CLOSED" ? "COMPLETED" : r.status} label={DIR_STATUS[r.status]} />],
            ["Outcome", OUTCOME[r.outcome]], ["Service number", r.service_number ?? "—"], ["Substantive rank", r.rank_name ?? "—"], ["Appointment", r.appointment ?? "—"],
            ["Organisational unit", r.origin_name], ["Immediate supervisory office", r.supervisor_title ?? "—"], ["Submitted", r.submitted_at ? fmtDateTime(r.submitted_at) : "Not yet submitted"],
          ]} />
          <div className="mt-4 space-y-3 text-[13.5px]">
            {r.incident_summary && <section><h3 className="font-bold">Daily incident summary</h3><p className="whitespace-pre-wrap">{r.incident_summary}</p></section>}
            {r.matters_attention && <section><h3 className="font-bold">Matters requiring attention</h3><p className="whitespace-pre-wrap">{r.matters_attention}</p></section>}
            {r.supervisory_action && <section><h3 className="font-bold">Matters requiring supervisory action</h3><p className="whitespace-pre-wrap">{r.supervisory_action}</p></section>}
            {r.supporting_refs && <p><span className="font-bold">Supporting references:</span> {r.supporting_refs}</p>}
          </div>
        </Card>
        <div className="space-y-4">
          {mine.filter((m) => r.status === "SUBMITTED" && (m.status === "PENDING" || m.status === "ACKNOWLEDGED")).map((m) => (
            <Card key={m.id} title={`Action as ${m.title}`} subtitle={`${m.recipient_kind.toLowerCase()} recipient · ${DIR_RECIPIENT_STATUS[m.status]}`}>
              {m.status === "PENDING" ? (
                <ActionForm action={dailyReportStepAction}><Hidden name="recipientId" value={m.id} /><Hidden name="reportId" value={r.id} /><Hidden name="step" value="ACKNOWLEDGE" /><Submit>Acknowledge receipt</Submit></ActionForm>
              ) : (
                <ActionForm action={dailyReportStepAction} className="space-y-3">
                  <Hidden name="recipientId" value={m.id} /><Hidden name="reportId" value={r.id} />
                  <TextArea label="Note, correction requested, reason or decision" name="note" rows={3} maxLength={1000} />
                  {m.recipient_kind !== "PARALLEL" && <Select label="Escalation priority (only when escalating)" name="urgent" defaultValue="0" options={[{ value: "0", label: "Normal escalation" }, { value: "1", label: "Urgent attention" }]} />}
                  <div className="flex flex-wrap gap-2">
                    <Submit variant="secondary" name="step" value="COMMENT">Add comment</Submit>
                    {m.recipient_kind !== "PARALLEL" && <>
                      <Submit variant="secondary" name="step" value="RETURN">Return for correction</Submit>
                      <Submit variant="secondary" name="step" value="FORWARD">Forward upward</Submit>
                      <Submit variant="secondary" name="step" value="ESCALATE">Escalate</Submit>
                      <Submit name="step" value="CLOSE">Record decision and close</Submit>
                    </>}
                  </div>
                </ActionForm>
              )}
            </Card>
          ))}
          {isReporter && r.status === "DRAFT" && (
            <Card title="Draft"><ActionForm action={submitDailyReportAction}><Hidden name="id" value={r.id} /><Submit>Submit report</Submit></ActionForm></Card>
          )}
        </div>
      </div>
      {editable && (
        <Card title={r.status === "RETURNED" ? "Correct and resubmit" : "Edit draft"} className="mt-4">
          <ActionForm action={saveDailyReportAction} className="space-y-4">
            <Hidden name="reportingDate" value={r.reporting_date} />
            <Select label="Outcome" name="outcome" required defaultValue={r.outcome} options={Object.entries(OUTCOME).map(([value, label]) => ({ value, label }))} />
            <TextArea label="Daily incident summary" name="incidentSummary" rows={5} maxLength={3000} defaultValue={r.incident_summary ?? ""} />
            <TextArea label="Matters requiring attention" name="mattersAttention" rows={3} maxLength={1500} defaultValue={r.matters_attention ?? ""} />
            <TextArea label="Matters requiring supervisory action" name="supervisoryAction" rows={3} maxLength={1500} defaultValue={r.supervisory_action ?? ""} />
            <TextField label="Supporting references (reference numbers only)" name="supportingRefs" maxLength={200} defaultValue={r.supporting_refs ?? ""} />
            <div className="flex gap-2"><Submit name="submit" value="1">{r.status === "RETURNED" ? "Resubmit" : "Submit"}</Submit><Submit variant="secondary" name="submit" value="0">Save</Submit></div>
          </ActionForm>
        </Card>
      )}
      <Card title="Receiving offices" className="mt-4">
        <Table caption="Receiving offices" head={["Office", "Unit", "Line", "Status", "Acknowledged", "Decision"]} empty="Not yet submitted.">
          {recipients.map((x) => (
            <tr key={x.id}>
              <td className={td}>{x.title}</td><td className={td}>{x.unit}</td><td className={td}>{x.recipient_kind.toLowerCase()}</td>
              <td className={td}><Badge status={x.status === "CLOSED" ? "COMPLETED" : x.status === "RETURNED" ? "RETURNED" : x.status === "PENDING" ? "PENDING" : "ACTIVE"} label={DIR_RECIPIENT_STATUS[x.status]} /></td>
              <td className={td}>{x.acknowledged_at ? `${fmtDateTime(x.acknowledged_at)}${x.ack_name ? ` · ${x.ack_name}` : ""}` : "—"}</td>
              <td className={`${td} max-w-[320px]`}>{x.decision_note ?? "—"}</td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="History" className="mt-4">
        <Timeline items={events.map((e) => ({ key: String(e.seq), title: e.action.charAt(0) + e.action.slice(1).toLowerCase(), meta: `${fmtDateTime(e.at)}${e.actor_name ? ` · ${e.actor_name}` : ""}${e.position_title ? ` (${e.position_title}${e.authority === "ACTING" ? ", acting" : ""})` : ""}`, body: e.note ?? undefined }))} />
      </Card>
    </>
  );
}
