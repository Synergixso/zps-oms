/**
 * Dynamic organogram (organogram directive, 28 Nov 2026; DEC-089 … DEC-092).
 *
 * Built at request time from the command offices, their current holders and the open reporting relationships — never
 * a static picture — so an appointment, an end-dated relationship or a new Section shows immediately.
 *  - Tree edges are PRIMARY_COMMAND. An office with no primary command superior but several PRIMARY_REPORTING
 *    superiors that share one superior (the common Second-in-Command of the three Training Schools) is drawn ONCE,
 *    beside them, as "common to" those offices — one office, never duplicated, never placed under one school.
 *  - Parallel reporting and administrative coordination are listed on each node; they confer no command authority.
 *  - Every office is marked ADMIN (administrative / functional leadership) or OPERATIONAL (command or operational
 *    supervision); the page draws the two differently.
 *  - Superadmin and technical administration are outside the police chain and are never placed in the tree.
 *  - Recruits are counted per Training School (aggregate only, no names) and shown apart from serving officers.
 * Authorisation: command.structure.view within scope, or — for an office holder without that permission (the
 * appointment-held DIG Administration line) — the holder's own line: the chain above each office held and everything
 * below it. Out of scope → nothing is disclosed.
 */
import type { DB } from "../db/connection";
import { all, one } from "../db/connection";
import { audit } from "./audit";
import { forbidden, nowIso } from "./core";
import { officesHeld, POSITION_TYPES } from "./command";
import { type Actor, hasPermission, scopeFor } from "./policy";
import { recruitCounts } from "./recruits";
import { canViewTechnicalStructure, technicalStructure } from "./technical";

export type OfficeNature = "ADMIN" | "OPERATIONAL";
const ADMIN_TYPES = new Set(["DIG_ADMINISTRATION", "DIG_SPECIAL_DUTIES", "FORMATION_STAFF_ADMIN", "STATION_ADMINISTRATOR"]);
export const natureOf = (type: string): OfficeNature => POSITION_TYPES[type]?.nature ?? (ADMIN_TYPES.has(type) ? "ADMIN" : "OPERATIONAL");

export interface OrgNode {
  id: string; title: string; type: string; typeLabel: string; nature: OfficeNature; unitId: string; unit: string;
  /** FUNCTIONAL / OPERATIONAL when the office sits on a Kamfinsa Mobile Unit Section (DEC-093). */
  sectionClass: "FUNCTIONAL" | "OPERATIONAL" | null;
  holder: { name: string; rank: string | null; serviceNumber: string | null; acting: boolean } | null;
  children: OrgNode[];
  /** Set on an office drawn once for several superiors (e.g. the common Second-in-Command). */
  commonTo: string[];
  parallel: Array<{ type: string; title: string }>;
  /** Provisional arrangements awaiting a Service decision (DEC-098, GitHub #19): shown, never presented as confirmed. */
  pending: string[];
  matches: boolean;
}
export const BRANCHES = {
  ALL: { label: "Whole Service", root: null },
  KMU: { label: "Kamfinsa Mobile Unit", root: "pos_mu_cmd" },
  ADMIN: { label: "DIG Administration — Technical Services and Training Wing", root: "pos_dig_adm" },
  OPS: { label: "DIG Operations", root: "pos_dig_ops" },
  TECH: { label: "Technical Services and System Administration", root: null },
} as const;
export type Branch = keyof typeof BRANCHES;
export interface OrganogramFilter { branch?: Branch; nature?: OfficeNature | ""; q?: string; vacant?: boolean }

interface Pos { id: string; title: string; position_type: string; org_unit_id: string; unit: string; section_class: "FUNCTIONAL" | "OPERATIONAL" | null; confirmation: string; name_confirmed: number }
interface Rel { subordinate_position_id: string; superior_position_id: string; relationship_type: string; confirmation: string }

