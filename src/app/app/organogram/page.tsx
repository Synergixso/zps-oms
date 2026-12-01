import { requireActor } from "@/server/auth/session";
import { getDb } from "@/server/db/connection";
import { DomainError } from "@/server/domain/core";
import { BRANCHES, buildOrganogram, type Branch, type OfficeNature, type OrgNode } from "@/server/domain/organogram";
import { TECH_LEVEL, type TechPost } from "@/server/domain/technical";
import { ownerAccount } from "@/server/domain/owner";
import { AccessDenied, Card, Notice, PageHeader } from "@/components/ui";

export const metadata = { title: "Organogram" };

const NATURE: Record<OfficeNature, { label: string; card: string; tag: string }> = {
  ADMIN: { label: "Administrative / functional", card: "border-l-4 border-l-info bg-info-bg/40", tag: "bg-info-bg text-info" },
  OPERATIONAL: { label: "Command / operational", card: "border-l-4 border-l-zp-green bg-ok-bg/40", tag: "bg-ok-bg text-ok" },
};

function Office({ n }: { n: OrgNode }) {
  const s = NATURE[n.nature];
  return (
    <li className="mt-2">
      <div className={`min-w-[14rem] rounded-lg border border-line px-3 py-2 ${s.card} ${n.matches ? "" : "opacity-40"}`} data-office={n.id}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-ink">{n.title}</span>
          <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${s.tag}`}>{s.label}</span>
          {n.sectionClass && <span className="rounded border border-line px-1.5 py-0.5 text-[11px] font-semibold text-ink-2">{n.sectionClass === "FUNCTIONAL" ? "Functional Section" : "Operational Section"}</span>}
        </div>
        <div className="mt-0.5 text-xs text-ink-2">{n.typeLabel} · {n.unit}</div>
        <div className="mt-0.5 text-xs">
          {n.holder
            ? <span>{n.holder.rank ? `${n.holder.rank} ` : ""}{n.holder.name}{n.holder.serviceNumber ? <span className="font-mono text-muted"> · {n.holder.serviceNumber}</span> : null}{n.holder.acting ? " (acting)" : ""}</span>
            : <span className="text-muted">Vacant</span>}
        </div>
        {n.commonTo.length > 0 && <div className="mt-1 text-xs text-ink-2">One office common to: {n.commonTo.join("; ")}</div>}
        {n.parallel.length > 0 && <div className="mt-1 text-xs text-ink-2">{n.parallel.map((p) => `${p.type === "ADMIN_COORDINATION" ? "Coordination with" : "Parallel reporting to"} ${p.title}`).join("; ")}</div>}
        {n.pending.length > 0 && <div className="mt-1 text-xs font-semibold text-warn" data-pending>Provisional: {n.pending.join("; ")}.</div>}
      </div>
      {n.children.length > 0 && <ul className="ml-1.5 border-l border-line-2 pl-2 sm:ml-5 sm:pl-4">{n.children.map((c) => <Office key={c.id} n={c} />)}</ul>}
    </li>
  );
}

function Tech({ p }: { p: TechPost }) {
  return (
    <li className="mt-2">
      <div className="min-w-[14rem] rounded-lg border border-line border-l-4 border-l-warn bg-warn-bg/30 px-3 py-2" data-post={p.id}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-ink">{p.title}</span>
          <span className="rounded bg-warn-bg px-1.5 py-0.5 text-[11px] font-semibold text-warn">Technical administration</span>
          {p.confirmation === "PENDING_CONFIRMATION" && <span className="rounded border border-line px-1.5 py-0.5 text-[11px] text-ink-2">Proposed title — pending institutional confirmation</span>}
        </div>
        <div className="mt-0.5 text-xs text-ink-2">{TECH_LEVEL[p.level]} · {p.unit}</div>
        <div className="mt-0.5 text-xs">{p.holders.length
          ? p.holders.map((h) => <span key={h.userId} className="mr-2 inline-block">{h.rank ? `${h.rank} ` : ""}{h.name}{h.serviceNumber ? <span className="font-mono text-muted"> · {h.serviceNumber}</span> : null}</span>)
          : <span className="text-muted">Vacant</span>}</div>
      </div>
      {p.children.length > 0 && <ul className="ml-1.5 border-l border-line-2 pl-2 sm:ml-5 sm:pl-4">{p.children.map((c) => <Tech key={c.id} p={c} />)}</ul>}
    </li>
  );
}

export default async function OrganogramPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireActor();
  const sp = await searchParams;
  const branch = (sp.branch && sp.branch in BRANCHES ? sp.branch : "ALL") as Branch;
  const nature = (sp.nature === "ADMIN" || sp.nature === "OPERATIONAL" ? sp.nature : "") as OfficeNature | "";
  const q = (sp.q ?? "").slice(0, 60);
  const vacant = sp.vacant === "1";
  let o: Awaited<ReturnType<typeof buildOrganogram>>;
  try { o = await buildOrganogram(getDb(), actor, { branch, nature, q, vacant }); }
  catch (e) { if (e instanceof DomainError) return <AccessDenied what="the organogram" />; throw e; }
  const owner = await ownerAccount(getDb());
  const field = "w-full max-w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-ink sm:w-auto";
  const label = "w-full min-w-0 text-sm sm:w-auto";
  return (
    <>
      <PageHeader eyebrow="Command and reporting" title="Organogram"
        description="Built live from the command offices, their current holders and the open reporting relationships. Lines are primary command; parallel reporting and coordination are noted on each office and confer no command authority." />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" aria-label="Organogram filters">
        <label className={label}>Branch<br /><select name="branch" defaultValue={branch} className={field}>{(Object.keys(BRANCHES) as Branch[]).map((b) => <option key={b} value={b}>{BRANCHES[b].label}</option>)}</select></label>
        <label className={label}>Office type<br /><select name="nature" defaultValue={nature} className={field}><option value="">All offices</option><option value="ADMIN">Administrative / functional</option><option value="OPERATIONAL">Command / operational</option></select></label>
        <label className={label}>Search<br /><input name="q" defaultValue={q} maxLength={60} placeholder="Office, unit or holder" className={field} /></label>
        <label className="flex items-center gap-1.5 pb-2 text-sm"><input type="checkbox" name="vacant" value="1" defaultChecked={vacant} /> Vacant only</label>
        <button className="rounded-lg bg-zp-blue px-3 py-1.5 text-sm font-semibold text-white">Apply</button>
      </form>
      <div className="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Card title="Legend">
          <ul className="space-y-1.5 text-sm">
            <li><span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${NATURE.OPERATIONAL.tag}`}>{NATURE.OPERATIONAL.label}</span> commanders and supervisors (Company Commanders, Platoon and Section Commanders)</li>
            <li><span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${NATURE.ADMIN.tag}`}>{NATURE.ADMIN.label}</span> Heads of Sections, administrators, Technical Services and Training Wing</li>
            <li className="text-ink-2">Offices not matching the filter are dimmed; the structure stays visible.</li>
          </ul>
        </Card>
        <Card title="Technical Services administration">
          <p className="text-sm text-ink-2">System Administrators are Police officers in the Technical Services structure under the Director – Technical Services. They support office bearers; they are not part of the Operations Command chain, hold no command office and command no one. Their access comes only from their technical role and scope.</p>
        </Card>
        <Card title="Platform ownership">
          <p className="text-sm text-ink-2" data-platform-owner>{owner ? <><span className="font-semibold text-ink">{owner.display_name}</span> holds the primary platform owner (Superadmin) account: the highest authority over the software platform.</> : "The Superadmin is the platform owner's account: the highest authority over the software platform."} It is not a Police rank, appointment or command office and is not part of the Police command structure, where the Inspector General is the highest authority.</p>
        </Card>
        <Card title="Recruits (Training Wing)">
          {o.recruits.length
            ? <ul className="text-sm">{o.recruits.map((r) => <li key={r.unit_id}>{r.school}: <span className="font-semibold">{r.in_training}</span> in training</li>)}</ul>
            : <p className="text-sm text-muted">No recruits in view.</p>}
          <p className="mt-1 text-xs text-ink-2">Recruits are trainees, not serving officers: they hold no office and have no system accounts.</p>
        </Card>
      </div>
      {o.scoped && <div className="mb-3"><Notice tone="info">{o.commandVisible ? "Showing the line of the offices you hold: the chain above them and everything below." : "Showing the line of your technical post in the Technical Services structure. The Operations Command structure is not part of a technical administrator's view."}</Notice></div>}
      {o.commandVisible && branch !== "TECH" && <Card title={`Operations Command and administration offices in view (${o.total})`}>
        {o.roots.length
          // Two-dimensional content: on a narrow screen the tree scrolls inside its own focusable region (WCAG 2.2 SC 1.4.10), never the page.
          ? <div role="region" aria-label="Organogram tree" tabIndex={0} className="relative overflow-x-auto pb-1"><ul aria-label="Organogram">{o.roots.map((r) => <Office key={r.id} n={r} />)}</ul></div>
          : <p className="text-sm text-muted">No offices in this branch are within your view.</p>}
      </Card>}
      {o.technical && (
        <div className="mt-4">
          <Card title="Technical Services and System Administration (separate from the Operations Command structure)">
            <p className="mb-2 text-sm text-ink-2">Technical reporting authority: <span className="font-semibold">{o.technical.director?.title ?? "Director – Technical Services"}</span>{o.technical.director?.holder ? ` (${o.technical.director.holder})` : " (vacant)"}. Posts are a functional model pending institutional confirmation.</p>
            {o.technical.roots.length
              ? <div role="region" aria-label="Technical administration tree" tabIndex={0} className="relative overflow-x-auto pb-1"><ul aria-label="Technical administration">{o.technical.roots.map((p) => <Tech key={p.id} p={p} />)}</ul></div>
              : <p className="text-sm text-muted">No technical posts within your view.</p>}
          </Card>
        </div>
      )}
    </>
  );
}
