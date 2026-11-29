/**
 * Seed step 023 — Placement of the Police Training Schools and College (owner instruction of 29 Nov 2026; DEC-105).
 * Migration 024 applies the same changes to existing databases; this step applies them to newly built ones.
 *
 * The instruction:
 *  - Lilayi Police College is under the control of Service Headquarters and is headed by a Commandant.
 *  - The School of Public Order Maintenance (SPOM) is a Police Training School under Kamfinsa Mobile Unit Division. The
 *    Division has three components: Central Administration, the School of Public Order Maintenance, and Operations
 *    (the Division's own combat / operations unit).
 *  - The Paramilitary Battalion has the same three components. Its Police Training School is Geoffrey Mukuma
 *    Paramilitary Training School, known as Sondela or "PABTA City".
 *
 * Not stated by the instruction, so NOT invented: which office each school head reports to (the existing lines to the
 * Deputy Director – Technical Services are kept and marked PENDING_CONFIRMATION), the head titles of SPOM and Sondela,
 * and which existing units (Companies, Detachments, Sections) belong to which component — nothing is moved into the
 * Central Administration or Operations components. Re-parenting end-dates the old reporting line; nothing is deleted.
 * Idempotent.
 */
import type { DB } from "./connection";
import { all, one, run } from "./connection";
import { rebuildClosure } from "../domain/org";
import { audit } from "../domain/audit";

export const PLACEMENT_REF = "OWNER-2026-11-29-DEC105";
const NOTE = "Owner instruction of 29 Nov 2026 (DEC-105).";

/** The components of Kamfinsa Mobile Unit Division and the Paramilitary Battalion (other than the schools). */
export const DIVISION_COMPONENTS: Array<{ id: string; code: string; name: string; short: string; parent: string }> = [
  { id: "org_mu_cadm", code: "DP-MU-CADM", name: "Central Administration, Kamfinsa Mobile Unit", short: "Central Administration", parent: "org_mu" },
  { id: "org_mu_ops", code: "DP-MU-OPS", name: "Operations, Kamfinsa Mobile Unit", short: "Operations", parent: "org_mu" },
  { id: "org_pmb_cadm", code: "DP-PMB-CADM", name: "Central Administration, Paramilitary Battalion", short: "Central Administration", parent: "org_pmb" },
  { id: "org_pmb_ops", code: "DP-PMB-OPS", name: "Operations, Paramilitary Battalion", short: "Operations", parent: "org_pmb" },
];

/** Where each school sits. */
export const SCHOOL_PLACEMENT: Array<{ unit: string; parent: string; type: string; branch: string; name: string; note: string }> = [
  { unit: "org_hq_ts1", parent: "org_hq", type: "HQ_OFFICE", branch: "HQ", name: "Lilayi Police College",
    note: `Police College under the control of Service Headquarters, headed by a Commandant. ${NOTE}` },
  { unit: "org_hq_ts2", parent: "org_mu", type: "DEPARTMENT", branch: "FORMATION", name: "School of Public Order Maintenance (SPOM)",
    note: `Police Training School; one of the three components of Kamfinsa Mobile Unit Division (Central Administration, SPOM, Operations). ${NOTE}` },
  { unit: "org_hq_ts3", parent: "org_pmb", type: "DEPARTMENT", branch: "FORMATION", name: "Geoffrey Mukuma Paramilitary Training School (Sondela)",
    note: `Police Training School of the Paramilitary Battalion, also known as Sondela or "PABTA City"; one of the Battalion's three components (Central Administration, the School, Operations). ${NOTE}` },
];

/** Tables whose tenant follows the unit a row belongs to (same list as the tenant move in domain/tenants). */
const TENANT_TABLES: Array<[string, string]> = [
  ["personnel_records", "home_unit_id"], ["operational_areas", "responsible_unit_id"], ["manpower_requests", "requesting_unit_id"],
  ["manpower_contributions", "contributing_unit_id"], ["personnel_assignments", "responsible_unit_id"], ["vehicles", "custody_org_id"],
  ["assets", "custody_org_id"], ["admin_requests", "origin_org_id"], ["maintenance_requests", "org_unit_id"],
];

