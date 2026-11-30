/**
 * Officer registrations awaiting review, and officers' profile correction requests (DEC-112). Restricted to officers
 * holding personnel verification (registrations) or personnel administration (corrections) over the unit concerned.
 */
import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { getDb } from "@/server/db/connection";
import { hasPermission } from "@/server/domain/policy";
import { CORRECTION_FIELDS, POSTING_LEVELS, REGISTRATION_STATUS, listCorrections, listRegistrations } from "@/server/domain/registration";
import { decideCorrectionAction } from "@/server/actions/registration";
import { AccessDenied, Badge, Card, PageHeader, Table, td, fmtDateTime } from "@/components/ui";
import { ActionForm, Hidden, Submit, TextField } from "@/components/forms";

export const metadata = { title: "Officer registrations" };
export const dynamic = "force-dynamic";

const TONE: Record<string, string> = { PENDING_VERIFICATION: "PENDING", PENDING_APPROVAL: "SUBMITTED", APPROVED: "APPROVED", REJECTED: "REJECTED", WITHDRAWN: "NEUTRAL" };
const MATCH: Record<string, string> = { MATCHED: "Matches the register", DIFFERENCES: "Differs from the register", NOT_FOUND: "Not in the register" };

export default async function Registrations({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; view?: string }> }) {
  const actor = await requireActor();
  const reviewer = hasPermission(actor, "personnel.verify");
  const editor = hasPermission(actor, "personnel.edit");
  if (!reviewer && !editor) return <AccessDenied what="Officer registrations" />;
  const db = getDb();
  const sp = await searchParams;
  const status = sp.status ?? "OPEN";
  const rows = reviewer ? await listRegistrations(db, actor, { status, q: sp.q }) : [];
  const corrections = editor ? await listCorrections(db, actor) : [];
  return (
    <>
      <PageHeader eyebrow="Personnel" title="Officer registrations"
        description="Self-registrations from serving officers in your scope. Confirm identity, rank, posting and position before approving. Approval activates the account without any application role." />
      {reviewer && (
        <Card title="Registrations">
          <form method="get" className="mb-3 flex flex-wrap items-end gap-2 text-sm">
            <label className="flex flex-col"><span className="text-[12px] font-semibold">Status</span>
              <select name="status" defaultValue={status} className="rounded border border-line-2 px-2 py-1">
                <option value="OPEN">Open (awaiting verification or review)</option>
                {Object.entries(REGISTRATION_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                <option value="ALL">All</option>
              </select></label>
            <label className="flex flex-col"><span className="text-[12px] font-semibold">Service, Employee Number or reference</span>
              <input name="q" defaultValue={sp.q ?? ""} maxLength={24} className="rounded border border-line-2 px-2 py-1" /></label>
            <button className="rounded border border-line-2 px-3 py-1 font-semibold">Search</button>
          </form>
          <Table caption="Officer registrations" head={["Reference", "Service No.", "Employee No.", "Name and rank", "Position", "Posting", "Formation", "Register", "Status", "Submitted"]} empty="No registrations.">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className={td}><Link className="font-mono text-zp-blue hover:underline" href={`/app/personnel/registrations/${r.id}`}>{r.reference}</Link></td>
                <td className={`${td} font-mono`}>{r.service_number}</td><td className={`${td} font-mono`}>{r.employee_number}</td>
                <td className={td}>{r.full_names}<span className="block text-[11px] text-muted">{r.rank_name}</span></td>
                <td className={td}>{r.position_title}</td>
                <td className={td}>{r.posting_name}<span className="block text-[11px] text-muted">{POSTING_LEVELS[r.posting_level]}</span></td>
                <td className={td}>{r.formation_name ?? "—"}</td>
                <td className={td}>{MATCH[r.personnel_match]}</td>
                <td className={td}><Badge status={TONE[r.status] ?? "NEUTRAL"} label={REGISTRATION_STATUS[r.status]} /></td>
                <td className={td}>{fmtDateTime(r.created_at)}</td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      {editor && (
        <Card title="Profile correction requests" subtitle="Officers in your scope asking for a verified detail to be corrected. Make the change through personnel administration, then record the outcome here." className="mt-4">
          <Table caption="Open profile correction requests" head={["Officer", "Detail", "Requested", "Reason", "Requested on", "Decision"]} empty="No open requests.">
            {corrections.map((c) => (
              <tr key={c.id}>
                <td className={td}><Link className="text-zp-blue hover:underline" href={`/app/personnel/${c.personnel_id}`}>{c.officer}</Link><span className="block font-mono text-[11px] text-muted">{c.service_number}</span></td>
                <td className={td}>{CORRECTION_FIELDS[c.field as keyof typeof CORRECTION_FIELDS] ?? c.field}</td>
                <td className={td}>{c.requested_value}</td><td className={`${td} max-w-[260px]`}>{c.reason}</td><td className={td}>{fmtDateTime(c.created_at)}</td>
                <td className={`${td} min-w-[220px]`}>
                  <ActionForm action={decideCorrectionAction} className="space-y-2"><Hidden name="id" value={c.id} />
                    <TextField label="What was done" name="note" required maxLength={500} />
                    <div className="flex gap-2"><Submit name="decision" value="RESOLVED">Resolved</Submit><Submit variant="secondary" name="decision" value="DECLINED">Decline</Submit></div>
                  </ActionForm>
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </>
  );
}
