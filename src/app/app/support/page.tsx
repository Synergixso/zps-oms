import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { getDb } from "@/server/db/connection";
import { scopeFor } from "@/server/domain/policy";
import { SUPPORT_CATEGORIES, SUPPORT_STATUS_LABEL, mySupportRequests, supportQueue, type SupportRow } from "@/server/domain/support";
import { submitSupportAction } from "@/server/actions/support";
import { Badge, Card, Notice, PageHeader, Table, fmtDateTime, td } from "@/components/ui";
import { ActionForm, Select, Submit, TextArea } from "@/components/forms";

export const metadata = { title: "Technical support" };

function Rows({ rows, showRequester }: { rows: SupportRow[]; showRequester?: boolean }) {
  return (
    <Table caption={showRequester ? "Support queue" : "My support requests"} head={["Reference", "Category", ...(showRequester ? ["Requester"] : []), "Technical Services post", "Status", "Updated"]} empty="No support requests.">
      {rows.map((r) => (
        <tr key={r.id}>
          <td className={td}><Link href={`/app/support/${r.id}`} className="font-semibold text-zp-blue hover:underline">{r.reference}</Link></td>
          <td className={td}>{SUPPORT_CATEGORIES[r.category]}</td>
          {showRequester && <td className={td}>{r.requester_name}</td>}
          <td className={td}>{r.support_unit_name}</td>
          <td className={td}><Badge status={r.status} label={SUPPORT_STATUS_LABEL[r.status]} /></td>
          <td className={td}>{fmtDateTime(r.updated_at)}</td>
        </tr>
      ))}
    </Table>
  );
}

export default async function SupportPage() {
  const actor = await requireActor();
  const db = getDb();
  const s = scopeFor(actor, "support.handle");
  const handler = s.national || s.units.length > 0;
  const [mine, queue] = await Promise.all([mySupportRequests(db, actor), handler ? supportQueue(db, actor) : Promise.resolve([])]);
  return (
    <>
      <PageHeader eyebrow="Technical Services" title="Technical support"
        description="Ask Technical Services for help with sign-in, your account, dashboards or using a module. A support request is a technical matter only: it is not a command report, a directive or an approval, and the System Administrator who helps you does not become your superior." />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          {handler && <Card title="Support queue" subtitle="Requests routed to the Technical Services posts within your technical scope." bodyClass="p-0"><Rows rows={queue} showRequester /></Card>}
          <Card title="My support requests" bodyClass="p-0"><Rows rows={mine} /></Card>
        </div>
        <Card title="New support request">
          <Notice tone="warn">Describe only the technical problem. Never include operational, intelligence, investigation or firearms information.</Notice>
          <ActionForm action={submitSupportAction} className="mt-3 space-y-3">
            <Select label="Category" name="category" required options={Object.entries(SUPPORT_CATEGORIES).map(([value, label]) => ({ value, label }))} />
            <TextArea label="Summary" name="summary" required rows={4} maxLength={300} hint="At most 300 characters." />
            <Submit>Submit to Technical Services</Submit>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
