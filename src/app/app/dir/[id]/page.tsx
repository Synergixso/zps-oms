/**
 * Daily Incident Report detail: content, receiving offices, history, the actions this user's offices may take, the
 * delivery estimate before submission and the delivery of each send by channel (in-app, email, SMS; DEC-111).
 */
import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { loadOr404 } from "@/server/auth/guard";
import { getDb } from "@/server/db/connection";
import { DIR_RECIPIENT_STATUS, DIR_STATUS, OUTCOME, reportDetail, submissionEstimate } from "@/server/domain/daily-reports";
import { CLASSIFICATION, deliveryLabel, dirDeliveries, type ChannelState, type DirChannel } from "@/server/domain/dir-delivery";
import { dailyReportStepAction, retryDirDeliveryAction, saveDailyReportAction, submitDailyReportAction } from "@/server/actions/daily-reports";
import { Badge, Card, DL, Notice, PageHeader, Stat, Table, Timeline, td, fmtDate, fmtDateTime } from "@/components/ui";
import { ActionForm, Hidden, Select, Submit, TextArea, TextField } from "@/components/forms";

export const metadata = { title: "Daily Incident Report" };
export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { SUBMIT: "Submission", RESUBMIT: "Corrected resubmission", FORWARD: "Forwarded upward", ESCALATE: "Escalation", URGENT: "Urgent escalation" };
const TONE_STATUS = { ok: "COMPLETED", warn: "PENDING", err: "FAILURE", info: "IN_PROGRESS", neutral: "NEUTRAL" } as const;

/** One channel of one recipient: what happened, with the provider reference and the last attempt. */
function ChannelCell({ channel, c, reportId }: { channel: DirChannel; c?: ChannelState; reportId: string }) {
  if (!c) return <span className="text-muted">—</span>;
  const l = deliveryLabel(channel, c.status, c.provider);
  return (
    <div className="space-y-0.5">
      <Badge status={TONE_STATUS[l.tone]} label={l.label} />
      {channel !== "IN_APP" && (
        <div className="text-[11px] leading-snug text-ink-2">
          {c.addressHint && <div>To {c.addressHint}</div>}
          {c.providerRef && <div>Provider ref <span className="font-mono">{c.providerRef}</span></div>}
          {c.attempts > 0 && <div>{c.attempts} attempt{c.attempts === 1 ? "" : "s"}{c.lastAttemptAt ? `, last ${fmtDateTime(c.lastAttemptAt)}` : ""}</div>}
          {c.error && <div className="break-words text-ink">{c.error}</div>}
        </div>
      )}
      {c.canRetry && (
        <ActionForm action={retryDirDeliveryAction} className="pt-1"><Hidden name="deliveryId" value={c.deliveryId} /><Hidden name="reportId" value={reportId} />
          <Submit variant="secondary">Retry {channel === "SMS" ? "SMS" : "email"} only</Submit></ActionForm>
      )}
    </div>
  );
}

