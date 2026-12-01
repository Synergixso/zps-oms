/**
 * Officer account management (DEC-113): registration overview, review queue and access to "Create Officer Account".
 * Superadmin and System Administrators only (`account.registration.review`), within their technical scope.
 */
import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { getDb } from "@/server/db/connection";
import { hasPermission } from "@/server/domain/policy";
import { CREATE, POSTING_LEVELS, REGISTRATION_STATUS, REVIEW, listRegistrations, registrationOverview } from "@/server/domain/registration";
import { AccessDenied, Badge, ButtonLink, Card, PageHeader, Stat, Table, td, fmtDateTime } from "@/components/ui";

export const metadata = { title: "Officer accounts and registrations" };
export const dynamic = "force-dynamic";

const TONE: Record<string, string> = { PENDING_VERIFICATION: "PENDING", PENDING_APPROVAL: "SUBMITTED", APPROVED: "IN_PROGRESS", ACTIVATED: "APPROVED", REJECTED: "REJECTED", WITHDRAWN: "NEUTRAL" };
const MATCH: Record<string, string> = { MATCHED: "Matches the register", DIFFERENCES: "Differs from the register", NOT_FOUND: "Not in the register" };

export default async function Registrations({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; origin?: string }> }) {
  const actor = await requireActor();
  if (!hasPermission(actor, REVIEW)) return <AccessDenied what="Officer account management (Superadmin and System Administrators only)" />;
  const db = getDb();
  const sp = await searchParams;
  const status = sp.status ?? "OPEN";
  const [o, rows] = await Promise.all([registrationOverview(db, actor), listRegistrations(db, actor, { status, q: sp.q, origin: sp.origin })]);
  return (
    <>
      <PageHeader eyebrow="Account management" title="Officer accounts and registrations"
        description="Review officers' registrations, verify identity and posting, approve, activate or reject, and create accounts on an officer's behalf. Only the Superadmin and System Administrators hold this authority."
        actions={hasPermission(actor, CREATE) ? <ButtonLink href="/app/admin/registrations/new" variant="primary">Create Officer Account</ButtonLink> : undefined} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Total requests" value={o.total} href="/app/admin/registrations?status=ALL" />
        <Stat label="Pending verification" value={o.PENDING_VERIFICATION} href="/app/admin/registrations?status=PENDING_VERIFICATION" />
        <Stat label="Pending approval" value={o.PENDING_APPROVAL} tone={o.PENDING_APPROVAL ? "warn" : "default"} href="/app/admin/registrations?status=PENDING_APPROVAL" />
        <Stat label="Approved (to activate)" value={o.APPROVED} href="/app/admin/registrations?status=APPROVED" />
        <Stat label="Activated" value={o.ACTIVATED} tone="ok" href="/app/admin/registrations?status=ACTIVATED" />
        <Stat label="Rejected" value={o.REJECTED} href="/app/admin/registrations?status=REJECTED" />
        <Stat label="Suspended accounts" value={o.suspended} />
        <Stat label="Created by administrators" value={o.adminCreated} href="/app/admin/registrations?status=ALL&origin=ADMIN_ASSISTED" />
      </div>
      <Card title="Review queue" className="mt-4">
        <form method="get" className="mb-3 flex flex-wrap items-end gap-2 text-sm">
          <label className="flex min-w-0 max-w-full flex-col"><span className="text-[12px] font-semibold">Status</span>
            <select name="status" defaultValue={status} className="w-full max-w-full truncate rounded border border-line-2 px-2 py-1">
              <option value="OPEN">Open (pending or approved)</option>
              {Object.entries(REGISTRATION_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              <option value="ALL">All</option>
            </select></label>
          <label className="flex min-w-0 max-w-full flex-col"><span className="text-[12px] font-semibold">Method</span>
            <select name="origin" defaultValue={sp.origin ?? ""} className="w-full max-w-full truncate rounded border border-line-2 px-2 py-1">
              <option value="">Both</option><option value="SELF">Self-registration</option><option value="ADMIN_ASSISTED">Administrator-created</option>
            </select></label>
          <label className="flex min-w-0 max-w-full flex-col"><span className="text-[12px] font-semibold">Service No., Employee No., name or reference</span>
            <input name="q" defaultValue={sp.q ?? ""} maxLength={40} className="w-full max-w-full rounded border border-line-2 px-2 py-1" /></label>
          <button className="rounded border border-line-2 px-3 py-1 font-semibold">Search</button>
        </form>
        <Table caption="Officer registrations" head={["Reference", "Service No.", "Employee No.", "Name and rank", "Position", "Posting", "Register", "Method", "Status", "Submitted"]} empty="No registrations.">
          {rows.map((r) => (
            <tr key={r.id}>
              <td className={td}><Link className="font-mono text-zp-blue hover:underline" href={`/app/admin/registrations/${r.id}`}>{r.reference}</Link></td>
              <td className={`${td} font-mono`}>{r.service_number}</td><td className={`${td} font-mono`}>{r.employee_number}</td>
              <td className={td}>{r.full_names}<span className="block text-[11px] text-muted">{r.rank_name}</span></td>
              <td className={td}>{r.position_title}</td>
              <td className={td}>{r.posting_name}<span className="block text-[11px] text-muted">{r.division_name ? `${r.division_name} · ` : ""}{POSTING_LEVELS[r.posting_level] ?? r.posting_level}</span></td>
              <td className={td}>{MATCH[r.personnel_match]}</td>
              <td className={td}>{r.origin === "ADMIN_ASSISTED" ? "Administrator" : "Self"}</td>
              <td className={td}><Badge status={TONE[r.status] ?? "NEUTRAL"} label={REGISTRATION_STATUS[r.status]} /></td>
              <td className={td}>{fmtDateTime(r.created_at)}</td>
            </tr>
          ))}
        </Table>
      </Card>
      <p className="mt-3 text-[12.5px] text-ink-2">Activated accounts are managed in <Link className="text-zp-blue hover:underline" href="/app/admin/users">Users &amp; access</Link> (credential reset, suspension and reactivation, role grants) and every action is recorded in the audit trail.</p>
    </>
  );
}
