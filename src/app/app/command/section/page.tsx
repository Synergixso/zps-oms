import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { loadOr404 } from "@/server/auth/guard";
import { getDb } from "@/server/db/connection";
import { fieldOffices, functionalWorkspace } from "@/server/domain/field-command";
import { Card, Notice, PageHeader, Stat } from "@/components/ui";
import { Done } from "../shared";
import { Chain, NoFieldOffice, OfficePicker, OpenDirectives, PendingReports, Superiors, holderText } from "../field-shared";

export const metadata = { title: "Functional Section" };

/**
 * Functional (administrative) Section workspace — Head of Section, Deputy Head of Section and Section Administrator of
 * a Kamfinsa Mobile Unit functional Section such as Technical Services, Signals, Band or Training Wing (DEC-093). A Head
 * of Section is not a Section Commander: field supervision of officers on the ground belongs to the operational
 * Section Commanders and Platoon Commanders ("Platoon / operational section command").
 */
export default async function FunctionalSectionPage({ searchParams }: { searchParams: Promise<{ office?: string; done?: string }> }) {
  const actor = await requireActor();
  const db = getDb();
  const sp = await searchParams;
  const offices = await fieldOffices(db, actor, "functional");
  if (!offices.length) return (<><PageHeader eyebrow="Functional Section" title="Functional Section" /><NoFieldOffice what="a Head of Section, Deputy Head of Section or Section Administrator" /></>);
  const officeId = sp.office ?? offices[0].positionId;
  const w = await loadOr404(() => functionalWorkspace(db, actor, officeId));
  return (
    <>
      <PageHeader eyebrow={`Functional Section · ${w.section.name}`} title={`${w.office.title}${w.office.authority === "ACTING" ? " (acting)" : ""}`}
        description="Administrative and functional leadership of the Section. The Heads of functional Sections are peers of the Company Commanders and report through Staff II." />
      <OfficePicker offices={offices} current={officeId} base="/app/command/section" />
      <Done message={sp.done} />
      <div className="mb-4"><Notice tone="info">Functional Section: administrative, technical, training and support responsibilities. Operational supervision of officers on the ground, and the attendance register, belong to the operational Section Commanders and Platoon Commanders.</Notice></div>
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Stat label="Serving strength (Section)" value={w.strength} />
        <Stat label="Reports awaiting this office" value={w.pending.length} />
        <Stat label="Open directives" value={w.directives.length} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Section offices">
            <ul className="space-y-1.5 text-sm">
              {w.offices.map((o) => <li key={o.id}><span className="font-semibold">{o.title}</span> — {holderText(o.holders) || "vacant"}</li>)}
            </ul>
          </Card>
          <Card title="Offices under this office" bodyClass="p-0"><Chain rows={w.chain} /></Card>
          <OpenDirectives rows={w.directives} />
        </div>
        <div className="space-y-4">
          <Card title="Reports to" bodyClass="p-0"><Superiors rows={w.superiors} /></Card>
          <PendingReports rows={w.pending} />
          <Card title="Actions"><div className="flex flex-col gap-2 text-sm">
            <Link className="text-zp-blue hover:underline" href="/app/command/reports/new">Submit a report</Link>
            <Link className="text-zp-blue hover:underline" href="/app/organogram?branch=KMU">Kamfinsa Mobile Unit organogram</Link>
          </div></Card>
        </div>
      </div>
    </>
  );
}
