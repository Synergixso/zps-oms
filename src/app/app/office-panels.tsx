/**
 * Appointment- and scope-specific dashboard panels (clarification of 28 Nov 2026; DEC-093, DEC-094).
 *  - WorkspacePanel: the field or Section workspace that matches the offices held. A Head of Section gets the FUNCTIONAL
 *    Section workspace; a Section Commander or Platoon Commander gets OPERATIONAL section / platoon command; an Area
 *    Commander gets area command; Company and Detachment Commanders get company command.
 *  - TechnicalPanel: the technical posts an officer holds in the Technical Services structure. It never shows command
 *    information and states that technical administration confers no operational command authority.
 */
import Link from "next/link";
import { getDb } from "@/server/db/connection";
import type { Actor } from "@/server/domain/policy";
import { officesHeld } from "@/server/domain/command";
import { FIELD_OFFICE_TYPES, type FieldKind } from "@/server/domain/field-command";
import { TECH_LEVEL, technicalPostsOf } from "@/server/domain/technical";
import { Card, Notice, SectionHeader } from "@/components/ui";

const WORKSPACE: Record<FieldKind, { href: string; title: string; text: string }> = {
  platoon: { href: "/app/command/platoon", title: "Platoon / operational section command", text: "Direct supervision of the officers on the ground: field chain, availability, daily attendance register, instructions and reports." },
  functional: { href: "/app/command/section", title: "Functional Section", text: "Administrative and functional leadership of the Section: its offices, strength, instructions and reports. No attendance register." },
  area: { href: "/app/command/area", title: "Area command", text: "Area coordination with the Platoon and Section Commanders: attendance counts, both reporting channels and the partner-engagement register." },
  company: { href: "/app/command/company", title: "Company / detachment command", text: "The Company or Detachment, the units under it, strength and the reports addressed to the office." },
};

export async function WorkspacePanel({ actor }: { actor: Actor }) {
  const types = new Set((await officesHeld(getDb(), actor)).map((h) => h.positionType));
  const kinds = (Object.keys(FIELD_OFFICE_TYPES) as FieldKind[]).filter((k) => FIELD_OFFICE_TYPES[k].some((t) => types.has(t)));
  if (!kinds.length) return null;
  return (
    <section aria-label="Your workspace" className="mt-8 border-t border-line pt-6">
      <SectionHeader title="Your workspace" description="Determined by the office you hold, not by your rank." />
      <div className="grid gap-3 md:grid-cols-2">
        {kinds.map((k) => (
          <Card key={k} title={<Link className="text-zp-blue hover:underline" href={WORKSPACE[k].href}>{WORKSPACE[k].title}</Link>}>
            <p className="text-sm text-ink-2">{WORKSPACE[k].text}</p>
          </Card>
        ))}
      </div>
    </section>
  );
}

export async function TechnicalPanel({ actor }: { actor: Actor }) {
  const posts = await technicalPostsOf(getDb(), actor.userId);
  if (!posts.length) return null;
  return (
    <section aria-label="Technical appointment" className="mb-6">
      <SectionHeader title="Technical appointment" description="Technical Services and System Administration structure." />
      <Card>
        <ul className="space-y-1.5 text-sm">
          {posts.map((p) => (
            <li key={p.id}><span className="font-semibold">{p.title}</span> — {TECH_LEVEL[p.level]}, {p.unit}; reports to {p.superior ?? "the Director – Technical Services"}{p.confirmation === "PENDING_CONFIRMATION" ? " (post pending institutional confirmation)" : ""}</li>
          ))}
        </ul>
        <div className="mt-3"><Notice tone="info">Technical administration is a Police appointment in the Technical Services structure, separate from Operations Command. It confers no command office and no operational decision-making authority; your access is limited to your technical role and its scope.</Notice></div>
        <p className="mt-2 text-sm"><Link className="text-zp-blue hover:underline" href="/app/organogram?branch=TECH">Technical administration structure</Link></p>
      </Card>
    </section>
  );
}
