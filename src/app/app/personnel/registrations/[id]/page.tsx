/**
 * Review of one officer registration (DEC-112): the application, its organisational path, the comparison with the
 * personnel register, the history, and the reviewer's decision or correction. Scope and self-review are enforced in
 * the domain; out-of-scope requests are not found.
 */
import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { loadOr404 } from "@/server/auth/guard";
import { getDb } from "@/server/db/connection";
import { POSTING_LEVELS, REGISTRATION_STATUS, registrationCatalogue, registrationDetail } from "@/server/domain/registration";
import { correctRegistrationAction, decideRegistrationAction } from "@/server/actions/registration";
import { Badge, Card, DL, Notice, PageHeader, Timeline, fmtDateTime } from "@/components/ui";
import { ActionForm, Hidden, Select, Submit, TextArea, TextField } from "@/components/forms";

export const metadata = { title: "Officer registration" };
export const dynamic = "force-dynamic";

export default async function RegistrationReview({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireActor();
  const db = getDb();
  const d = await loadOr404(() => registrationDetail(db, actor, id));
  const r = d.registration;
  const open = r.status === "PENDING_VERIFICATION" || r.status === "PENDING_APPROVAL";
  const cat = open ? await registrationCatalogue(db) : null;
  const units = cat ? [...cat.divisions.map((u) => ({ value: u.id, label: u.name }))] : [];
  return (
    <>
      <PageHeader eyebrow="Officer registration" title={`${r.reference} · ${r.full_names}`} description={`${r.rank_name} · ${r.position_title}`}
        actions={<Link href="/app/personnel/registrations" className="text-sm text-zp-blue hover:underline">← Registrations</Link>} />
      {d.self && <div className="mb-4"><Notice tone="warn" title="Your own registration">You cannot correct or decide a registration that carries your own Service or Employee Number.</Notice></div>}
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Application" className="xl:col-span-2">
          <DL items={[
            ["Status", <Badge key="s" status={r.status === "APPROVED" ? "APPROVED" : r.status === "REJECTED" ? "REJECTED" : "PENDING"} label={REGISTRATION_STATUS[r.status]} />],
            ["Service Number", <span key="sn" className="font-mono">{r.service_number}</span>], ["Rank", r.rank_name], ["Full Names", `${r.full_names} (recorded as ${d.recordedAs.surname.toUpperCase()}, ${d.recordedAs.firstNames})`],
            ["Position", r.position_title], ["Posting level", POSTING_LEVELS[r.posting_level]], ["Organisational membership", d.path.join(" → ")],
            ["Formation", r.formation_name ?? "None"], ["Cellphone Number", `…${r.phone.slice(-4)} · ${r.phone_verified_at ? `verified by SMS code ${fmtDateTime(r.phone_verified_at)}` : "not verified by SMS code"}`],
            ["Employee Number", <span key="en" className="font-mono">{r.employee_number}</span>], ["Submitted", fmtDateTime(r.created_at)],
            ...(r.decided_at ? [["Decided", `${fmtDateTime(r.decided_at)}${r.decision_reason ? ` · ${r.decision_reason}` : ""}`] as [string, string]] : []),
          ]} />
        </Card>
        <Card title="Personnel register" subtitle="Comparison with the authorised register (the applicant does not see this).">
          {d.registry ? (
            <DL items={[["Record", d.registry.personnel_ref], ["Name", `${d.registry.surname.toUpperCase()}, ${d.registry.first_names}`], ["Rank", d.registry.rank_name], ["Home unit", d.registry.home_unit],
              ["Employment", d.registry.employment_status], ["Employee Number", d.registry.employee_number ?? "Not recorded"]]} />
          ) : <p className="text-sm text-ink">No personnel record has this Service Number. Approval confirms the officer&apos;s identity manually and creates the record (personnel registration in scope is required).</p>}
          {d.blocking.length > 0 && <div className="mt-3"><Notice tone="err" title="Differences to resolve">{d.blocking.join(" ")}</Notice></div>}
          {d.transfer && <div className="mt-3"><Notice tone="warn" title="Posting differs">Approval records a transfer to the posting applied for, keeping the membership history. It needs personnel administration over both units.</Notice></div>}
          {d.needsRegister && <div className="mt-3"><Notice tone="info">A new personnel record is needed, which is outside your personnel-registration scope. A personnel administrator must approve it.</Notice></div>}
        </Card>
      </div>
      {d.canDecide && (
        <Card title="Decision" subtitle="Approval activates the account with no application role; access is granted afterwards through the access workflow by another administrator." className="mt-4">
          <ActionForm action={decideRegistrationAction} className="space-y-3">
            <Hidden name="id" value={r.id} /><Hidden name="version" value={String(r.version)} />
            <TextArea label="How identity, rank, posting and position were confirmed, or why the request is not approved" name="reason" rows={3} maxLength={500} required />
            <div className="flex flex-wrap gap-2">
              <Submit name="decision" value="APPROVE" confirm="Approve this registration and activate the officer's account?">Approve and activate account</Submit>
              <Submit variant="danger" name="decision" value="REJECT">Reject</Submit>
            </div>
          </ActionForm>
        </Card>
      )}
      {open && !d.self && cat && (
        <Card title="Correct the application" subtitle="For details confirmed against Service records. The Service Number cannot be corrected: a different Service Number is a different officer." className="mt-4">
          <ActionForm action={correctRegistrationAction} className="grid gap-3 md:grid-cols-2">
            <Hidden name="id" value={r.id} />
            <Select label="Rank" name="rankCode" required defaultValue={r.rank_code} options={cat.ranks.map((k) => ({ value: k.code, label: k.name }))} />
            <TextField label="Full Names" name="fullNames" required defaultValue={r.full_names} maxLength={140} />
            <TextField label="Position" name="position" required defaultValue={r.position_title} maxLength={120} />
            <TextField label="Employee Number" name="employeeNumber" required defaultValue={r.employee_number} maxLength={20} />
            <Select label="Posting level" name="postingLevel" required defaultValue={r.posting_level} options={Object.entries(POSTING_LEVELS).map(([value, label]) => ({ value, label }))} />
            <Select label="Division" name="divisionId" defaultValue={r.division_id ?? ""} placeholder="—" options={units} />
            <Select label="Police District Command" name="districtId" defaultValue={r.district_id ?? ""} placeholder="—" options={cat.districts.map((u) => ({ value: u.id, label: u.name }))} />
            <Select label="Police Station" name="stationId" defaultValue={r.station_id ?? ""} placeholder="—" options={cat.stations.map((u) => ({ value: u.id, label: u.name }))} />
            <Select label="Formation" name="formationId" defaultValue={r.formation_id ?? ""} placeholder="None" options={cat.formations.map((u) => ({ value: u.id, label: u.name }))} />
            <div className="md:col-span-2"><TextField label="Reason for the correction" name="reason" required maxLength={300} /></div>
            <div className="md:col-span-2"><Submit variant="secondary">Record correction</Submit></div>
          </ActionForm>
        </Card>
      )}
      <Card title="History" className="mt-4">
        <Timeline items={d.events.map((e, i) => ({ key: String(i), title: e.action.charAt(0) + e.action.slice(1).toLowerCase().replace(/_/g, " "), meta: `${fmtDateTime(e.at)}${e.actor_name ? ` · ${e.actor_name}` : " · applicant"}`, body: e.note ?? undefined }))} />
      </Card>
    </>
  );
}
