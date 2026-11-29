import { requireActor } from "@/server/auth/session";
import { loadOr404 } from "@/server/auth/guard";
import { getDb } from "@/server/db/connection";
import { SUPPORT_CATEGORIES, SUPPORT_STATUS_LABEL, getSupportRequest } from "@/server/domain/support";
import { supportStepAction } from "@/server/actions/support";
import { Badge, Card, DL, PageHeader, Timeline, fmtDateTime } from "@/components/ui";
import { ActionForm, Hidden, Submit, TextArea } from "@/components/forms";

export const metadata = { title: "Support request" };

const ACTION_LABEL: Record<string, string> = { SUBMITTED: "Submitted", TAKEN: "Taken by Technical Services", ACTION: "Technical action recorded", ESCALATED: "Escalated", RESOLVED: "Resolved", REOPENED: "Reopened by the requester", CLOSED: "Closed" };

export default async function SupportRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  const { request: r, events, canHandle } = await loadOr404(() => getSupportRequest(getDb(), actor, id));
  const mine = r.requester_id === actor.userId;
  const open = r.status !== "CLOSED";
  return (
    <>
      <PageHeader eyebrow="Technical support" title={r.reference} description={SUPPORT_CATEGORIES[r.category]} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          <Card title="Request">
            <DL items={[["Status", <Badge key="s" status={r.status} label={SUPPORT_STATUS_LABEL[r.status]} />], ["Requester", r.requester_name], ["Technical Services post", r.support_unit_name],
              ["Handled by", r.handler_name ?? "Not yet taken"], ["Escalations", String(r.escalations)], ["Summary", r.summary], ["Resolution", r.resolution ?? "—"], ["Submitted", fmtDateTime(r.created_at)]]} />
          </Card>
          <Card title="History">
            <Timeline items={events.map((e, i) => ({ key: String(i), title: ACTION_LABEL[e.action] ?? e.action, meta: `${e.actor_name} · ${fmtDateTime(e.created_at)}${e.to_name ? ` · to ${e.to_name}` : ""}`, body: e.note ?? undefined }))} />
          </Card>
        </div>
        <div className="space-y-4">
          {canHandle && open && (
            <Card title="Technical Services actions" subtitle="Technical support only: no operational instruction or approval.">
              {r.status !== "IN_PROGRESS" && r.status !== "RESOLVED" && (
                <ActionForm action={supportStepAction}><Hidden name="id" value={r.id} /><Hidden name="step" value="take" /><Submit>Take this request</Submit></ActionForm>
              )}
              <ActionForm action={supportStepAction} className="mt-3 space-y-3" resetOnSuccess>
                <Hidden name="id" value={r.id} />
                <TextArea label="Note" name="note" rows={3} maxLength={500} hint="The technical action, the reason for escalation, or the resolution." />
                <div className="flex flex-wrap gap-2">
                  <Submit name="step" value="action" variant="secondary">Record action</Submit>
                  <Submit name="step" value="escalate" variant="secondary">Escalate</Submit>
                  <Submit name="step" value="resolve">Resolve</Submit>
                </div>
              </ActionForm>
            </Card>
          )}
          {mine && (r.status === "RESOLVED" || r.status === "OPEN") && (
            <Card title="Your decision">
              <ActionForm action={supportStepAction}>
                <Hidden name="id" value={r.id} />
                <div className="flex flex-wrap gap-2">
                  <Submit name="step" value="close">Close the request</Submit>
                  {r.status === "RESOLVED" && <Submit name="step" value="reopen" variant="secondary">Reopen: not resolved</Submit>}
                </div>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