async function visibleOffices(db: DB, actor: Actor, positions: Pos[], rels: Rel[]): Promise<Set<string> | null> {
  if (hasPermission(actor, "command.structure.view")) {
    const s = scopeFor(actor, "command.structure.view");
    if (s.national) return null;
    return new Set(positions.filter((p) => s.units.includes(p.org_unit_id)).map((p) => p.id));
  }
  const held = await officesHeld(db, actor);
  if (!held.length) return new Set();
  const up = new Map<string, string[]>(), down = new Map<string, string[]>();
  for (const r of rels) {
    (up.get(r.subordinate_position_id) ?? up.set(r.subordinate_position_id, []).get(r.subordinate_position_id)!).push(r.superior_position_id);
    (down.get(r.superior_position_id) ?? down.set(r.superior_position_id, []).get(r.superior_position_id)!).push(r.subordinate_position_id);
  }
  const out = new Set<string>();
  const walk = (start: string, edges: Map<string, string[]>) => {
    const stack = [start];
    while (stack.length) { const id = stack.pop()!; if (out.has(id) && id !== start) continue; out.add(id); stack.push(...(edges.get(id) ?? []).filter((x) => !out.has(x))); }
  };
  for (const h of held) { walk(h.positionId, up); walk(h.positionId, down); }
  return out;
}

