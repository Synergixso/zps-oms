import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { pageAllowed } from "@/server/auth/guard";
import { getDb } from "@/server/db/connection";
import { CUSTODIAN, developerStudio, myDashboardPrefs, QUICK_ACTIONS, WIDGETS } from "@/server/domain/command-centre";
import { resetDashboardPrefsAction, saveDashboardPrefsAction } from "@/server/actions/command-centre";
import { ActionForm, Select, Submit } from "@/components/forms";
import { AccessDenied, Card, DL, Notice, PageHeader, Table, fmtDate, td } from "@/components/ui";

export const metadata = { title: "Developer & Design Studio" };

const DOCS: Array<[string, string]> = [
  ["Architecture", "docs/PHASE3_AUDIT_AND_ARCHITECTURE.md"], ["Database schema", "docs/DATABASE_SCHEMA.md"], ["API and integrations", "docs/API_SPECIFICATION.md"],
  ["Security architecture", "docs/SECURITY_ARCHITECTURE.md"], ["Troubleshooting", "docs/TROUBLESHOOTING.md"], ["Deployment guide", "docs/DEPLOYMENT_GUIDE.md"],
  ["Decision register", "docs/DECISION_REGISTER.md"], ["Changelog", "CHANGELOG.md"], ["Command Centre", "docs/superadmin/SUPERADMIN_COMMAND_CENTRE.md"],
];

