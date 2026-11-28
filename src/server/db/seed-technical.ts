/**
 * Seed step 021 — Technical Services and System Administration structure (clarification of 28 Nov 2026; DEC-094).
 *
 * A FUNCTIONAL technical reporting model under the Director – Technical Services, populated only where a synthetic
 * technical account already exists (Headquarters, Copperbelt Division, Kamfinsa Mobile Unit, Kitwe District, Kitwe
 * Central Station). Post titles are not confirmed Police appointments: every post is PENDING_CONFIRMATION. Each holder
 * is a Police officer: its account is linked to a synthetic officer record (service number, rank). Idempotent.
 */
import type { DB } from "./connection";
import { all, one, run } from "./connection";
import { nameKey } from "../domain/personnel";
import { audit } from "../domain/audit";

/** [id, title, unit, level, reports to post (null = the Director – Technical Services), holders, rank] */
export const TECH_POSTS: Array<[string, string, string, string, string | null, string[], string]> = [
  ["tp_hq_platform", "Platform Administrator (Superadmin) – Headquarters", "org_hq", "HQ", null, ["u_plat", "u_org"], "SP"],
  ["tp_hq_sysadmin", "System Administrator – Headquarters", "org_hq", "HQ", null, ["u_sec"], "ASP"],
  ["tp_cb_sysadmin", "System Administrator – Copperbelt Division", "org_cb", "DIVISION", "tp_hq_sysadmin", ["u_cb_tech"], "CI"],
  ["tp_mu_sysadmin", "System Administrator – Kamfinsa Mobile Unit", "org_mu", "FORMATION", "tp_hq_sysadmin", ["u_mu_tech"], "CI"],
  ["tp_kit_sysadmin", "System Administrator – Kitwe District Command", "org_cb_kitwe", "DISTRICT", "tp_cb_sysadmin", ["u_kit_tech"], "INSP"],
  ["tp_kitc_sysadmin", "System Administrator – Kitwe Central Police Station", "org_cb_kitwe_central", "STATION", "tp_kit_sysadmin", ["u_kitc_tech"], "SGT"],
];

export async function seedTechnical(db: DB) {
  if (!await one(db, "SELECT id FROM command_positions WHERE id = 'pos_dir_ts'")) return;
  const t0 = "2025-01-01T08:00:00.000Z", now = new Date().toISOString();
  let n = Number((await one<{ n: number }>(db, "SELECT MAX(CAST(SUBSTRING(personnel_ref, 5) AS UNSIGNED)) AS n FROM personnel_records WHERE personnel_ref LIKE 'PER-%'"))?.n ?? 0);
  const SURNAMES = ["Chomba", "Kalunga", "Mukuka", "Sinkala", "Lubinda", "Mwale", "Kabaso"];
  let k = 0;
  for (const [id, title, unitId, level, parent, holders, rank] of TECH_POSTS) {
    if (!await one(db, "SELECT id FROM org_units WHERE id = ?", unitId)) continue;
    if (!await one(db, "SELECT id FROM technical_posts WHERE id = ?", id)) {
      await run(db, "INSERT INTO technical_posts (id, title, org_unit_id, level, reports_to_post_id, reports_to_office_id, confirmation, created_at) VALUES (?,?,?,?,?,?, 'PENDING_CONFIRMATION', ?)",
        id, title, unitId, level, parent, parent ? null : "pos_dir_ts", now);
    }
    for (const userId of holders) {
      const u = await one<{ personnel_id: string | null; username: string }>(db, "SELECT personnel_id, username FROM users WHERE id = ?", userId);
      if (!u) continue;
      if (!await one(db, "SELECT id FROM technical_post_holders WHERE post_id = ? AND user_id = ? AND ended_at IS NULL", id, userId)) {
        await run(db, "INSERT INTO technical_post_holders (id, post_id, user_id, valid_from, authorising_ref, created_at) VALUES (?,?,?,?, 'SYN-TECH-APPT', ?)", `tph_${id}_${userId}`.slice(0, 40), id, userId, t0, now);
      }
      // Police identity: technical administrators are Police officers (synthetic officer record, never a real one).
      if (!u.personnel_id) {
        n++;
        const pid = `per_${String(n).padStart(4, "0")}`;
        const tenant = (await one<{ tenant_id: string }>(db, "SELECT tenant_id FROM org_units WHERE id = ?", unitId))!.tenant_id;
        const surname = SURNAMES[k++ % SURNAMES.length];
        await run(db, `INSERT INTO personnel_records (id, tenant_id, personnel_ref, service_number, serial_number, surname, first_names, email, name_key, rank_code, home_unit_id, employment_status, disposition_status, verification_status, synthetic, created_by, created_at, updated_at)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?, 'SERVING', 'AVAILABLE_HOME', 'UNVERIFIED', 1, 'u_plat', ?, ?)`,
          pid, tenant, `PER-${String(n).padStart(6, "0")}`, `SYN-${String(600000 + n * 7).padStart(6, "0")}`, `SYN-S${String(n).padStart(5, "0")}`, surname, "Demo Technical", `${u.username}@zps-oms.invalid`,
          nameKey(surname, "Demo Technical"), rank, unitId, now, now);
        await run(db, "INSERT INTO personnel_memberships (id, personnel_id, org_unit_id, valid_from, reason, recorded_by, created_at) VALUES (?,?,?,?,?,?,?)", `pmb_${pid}`, pid, unitId, now.slice(0, 10), "Synthetic baseline registration", "u_plat", now);
        await run(db, "INSERT INTO disposition_history (personnel_id, previous_status, new_status, reason, authorised_by, effective_date, created_at) VALUES (?,NULL,'AVAILABLE_HOME','Initial registration',?,?,?)", pid, "u_plat", now.slice(0, 10), now);
        await run(db, "UPDATE users SET personnel_id = ? WHERE id = ?", pid, userId);
      }
    }
  }
  const posts = await all(db, "SELECT id FROM technical_posts");
  await audit(db, { actorId: null, action: "system.seed", category: "CONFIG", details: { note: `Technical Services administration structure: ${posts.length} technical posts (pending institutional confirmation)` } });
}