export async function buildOrganogram(db: DB, actor: Actor, f: OrganogramFilter = {}) {
  const t = nowIso();
  const positions = await all<Pos>(db, `SELECT p.id, p.title, p.position_type, p.org_unit_id, o.name AS unit, o.section_class, p.confirmation, o.name_confirmed FROM command_positions p JOIN org_units o ON o.id = p.org_unit_id WHERE p.status = 'ACTIVE' ORDER BY p.title`);
  const rels = await all<Rel>(db, `SELECT subordinate_position_id, superior_position_id, relationship_type, confirmation FROM reporting_relationships WHERE ended_at IS NULL AND valid_from <= ? AND (valid_to IS NULL OR valid_to > ?)`, t, t);
  const visible = await visibleOffices(db, actor, positions, rels);
  const techAllowed = await canViewTechnicalStructure(db, actor);
  const technical = techAllowed && (f.branch ?? "ALL") !== "KMU" && f.branch !== "OPS" ? await technicalStructure(db, actor) : null;
  if (visible && !visible.size && techAllowed) {
    // A technical administrator: the Technical Services structure only — never the Operations Command chain.
    return { roots: [] as OrgNode[], total: 0, technicalAccounts: 0, recruits: [], scoped: true, technical, commandVisible: false };
  }
  if (visible && !visible.size) {
    await audit(db, { actorId: actor.userId, action: "organogram.view", outcome: "DENIED", category: "SECURITY", details: { reason: "no_structure_scope_or_office" } });
    throw forbidden("You are not authorised to view the organogram.");
  }
  const shown = positions.filter((p) => !visible || visible.has(p.id));
  const ids = new Set(shown.map((p) => p.id));
  const holders = await all<{ position_id: string; display_name: string; rank_code: string | null; service_number: string | null; acting: number }>(db,
    `SELECT a.position_id, u.display_name, pr.rank_code, pr.service_number, 0 AS acting FROM position_appointments a JOIN users u ON u.id = a.user_id LEFT JOIN personnel_records pr ON pr.id = u.personnel_id
      WHERE a.ended_at IS NULL AND a.valid_from <= ? AND (a.valid_to IS NULL OR a.valid_to > ?)
     UNION ALL
     SELECT x.position_id, u.display_name, pr.rank_code, pr.service_number, 1 FROM acting_appointments x JOIN users u ON u.id = x.acting_user_id LEFT JOIN personnel_records pr ON pr.id = u.personnel_id
      WHERE x.revoked_at IS NULL AND x.valid_from <= ? AND x.valid_to > ?`, t, t, t, t);
  const holderOf = new Map<string, OrgNode["holder"]>();
  for (const h of holders) if (!holderOf.has(h.position_id) || !h.acting) holderOf.set(h.position_id, { name: h.display_name, rank: h.rank_code, serviceNumber: h.service_number, acting: Boolean(h.acting) });

  const q = f.q?.trim().toLowerCase() ?? "";
  const nodes = new Map<string, OrgNode>();
  for (const p of shown) {
    const holder = holderOf.get(p.id) ?? null;
    const nature = natureOf(p.position_type);
    const matches = (!f.nature || f.nature === nature) && (!q || `${p.title} ${p.unit} ${holder?.name ?? ""}`.toLowerCase().includes(q)) && (!f.vacant || !holder);
    nodes.set(p.id, { id: p.id, title: p.title, type: p.position_type, typeLabel: POSITION_TYPES[p.position_type]?.label ?? p.position_type, nature, unitId: p.org_unit_id, unit: p.unit, sectionClass: p.section_class, holder, children: [], commonTo: [], parallel: [], matches,
      pending: [
        ...(p.confirmation === "PENDING_CONFIRMATION" ? ["Office arrangement pending Service confirmation"] : []),
        ...(Number(p.name_confirmed) === 0 ? ["Official unit name pending"] : []),
      ] });
  }
  const live = rels.filter((r) => ids.has(r.subordinate_position_id) && ids.has(r.superior_position_id));
  for (const r of live) {
    if (r.confirmation !== "PENDING_CONFIRMATION") continue;
    const n = nodes.get(r.subordinate_position_id)!;
    const label = `${r.relationship_type === "PRIMARY_COMMAND" ? "Superior" : "Line"} to ${nodes.get(r.superior_position_id)!.title} is provisional, pending Service confirmation`;
    if (!n.pending.includes(label)) n.pending.push(label);
  }
  const parentOf = new Map<string, string>();
  for (const r of live) if (r.relationship_type === "PRIMARY_COMMAND") parentOf.set(r.subordinate_position_id, r.superior_position_id);
  // Common offices: no primary command superior, several primary-reporting superiors sharing one primary superior.
  for (const n of nodes.values()) {
    if (parentOf.has(n.id)) continue;
    const sups = [...new Set(live.filter((r) => r.subordinate_position_id === n.id && r.relationship_type === "PRIMARY_REPORTING").map((r) => r.superior_position_id))];
    if (!sups.length) continue;
    const grand = new Set(sups.map((s) => parentOf.get(s)));
    if (sups.length > 1 && grand.size === 1 && [...grand][0]) { parentOf.set(n.id, [...grand][0]!); n.commonTo = sups.map((s) => nodes.get(s)!.title); }
    else parentOf.set(n.id, sups[0]);
  }
  for (const r of live) {
    if (r.relationship_type !== "PARALLEL_REPORTING" && r.relationship_type !== "ADMIN_COORDINATION") continue;
    const n = nodes.get(r.subordinate_position_id)!;
    if (n.commonTo.length && r.relationship_type === "ADMIN_COORDINATION") continue;
    n.parallel.push({ type: r.relationship_type, title: nodes.get(r.superior_position_id)!.title });
  }
  for (const [child, parent] of parentOf) nodes.get(parent)!.children.push(nodes.get(child)!);
  const order = (n: OrgNode) => (n.commonTo.length ? 1 : 0);
  for (const n of nodes.values()) n.children.sort((a, b) => order(a) - order(b) || a.title.localeCompare(b.title));

  const rootId = BRANCHES[f.branch ?? "ALL"]?.root;
  if (f.branch === "TECH") return { roots: [] as OrgNode[], total: 0, technicalAccounts: 0, recruits: [], scoped: Boolean(visible), technical, commandVisible: true };
  let roots = rootId ? (nodes.has(rootId) ? [nodes.get(rootId)!] : []) : [...nodes.values()].filter((n) => !parentOf.has(n.id));
  roots.sort((a, b) => (a.type === "IG" ? -1 : b.type === "IG" ? 1 : a.title.localeCompare(b.title)));
  // An office-holder's own view starts at the highest visible office of each line.
  if (visible && rootId && !roots.length) roots = [...nodes.values()].filter((n) => !parentOf.has(n.id));

  const technicalAccounts = Number((await one<{ c: number }>(db, `SELECT COUNT(DISTINCT user_id) AS c FROM role_assignments WHERE role_code IN ('SUPERADMIN','HQ_TECH_ADMIN') AND revoked_at IS NULL AND (valid_to IS NULL OR valid_to > ?)`, t.slice(0, 10)))?.c ?? 0);
  // Recruit counts accompany the Training Wing: shown when its offices are in view (national view, or the DIG Administration line).
  const trainingInView = !visible || shown.some((p) => p.position_type.startsWith("TRAINING") || p.position_type === "DIG_ADMINISTRATION");
  const recruits = trainingInView ? await recruitCounts(db) : [];
  const count = (n: OrgNode): number => 1 + n.children.reduce((s, c) => s + count(c), 0);
  return { roots, total: roots.reduce((s, r) => s + count(r), 0), technicalAccounts, recruits, scoped: Boolean(visible), technical, commandVisible: true };
}