export default async function DailyReportDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ review?: string }> }) {
  const { id } = await params;
  const review = (await searchParams).review === "1";
  const actor = await requireActor();
  const db = getDb();
  const { report: r, recipients, events, mine } = await loadOr404(() => reportDetail(db, actor, id));
  const isReporter = r.reporter_user_id === actor.userId;
  const editable = isReporter && (r.status === "DRAFT" || r.status === "RETURNED");
  const est = editable ? await submissionEstimate(db, actor, id) : null;
  const deliveries = await dirDeliveries(db, actor, id, r.reporter_user_id);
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
            ["Outcome", OUTCOME[r.outcome]], ["Classification", CLASSIFICATION[r.classification] ?? r.classification], ["Service number", r.service_number ?? "—"], ["Substantive rank", r.rank_name ?? "—"], ["Appointment", r.appointment ?? "—"],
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
          {isReporter && r.status === "DRAFT" && !est && (
            <Card title="Draft"><ActionForm action={submitDailyReportAction}><Hidden name="id" value={r.id} /><Submit>Submit report</Submit></ActionForm></Card>
          )}
        </div>
      </div>
      {est && (
        <section id="delivery" className="mt-4 scroll-mt-4">
          <Card title={r.status === "RETURNED" ? "Review delivery and resubmit" : "Review delivery and submit"}
            subtitle="The complete report goes to each receiving officer in the DIR inbox and, where the classification policy permits, by email and SMS. Nothing is shortened.">
            {review && est.sms.credits > 0 && <div className="mb-3"><Notice tone="info" title="Draft saved">Check the delivery estimate below, then confirm to submit.</Notice></div>}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Stat label="Classification" value={CLASSIFICATION[est.classification as keyof typeof CLASSIFICATION] ?? est.classification} hint={`External channels permitted: ${est.permitted.length ? est.permitted.map((c) => (c === "SMS" ? "SMS" : "email")).join(" and ") : "none"}`} />
              <Stat label="SMS parts per recipient" value={est.sms.parts} hint={`${est.sms.characters} characters, ${est.sms.encoding} (${est.sms.perPart} per part)`} />
              <Stat label="SMS recipients" value={est.sms.recipients} />
              <Stat label="Estimated SMS credits" value={est.sms.credits} tone={est.balance !== null && est.sms.credits > est.balance ? "err" : "default"} hint={est.balance !== null ? `Last known balance ${est.balance}` : "Balance not yet checked"} />
            </div>
            {est.balance !== null && est.sms.credits > est.balance && <div className="mt-3"><Notice tone="warn" title="Credits may be insufficient">The last known balance is lower than the estimate. SMS will wait and retry until credits are available; email and the DIR inbox are not affected.</Notice></div>}
            <p className="mt-3 text-[12px] text-ink-2">Smartfore bills one credit per SMS part per phone (160 plain characters in a single message, 153 per part when split; 70 and 67 with special characters). The estimate follows that published rule; the provider&apos;s own figure is recorded after sending. Delivery status shows network acceptance only: handset receipts are not available from Smartfore.</p>
            <div className="mt-3">
              <Table caption="Recipients and channels" head={["Office", "Officer", "DIR inbox", "Email", "SMS"]} empty="No officer currently holds the receiving office.">
                {est.recipients.map((x) => (
                  <tr key={`${x.positionId}:${x.userId}`}>
                    <td className={td}>{x.office}</td><td className={td}>{x.name}</td>
                    {(["IN_APP", "EMAIL", "SMS"] as const).map((ch) => <td key={ch} className={`${td} text-[12px]`}>{x.channels[ch].will ? "Yes" : <span className="text-ink-2">No: {x.channels[ch].reason}</span>}</td>)}
                  </tr>
                ))}
              </Table>
            </div>
            <details className="mt-3 text-[13px]"><summary className="cursor-pointer font-semibold">The exact message every channel will carry</summary>
              <pre className="mt-2 max-w-full relative overflow-x-auto whitespace-pre-wrap break-words rounded border border-line-2 bg-slate-50 p-3 text-[12px]">{est.text}</pre></details>
            <ActionForm action={submitDailyReportAction} className="mt-4">
              <Hidden name="id" value={r.id} /><Hidden name="confirmedCredits" value={String(est.sms.credits)} />
              <Submit>{est.sms.credits > 0 ? `Confirm and ${r.status === "RETURNED" ? "resubmit" : "submit"} (about ${est.sms.credits} SMS credit${est.sms.credits === 1 ? "" : "s"})` : r.status === "RETURNED" ? "Resubmit report" : "Submit report"}</Submit>
            </ActionForm>
          </Card>
        </section>
      )}
      {editable && (
        <Card title={r.status === "RETURNED" ? "Correct and resubmit" : "Edit draft"} className="mt-4">
          <ActionForm action={saveDailyReportAction} className="space-y-4">
            <Hidden name="reportingDate" value={r.reporting_date} />
            <Select label="Outcome" name="outcome" required defaultValue={r.outcome} options={Object.entries(OUTCOME).map(([value, label]) => ({ value, label }))} />
            <Select label="Classification" name="classification" required defaultValue={r.classification} options={Object.entries(CLASSIFICATION).map(([value, label]) => ({ value, label }))}
              hint="Decides whether the full report may also go by email and SMS (classification policy)." />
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
      {deliveries.length > 0 && (
        <Card title="Delivery by channel" subtitle="Each send of the report and each recipient's DIR inbox, email and SMS, tracked separately. An SMS accepted by the network is not a confirmed handset delivery." className="mt-4">
          <div className="space-y-4">
            {deliveries.map((m) => (
              <section key={m.messageId}>
                <h3 className="text-[13px] font-bold">{KIND[m.kind] ?? m.kind} · {fmtDateTime(m.sentAt)} · {m.senderName}</h3>
                <p className="mb-2 text-[12px] text-ink-2">{CLASSIFICATION[m.classification as keyof typeof CLASSIFICATION] ?? m.classification} · SMS {m.smsParts} part{m.smsParts === 1 ? "" : "s"} ({m.smsEncoding})</p>
                <Table caption={`Delivery of the ${(KIND[m.kind] ?? m.kind).toLowerCase()}`} head={["Office", "Officer", "DIR inbox", "Email", "SMS"]} empty="No recipient.">
                  {m.recipients.map((x) => (
                    <tr key={`${m.messageId}:${x.userId}:${x.office}`}>
                      <td className={td}>{x.office}</td><td className={td}>{x.name}</td>
                      {(["IN_APP", "EMAIL", "SMS"] as const).map((ch) => <td key={ch} className={`${td} align-top`}><ChannelCell channel={ch} c={x.channels[ch]} reportId={r.id} /></td>)}
                    </tr>
                  ))}
                </Table>
              </section>
            ))}
          </div>
        </Card>
      )}
      <Card title="History" className="mt-4">
        <Timeline items={events.map((e) => ({ key: String(e.seq), title: e.action.charAt(0) + e.action.slice(1).toLowerCase(), meta: `${fmtDateTime(e.at)}${e.actor_name ? ` · ${e.actor_name}` : ""}${e.position_title ? ` (${e.position_title}${e.authority === "ACTING" ? ", acting" : ""})` : ""}`, body: e.note ?? undefined }))} />
      </Card>
    </>
  );
}