export async function seedTrainingPlacement(db: DB) {
  if (!await one(db, "SELECT id FROM org_units WHERE id = 'org_hq_ts1'")) return;
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const tenantOf = async (id: string) => (await one<{ t: string }>(db, "SELECT tenant_id AS t FROM org_units WHERE id = ?", id))?.t;
  const parentOf = async (id: string) => (await one<{ p: string }>(db, "SELECT parent_id AS p FROM org_relationships WHERE child_id = ? AND effective_to IS NULL", id))?.p;
  const reparent = async (id: string, parent: string) => {
    if (await parentOf(id) === parent) return;
    await run(db, "UPDATE org_relationships SET effective_to = ? WHERE child_id = ? AND effective_to IS NULL", today, id);
    await run(db, "INSERT INTO org_relationships (id, child_id, parent_id, relationship, effective_from, approval_ref, created_at) VALUES (?,?,?, 'REPORTS_TO', ?,?,?)",
      `rel_dec105_${id.replace(/^org_/, "")}`.slice(0, 40), id, parent, today, PLACEMENT_REF, now);
  };

  // 1. Division names: SPOM is a component of the Division, no longer part of its name.
  await run(db, "UPDATE org_units SET name = 'Kamfinsa Mobile Unit Division', short_name = COALESCE(short_name, 'Kamfinsa Mobile Unit') WHERE id = 'org_mu' AND name = 'Mobile Unit Division / SPOM, Kamfinsa'");
  await run(db, "UPDATE tenants SET name = 'Kamfinsa Mobile Unit Division' WHERE id = 't_mu' AND name = 'Mobile Unit Division / SPOM, Kamfinsa'");

  // 2. Central Administration and Operations components.
  for (const c of DIVISION_COMPONENTS) {
    const tenant = await tenantOf(c.parent);
    if (!tenant) continue;
    if (await one(db, "SELECT id FROM org_units WHERE id = ?", c.id)) {
      await run(db, "UPDATE org_units SET name = ?, short_name = ?, synthetic = 0, name_confirmed = 1, validation_note = ? WHERE id = ?",
        c.name, c.short, `Component of the Division. ${NOTE}`, c.id);
    } else {
      await run(db, `INSERT INTO org_units (id, tenant_id, code, name, short_name, unit_type, branch, status, effective_from, approval_ref, validation_note, synthetic, name_confirmed, created_at)
                     VALUES (?,?,?,?,?, 'DEPARTMENT', 'FORMATION', 'ACTIVE', ?,?,?, 0, 1, ?)`, c.id, tenant, c.code, c.name, c.short, today, PLACEMENT_REF, `Component of the Division. ${NOTE}`, now);
    }
    await reparent(c.id, c.parent);
  }

  // 3. The schools.
  for (const s of SCHOOL_PLACEMENT) {
    const tenant = await tenantOf(s.parent);
    if (!tenant || !await one(db, "SELECT id FROM org_units WHERE id = ?", s.unit)) continue;
    await reparent(s.unit, s.parent);
    await run(db, "UPDATE org_units SET name = ?, unit_type = ?, branch = ?, tenant_id = ?, name_confirmed = 1, validation_note = ? WHERE id = ?",
      s.name, s.type, s.branch, tenant, s.note, s.unit);
    for (const [table, col] of TENANT_TABLES) await run(db, `UPDATE ${table} SET tenant_id = ? WHERE ${col} = ?`, tenant, s.unit);
  }
  await run(db, "UPDATE command_positions SET title = 'Commanding Officer, Geoffrey Mukuma Paramilitary Training School (Sondela)' WHERE id = 'pos_ts3_co'");
  await run(db, "UPDATE users SET position_title = 'Commanding Officer, Geoffrey Mukuma Paramilitary Training School (Sondela)' WHERE position_title = 'Commanding Officer, Geofrey Mukuma Paramilitary Training School (Sondela)'");
  // Lilayi is headed by a Commandant.
  await run(db, "UPDATE command_positions SET title = 'Commandant, Lilayi Police College' WHERE id = 'pos_ts1_co'");
  await run(db, "UPDATE users SET position_title = 'Commandant, Lilayi Police College' WHERE position_title = 'Commanding Officer, Lilayi Police College'");
  // The superior of each school head is not stated: the existing lines work as configured but are provisional.
  await run(db, "UPDATE reporting_relationships SET confirmation = 'PENDING_CONFIRMATION' WHERE ended_at IS NULL AND subordinate_position_id IN ('pos_ts1_co','pos_ts2_co','pos_ts3_co')");

  // 4. Training institutions follow the official names and link to the school units.
  await run(db, "UPDATE training_institutions SET name = 'Lilayi Police College', kind = 'COLLEGE', org_unit_id = 'org_hq_ts1' WHERE id = 'tin_lilayi'");
  await run(db, "UPDATE training_institutions SET name = 'School of Public Order Maintenance (SPOM)', kind = 'SCHOOL', org_unit_id = 'org_hq_ts2' WHERE id = 'tin_spom'");
  if (!await one(db, "SELECT id FROM training_institutions WHERE id = 'tin_sondela'")) {
    await run(db, "INSERT INTO training_institutions (id, code, name, kind, org_unit_id, created_at) VALUES ('tin_sondela', 'TI-SONDELA', 'Geoffrey Mukuma Paramilitary Training School (Sondela)', 'SCHOOL', 'org_hq_ts3', ?)", now);
  }

  await rebuildClosure(db);
  const placed = await all<{ id: string; parent: string }>(db, "SELECT child_id AS id, parent_id AS parent FROM org_relationships WHERE effective_to IS NULL AND child_id IN ('org_hq_ts1','org_hq_ts2','org_hq_ts3')");
  await audit(db, { actorId: null, action: "system.seed", category: "CONFIG", details: { note: "Training Schools and College placed (DEC-105)", placed } });
}
