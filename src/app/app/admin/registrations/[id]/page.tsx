/**
 * Review of one officer registration (DEC-113): the application, organisational path, comparison with the personnel
 * register, history, and the administrator's decisions — correct, approve, activate, reject, grant the requested role.
 * Superadmin and System Administrators only; scope and self-review are enforced in the domain.
 */
import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { loadOr404 } from "@/server/auth/guard";
import { getDb } from "@/server/db/connection";
import { POSTING_LEVELS, REGISTRATION_STATUS, VERIFICATION_METHODS, registrationCatalogue, registrationDetail } from "@/server/domain/registration";
import { correctRegistrationAction, decideRegistrationAction, grantRequestedRoleAction } from "@/server/actions/registration";
import { OfficerFields } from "@/components/registration-form";
import { Badge, Card, DL, Notice, PageHeader, Timeline, fmtDateTime } from "@/components/ui";
import { ActionForm, Hidden, Submit, TextArea, TextField } from "@/components/forms";

export const metadata = { title: "Officer registration" };
export const dynamic = "force-dynamic";

export default async function RegistrationReview({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireActor();
  const db = getDb();
  const d = await loadOr404(() => registrationDetail(db, actor, id));
  const r = d.registration;
  const correctable = !d.self && (r.status === "PENDING_VERIFICATION" || r.status === "PENDING_APPROVAL");
  const cat = correctable ? await registrationCatalogue(db) : null;
  return (
    <>
      <PageHeader eyebrow="Officer registration" title={`${r.reference} · ${r.full_names}`} description={`${r.rank_name} · ${r.position_title}`}
        actions={<Link href="/app/admin/registrations" className="text-sm text-zp-blue hover:underline">← Registrations</Link>} />
      {d.self && <div className="mb-4"><Notice tone="warn" title="Your own registration">You cannot correct, approve, activate or reject a registration that carries your own Service or Employee Number.</Notice></div>}
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Application" className="xl:col-span-2">
          <DL items={[
            ["Status", <Badge key="s" status={r.status === "ACTIVATED" ? "APPROVED" : r.status === "REJECTED" ? "REJECTED" : "PENDING"} label={REGISTRATION_STATUS[r.status]} />],
            ["Method", r.origin === "ADMIN_ASSISTED" ? `Created by an administrator${d.submittedBy ? ` (${d.submittedBy})` : ""}` : "Officer self-registration"],
            ["Service Number", <span key="sn" className="font-mono">{r.service_number}</span>], ["Rank", r.rank_name],
            ["Full Names", `${r.full_names} (recorded as ${d.recordedAs.surname.toUpperCase()}, ${d.recordedAs.firstNames})`],
            ["Employee Number", <span key="en" className="font-mono">{r.employee_number}</span>], ["Position", r.position_title],
            ["Division", r.division_name ?? "—"], ["Station", `${r.posting_name} (${POSTING_LEVELS[r.posting_level] ?? r.posting_level})`],
            ["Organisational membership", d.path.join(" → ")], ["Formation", r.formation_name ?? "None"],
            ["Phone Number", `…${r.phone.slice(-4)} · ${r.phone_verified_at ? `verified by SMS code ${fmtDateTime(r.phone_verified_at)}` : "not verified by SMS code"}`],
            ["Email Address", r.email ?? "—"], ["Role requested", d.requestedRoleName ?? "No additional system role"],
            ["Terms", r.terms_accepted_at ? `Accepted by the officer ${fmtDateTime(r.terms_accepted_at)}` : r.admin_acknowledged_at ? `Not accepted by the officer; administrator acknowledgement ${fmtDateTime(r.admin_acknowledged_at)}` : "—"],
            ...(r.verification_method ? [["Verification", `${VERIFICATION_METHODS[r.verification_method as keyof typeof VERIFICATION_METHODS] ?? r.verification_method}: ${r.verification_note ?? ""}`] as [string, string]] : []),
            ["Submitted", fmtDateTime(r.created_at)],
            ...(r.approved_at ? [["Approved", fmtDateTime(r.approved_at)] as [string, string]] : []),
            ...(r.activated_at ? [["Activated", fmtDateTime(r.activated_at)] as [string, string]] : []),
            ...(r.status === "REJECTED" && r.decision_reason ? [["Reason", r.decision_reason] as [string, string]] : []),
          ]} />
        </Card>
        <div className="space-y-4">
          <Card title="Personnel register" subtitle="Comparison with the authorised register (the applicant does not see this).">
            {d.registry ? (
              <DL items={[["Record", d.registry.personnel_ref], ["Name", `${d.registry.surname.toUpperCase()}, ${d.registry.first_names}`], ["Rank", d.registry.rank_name], ["Home unit", d.registry.home_unit],
                ["Employment", d.registry.employment_status], ["Employee Number", d.registry.employee_number ?? "Not recorded"]]} />
            ) : <p className="text-sm text-ink">No personnel record has this Service Number. Approval records the officer after you verify the identity manually.</p>}
            {d.blocking.length > 0 && <div className="mt-3"><Notice tone="err" title="Differences to resolve">{d.blocking.join(" ")} Correct the application below.</Notice></div>}
            {d.transfer && <div className="mt-3"><Notice tone="warn" title="Posting differs">Approval records a transfer to the Station applied for and keeps the posting history.</Notice></div>}
          </Card>
          {d.account && (
            <Card title="Account">
              <DL items={[["Status", d.account.status], ["First sign-in", d.account.last_login_at ? fmtDateTime(d.account.last_login_at) : "Not yet"], ["Temporary password", d.account.must_change_password ? "Must be changed at next sign-in" : "No"]]} />
              <p className="mt-2 text-[12.5px]"><Link className="text-zp-blue hover:underline" href={`/app/admin/users/${r.user_id}`}>Manage the account (reset credential, suspend, roles)</Link></p>
              {d.canGrantRole && (
                <ActionForm action={grantRequestedRoleAction} className="mt-3 space-y-2">
                  <Hidden name="id" value={r.id} />
                  <TextField label="Approval reference for the role" name="justification" required maxLength={200} />
                  <Submit variant="secondary">Grant requested role: {d.requestedRoleName}</Submit>
                </ActionForm>
              )}
              {r.requested_role && d.roleGranted && <p className="mt-2 text-[12.5px] text-ok">The requested role has been granted.</p>}
            </Card>
          )}
        </div>
      </div>
      {(d.canApprove || d.canActivate || d.canReject) && (
        <Card title="Decision" subtitle="Approval verifies the identity and posting; activation creates the account (no role). Every decision is recorded." className="mt-4">
          <ActionForm action={decideRegistrationAction} className="space-y-3">
            <Hidden name="id" value={r.id} /><Hidden name="version" value={String(r.version)} />
            {(d.canApprove || d.canReject) && <TextArea label="How the identity, rank, posting and position were verified, or why the request is rejected" name="reason" rows={3} maxLength={500} />}
            <div className="flex flex-wrap gap-2">
              {d.canApprove && <Submit name="decision" value="APPROVE_ACTIVATE">Approve and activate</Submit>}
              {d.canApprove && <Submit variant="secondary" name="decision" value="APPROVE">Approve only</Submit>}
              {d.canActivate && <Submit name="decision" value="ACTIVATE">Activate account</Submit>}
              {d.canReject && <Submit variant="danger" name="decision" value="REJECT">Reject</Submit>}
            </div>
          </ActionForm>
        </Card>
      )}
      {correctable && cat && (
        <Card title="Correct the application" subtitle="To match what Service records show. A wrong Service Number is a different officer: reject the request instead." className="mt-4">
          <ActionForm action={correctRegistrationAction} className="space-y-3">
            <Hidden name="id" value={r.id} /><Hidden name="serviceNumber" value={r.service_number} />
            <OfficerFields catalogue={cat} defaults={{ serviceNumber: r.service_number, rankCode: r.rank_code, fullNames: r.full_names, employeeNumber: r.employee_number, position: r.position_title,
              divisionId: r.division_id ?? "", phone: `0${r.phone.slice(3)}`, stationId: r.posting_unit_id, email: r.email ?? "", requestedRole: r.requested_role ?? "NONE" }} />
            <TextField label="Reason for the correction" name="reason" required maxLength={300} />
            <Submit variant="secondary">Record correction</Submit>
          </ActionForm>
        </Card>
      )}
      <Card title="History" className="mt-4">
        <Timeline items={d.events.map((e, i) => ({ key: String(i), title: e.action.charAt(0) + e.action.slice(1).toLowerCase().replace(/_/g, " "), meta: `${fmtDateTime(e.at)}${e.actor_name ? ` · ${e.actor_name}` : " · applicant"}`, body: e.note ?? undefined }))} />
      </Card>
    </>
  );
}
