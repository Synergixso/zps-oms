/**
 * Official General Duties structure (DEC-113): the Police District Commands of the ten Provincial Divisions, with
 * their published grade and commanding appointment, from the Zambia Police Service website (Police Divisions (10
 * Provinces) page, read 30 Nov 2026). Institutional reference data, not personnel data.
 *
 * Reference sync, run at every start in every environment, idempotent and insert-only for anything not synthetic:
 *  - a district already present under its Division (matched by name) is never duplicated. A synthetic placeholder
 *    (e.g. "Kitwe District Command (synthetic)") takes the official name; an official record is never renamed;
 *  - the grade, commanding appointment and source are filled only where empty;
 *  - a Division missing from the database (for example, a production database before its structure is loaded) is
 *    skipped, never created here.
 * Police Stations and Posts are not published per district on the pages read, so none are created.
 *
 * Discrepancies recorded for administrative verification (docs/workflows/OFFICIAL_STRUCTURE.md):
 *  - Central Division's Grade A district is "Kabwe Central District" in the divisional description and "Kabwe" in the
 *    Police Locator; the divisional description is used.
 *  - TAZARA Division publishes three Grade C Police Districts (Lwitikila, Mpanda, Muchinga). They belong to a
 *    specialised formation, outside the General Duties hierarchy, and are not created by this sync.
 */
import { all, one, run, type DB } from "./connection";
import { audit } from "../domain/audit";
import { rebuildClosure } from "../domain/org";

export const OFFICIAL_SOURCE = "zambiapolice.gov.zm, Police Divisions (10 Provinces), read 30 Nov 2026";
const APPOINTMENT = { A: "Officer Commanding (Assistant Commissioner of Police)", B: "Officer Commanding (Senior Superintendent)" } as const;

/** Division code → its published Police Districts, in the order published, with their grade. */
export const OFFICIAL_DISTRICTS: Array<{ division: string; districts: Array<[name: string, grade: "A" | "B"]> }> = [
  { division: "PD-LSK", districts: [["Lusaka", "A"], ["Kafue", "A"], ["Chilanga", "B"], ["Chongwe", "B"]] },
  { division: "PD-CB", districts: [["Ndola", "A"], ["Kitwe", "A"], ["Chingola", "A"], ["Mufulira", "B"], ["Luanshya", "B"], ["Chililabombwe", "B"]] },
  { division: "PD-CEN", districts: [["Kabwe Central", "A"], ["Serenje", "B"], ["Kapiri Mposhi", "B"], ["Mumbwa", "B"]] },
  { division: "PD-STH", districts: [["Choma", "A"], ["Livingstone", "A"], ["Monze", "B"], ["Mazabuka", "B"]] },
  { division: "PD-EST", districts: [["Chipata", "A"], ["Lundazi", "B"], ["Petauke", "B"]] },
  { division: "PD-NTH", districts: [["Kasama", "A"], ["Luwingu", "B"], ["Mbala", "B"]] },
  { division: "PD-LUA", districts: [["Mansa", "A"], ["Samfya", "B"], ["Nchelenge", "B"]] },
  { division: "PD-WST", districts: [["Mongu", "A"], ["Kaoma", "B"], ["Sesheke", "B"]] },
  { division: "PD-NW", districts: [["Solwezi", "A"], ["Mwinilunga", "B"], ["Zambezi", "B"]] },
  { division: "PD-MUC", districts: [["Chinsali", "A"], ["Nakonde", "A"], ["Mpika", "B"]] },
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

export async function syncOfficialStructure(db: DB) {
  const report = { created: [] as string[], renamed: [] as string[], graded: [] as string[], skippedDivisions: [] as string[] };
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  for (const d of OFFICIAL_DISTRICTS) {
    const div = await one<{ id: string; tenant_id: string }>(db, "SELECT id, tenant_id FROM org_units WHERE code = ? AND unit_type = 'PROVINCIAL_DIVISION'", d.division);
    if (!div) { report.skippedDivisions.push(d.division); continue; }
    const existing = await all<{ id: string; name: string; synthetic: number; grade: string | null }>(db,
      `SELECT u.id, u.name, u.synthetic, u.grade FROM org_units u JOIN org_relationships r ON r.child_id = u.id AND r.effective_to IS NULL AND r.parent_id = ?
        WHERE u.unit_type = 'DISTRICT'`, div.id);
    for (const [base, grade] of d.districts) {
      const official = `${base} Police District`;
      const match = existing.find((u) => u.name.toLowerCase() === official.toLowerCase())
        ?? existing.find((u) => u.name.toLowerCase().startsWith(base.split(" ")[0].toLowerCase()) && (u.synthetic === 1 || /\(synthetic\)/i.test(u.name)));
      if (match) {
        if (match.name !== official && (match.synthetic === 1 || /\(synthetic\)/i.test(match.name))) {
          await run(db, "UPDATE org_units SET name = ?, short_name = ?, synthetic = 0, name_confirmed = 1 WHERE id = ?", official, base, match.id);
          report.renamed.push(`${match.name} → ${official}`);
        }
        const r = await run(db, "UPDATE org_units SET grade = COALESCE(grade, ?), command_appointment = COALESCE(command_appointment, ?), official_source = COALESCE(official_source, ?) WHERE id = ? AND (grade IS NULL OR command_appointment IS NULL OR official_source IS NULL)",
          grade, APPOINTMENT[grade], OFFICIAL_SOURCE, match.id);
        if (r.changes) report.graded.push(official);
        continue;
      }
      const suffix = d.division.replace(/^PD-/, "");
      let id = `org_${suffix.toLowerCase()}_${slug(base)}`.slice(0, 40);
      if (await one(db, "SELECT id FROM org_units WHERE id = ?", id)) id = `${id.slice(0, 34)}_dist`;
      const code = `DC-${suffix}-${base.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 14)}`;
      await run(db, `INSERT INTO org_units (id, tenant_id, code, name, short_name, unit_type, branch, status, effective_from, approval_ref, validation_note, synthetic, name_confirmed, grade, command_appointment, official_source, created_at)
                     VALUES (?,?,?,?,?, 'DISTRICT', 'TERRITORIAL', 'ACTIVE', ?, ?, ?, 0, 1, ?, ?, ?, ?)`,
        id, div.tenant_id, code, official, base, today, "Official structure (DEC-113)", `Published General Duties district (Grade ${grade}). Stations not yet recorded.`, grade, APPOINTMENT[grade], OFFICIAL_SOURCE, now);
      await run(db, "INSERT INTO org_relationships (id, child_id, parent_id, relationship, effective_from, approval_ref, created_at) VALUES (?,?,?, 'REPORTS_TO', ?, ?, ?)",
        `rel_off_${id.replace(/^org_/, "")}`.slice(0, 40), id, div.id, today, "Official structure (DEC-113)", now);
      report.created.push(official);
    }
  }
  if (report.created.length || report.renamed.length) await rebuildClosure(db);
  if (report.created.length || report.renamed.length || report.graded.length) {
    await audit(db, { actorId: null, action: "system.org.official_structure", category: "CONFIG", details: { source: OFFICIAL_SOURCE, ...report } });
  }
  return report;
}
