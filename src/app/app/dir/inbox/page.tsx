/** Daily Incident Reports received by the user's offices (DEC-108). */
import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { getDb } from "@/server/db/connection";
import { officesHeld } from "@/server/domain/command";
import { DIR_RECIPIENT_STATUS, OUTCOME, inbox } from "@/server/domain/daily-reports";
import { Badge, Card, Notice, PageHeader, Table, td, fmtDate, fmtDateTime } from "@/components/ui";

export const metadata = { title: "Daily Incident Reports received" };
export const dynamic = "force-dynamic";

export default async function DirInbox({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const actor = await requireActor();
  const db = getDb();
  const view = (await searchParams).view === "all" ? "all" : "action";
  const held = await officesHeld(db, actor);
  const rows = await inbox(db, actor, view);
  return (
    <>
      <PageHeader eyebrow="Daily reporting" title="Daily Incident Reports received" description="Reports submitted or forwarded to the offices you hold. Acknowledge each report, then return it for correction, forward or escalate it, or record the decision that completes the reporting cycle." />
      {!held.length ? <Notice>You hold no office, so no reports are addressed to you.</Notice> : (
        <Card>
          <div className="mb-3 flex gap-3 text-sm">
            <Link href="/app/dir/inbox" className={view === "action" ? "font-bold underline" : "text-zp-blue hover:underline"}>Awaiting my offices</Link>
            <Link href="/app/dir/inbox?view=all" className={view === "all" ? "font-bold underline" : "text-zp-blue hover:underline"}>All received</Link>
          </div>
          <Table caption="Reports received" head={["Date", "Reference", "From", "Outcome", "My office", "Line", "Status", "Received"]} empty={view === "action" ? "Nothing awaits your offices." : "No reports received."}>
            {rows.map((r) => (
              <tr key={r.recipient_id}>
                <td className={td}>{fmtDate(r.reporting_date)}</td>
                <td className={td}><Link className="font-mono text-zp-blue hover:underline" href={`/app/dir/${r.report_id}`}>{r.reference}</Link>{r.priority === "URGENT" ? <span className="ml-2 text-[11px] font-bold text-red-700">URGENT</span> : null}</td>
                <td className={td}>{r.reporter_name}<span className="block text-[11px] text-muted">{r.origin_name}</span></td>
                <td className={td}>{OUTCOME[r.outcome as keyof typeof OUTCOME]}</td>
                <td className={td}>{r.office}</td>
                <td className={td}>{r.recipient_kind.toLowerCase()}</td>
                <td className={td}><Badge status={r.recipient_status === "PENDING" ? "PENDING" : r.recipient_status === "CLOSED" ? "COMPLETED" : "ACTIVE"} label={DIR_RECIPIENT_STATUS[r.recipient_status]} /></td>
                <td className={td}>{fmtDateTime(r.created_at)}</td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </>
  );
}