export default async function StudioPage() {
  const actor = await requireActor();
  if (!await pageAllowed(actor, "platform.view")) return <AccessDenied what="the Developer & Design Studio" />;
  const db = getDb();
  const [s, prefs] = await Promise.all([developerStudio(db, actor), myDashboardPrefs(db, actor)]);
  const blob = (path: string) => (s.repository ? `${s.repository}/blob/${s.branch ?? "main"}/${path}` : null);
  return (
    <>
      <p className="mb-2 text-sm"><Link href="/app" className="text-zp-blue hover:underline">← Command Centre</Link></p>
      <PageHeader eyebrow="Platform stewardship" title="Developer & Design Studio"
        description="Development, quality, release and design stewardship for the Chief Platform Custodian. Source changes are made only through the Git repository, reviewed pull requests and automated tests; there is no code editor, terminal, SQL console or deployment button here." />

      {actor.isPlatformOwner && (
        <Notice tone="info" title={CUSTODIAN.designation}>{CUSTODIAN.responsibilities.join(" · ")}. These are technical responsibilities, not a Police rank or command appointment.</Notice>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Development overview">
          <DL items={[
            ["Application version", s.version], ["Environment", s.environment], ["Node.js", s.node],
            ["Current commit", s.commit ? <code key="c" className="break-all text-xs">{s.commit}</code> : "Not available (no repository on this host)"],
            ["Branch", s.branch ?? "Not available"], ["Schema migrations applied", String(s.migrations)],
            ["Repository", s.repository ? <a key="r" href={s.repository} className="break-all text-zp-blue underline" rel="noreferrer" target="_blank">{s.repository}</a> : "Not available"],
            ["GitHub integration", s.githubIntegration === "CONFIGURED" ? "Configured (read-only)" : "NOT CONFIGURED: build, pull-request and issue status are read in GitHub itself"],
          ]} />
        </Card>
        <Card title="Technical documentation" subtitle="In the repository">
          <ul className="space-y-1.5 text-sm">
            {DOCS.map(([l, p]) => <li key={p}>{blob(p) ? <a href={blob(p)!} className="text-zp-blue underline" rel="noreferrer" target="_blank">{l}</a> : <span>{l}</span>} <span className="break-all text-xs text-muted">{p}</span></li>)}
          </ul>
        </Card>
      </div>

      <section id="quality" className="mt-4">
        <Card title="Development quality" subtitle={`Recorded evidence. Checks recorded for an earlier version than ${s.version} are marked; nothing missing is shown as passed.`} bodyClass="p-0">
          <Table head={["Check", "Result", "Detail", "Version", "Date", "Run reference"]} caption="Recorded quality evidence">
            {s.quality.map((q) => (
              <tr key={q.check}>
                <td className={`${td} font-semibold`}>{q.check}</td>
                <td className={td}><span className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${!q.current ? "bg-slate-100 text-slate-700" : q.result === "PASS" ? "bg-ok-bg text-ok" : "bg-err-bg text-err"}`}>{q.current ? q.result : `${q.result} (earlier version)`}</span></td>
                <td className={`${td} text-xs`}>{q.detail}</td><td className={`${td} text-xs`}>{q.version}</td><td className={`${td} text-xs`}>{fmtDate(q.date)}</td><td className={`${td} text-xs`}>{q.reference}</td>
              </tr>
            ))}
          </Table>
        </Card>
      </section>

      <section id="release" className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Release status" subtitle={`Engineering stage: ${s.release.stage} (since ${fmtDate(s.release.stageDate)})`}>
          <p className="text-sm font-semibold text-ink">Blockers for the next stage</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ink-2">{s.release.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
          <p className="mt-3 text-xs text-muted">A passing build or test run is not a production authorisation. Deployment needs the recorded institutional authorisation below.</p>
        </Card>
        <Card title="Institutional decisions" subtitle="Recorded only with a reference, authority, date and evidence">
          <ul className="space-y-2 text-sm">{s.release.institutional.map((d) => <li key={d.key}><span className="font-semibold">{d.label}</span> <span className="text-xs text-muted">({d.state.replace(/_/g, " ").toLowerCase()})</span></li>)}</ul>
        </Card>
      </section>

      <section id="design" className="mt-4">
        <Card title="Design system tokens" subtitle="Declared in src/app/globals.css (@theme). Read-only here: design changes go through the repository so they are reviewed, tested for contrast and reflow, and audited in Git.">
          {s.tokens ? (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {s.tokens.map((t) => (
                <li key={t.name} className="flex items-center gap-2 rounded-md border border-line px-2 py-1.5 text-xs">
                  {/^#[0-9a-f]{3,8}$/i.test(t.value) && <svg viewBox="0 0 20 20" className="h-5 w-5 shrink-0" aria-hidden><rect x="0.5" y="0.5" width="19" height="19" rx="3" fill={t.value} stroke="#d3dbe4" /></svg>}
                  <code className="min-w-0 break-all">--{t.name}</code><span className="ml-auto shrink-0 text-muted">{t.value.length > 28 ? `${t.value.slice(0, 28)}…` : t.value}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">Not available: the stylesheet source is not present on this host.</p>}
        </Card>
      </section>

      <section id="layout" className="mt-4">
        <Card title="My Command Centre layout" subtitle="Applies to your account only. No CSS, HTML or script is accepted.">
          <ActionForm action={saveDashboardPrefsAction}>
            <fieldset>
              <legend className="text-sm font-semibold text-ink">Panels: position and visibility</legend>
              <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {prefs.order.map((k, i) => (
                  <li key={k} className="flex flex-wrap items-center gap-2 rounded-md border border-line px-2 py-1.5 text-sm">
                    <label className="flex items-center gap-1 text-xs text-ink-2">Position
                      <input type="number" name={`pos_${k}`} min={1} max={WIDGETS.length} defaultValue={i + 1} className="w-14 rounded border border-line-2 px-1.5 py-1 text-sm" />
                    </label>
                    <span className="min-w-0 flex-1 font-semibold">{WIDGETS.find((w) => w.key === k)!.label}</span>
                    <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="hidden" value={k} defaultChecked={prefs.hidden.includes(k)} />Hide</label>
                  </li>
                ))}
              </ul>
            </fieldset>
            <fieldset>
              <legend className="text-sm font-semibold text-ink">Quick actions</legend>
              <ul className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {QUICK_ACTIONS.map((q) => <li key={q.key}><label className="flex items-center gap-2 text-sm"><input type="checkbox" name="quick" value={q.key} defaultChecked={prefs.quick.includes(q.key)} />{q.label}</label></li>)}
              </ul>
            </fieldset>
            <Select label="Density" name="density" defaultValue={prefs.density} options={[{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }]} />
            <Submit>Save my layout</Submit>
          </ActionForm>
          <ActionForm action={resetDashboardPrefsAction} className="mt-3"><Submit variant="secondary">Reset to the default layout</Submit></ActionForm>
        </Card>
      </section>
    </>
  );
}
