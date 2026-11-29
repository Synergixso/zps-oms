/**
 * Seed step 022 — Officer identity for every account; provisional structure marked pending (outstanding-issue
 * directive of 29 Nov 2026; DEC-096, DEC-098).
 *
 * 1. Identity. Every account signs in with its officer's service number (DEC-096). In a SYNTHETIC database each account
 *    still without a personnel record is linked to a new synthetic officer record (synthetic service number, "Demo"
 *    names) at the unit of its access. Real accounts are NEVER linked automatically: in a non-synthetic database an
 *    unlinked account stays unlinked and therefore cannot sign in until an administrator links it to the right
 *    officer — automatic matching could hand an account to the wrong person (account takeover).
 * 2. Pending confirmation (GitHub #19). The arrangements the Service has not confirmed work as configured but are marked
 *    provisional: the Training School names, the common Second-in-Command of the Training Schools and its lines, and the
 *    primary command line of each operational Section Commander. Nothing is invented in their place. Idempotent.
 */
import type { DB } from "./connection";
import { all, one, run } from "./connection";
import { nameKey } from "../domain/personnel";
import { audit } from "../domain/audit";

export const SCHOOL_PLACEHOLDERS: Array<[string, string]> = [
  ["org_hq_ts1", "Training School 1 — Official Name Pending"],
  ["org_hq_ts2", "Training School 2 — Official Name Pending"],
  ["org_hq_ts3", "Training School 3 — Official Name Pending"],
];
const OLD_SCHOOL_NAME = /^Training School [123] \(official name to be supplied\)$/;

export async function seedIdentity(db: DB) {
  const now = new Date().toISOString();
  // 1. Identity ------------------------------------------------------------------------------------------------------
  const unlinked = await all<{ id: string; username: string; unit: string | null; tenant: string | null }>(db,
    `SELECT u.id, u.username,
            (SELECT a.org_unit_id FROM role_assignments a WHERE a.user_id = u.id AND a.revoked_at IS NULL ORDER BY a.created_at, a.id LIMIT 1) AS unit,
            (SELECT o.tenant_id FROM role_assignments a JOIN org_units o ON o.id = a.org_unit_id WHERE a.user_id = u.id AND a.revoked_at IS NULL ORDER BY a.created_at, a.id LIMIT 1) AS tenant
       FROM users u WHERE u.personnel_id IS NULL AND u.synthetic = 1 ORDER BY u.id`);
  let n = Number((await one<{ n: number }>(db, "SELECT MAX(CAST(SUBSTRING(personnel_ref, 5) AS UNSIGNED)) AS n FROM personnel_records WHERE personnel_ref LIKE 'PER-%'"))?.n ?? 0);
  const SURNAMES = ["Banda", "Phiri", "Mulenga", "Tembo", "Zulu", "Ngoma", "Mwansa", "Chanda", "Daka", "Lungu"];
  let linked = 0;
  for (const u of unlinked) {
    const unit = u.unit ?? "org_hq";
    const tenant = u.tenant ?? (await one<{ t: string }>(db, "SELECT tenant_id AS t FROM org_units WHERE id = ?", unit))!.t;
    n++;
    const pid = `per_${String(n).padStart(4, "0")}`;
    const surname = SURNAMES[linked % SURNAMES.length];
    await run(db, `INSERT INTO personnel_records (id, tenant_id, personnel_ref, service_number, serial_number, surname, first_names, email, name_key, rank_code, home_unit_id, employment_status, disposition_status, verification_status, synthetic, created_by, created_at, updated_at)
                   VALUES (?,?,?,?,?,?,?,?,?, 'INSP', ?, 'SERVING', 'AVAILABLE_HOME', 'UNVERIFIED', 1, 'u_plat', ?, ?)`,
      pid, tenant, `PER-${String(n).padStart(6, "0")}`, `SYN-${String(700000 + n * 7).padStart(6, "0")}`, `SYN-S${String(n).padStart(5, "0")}`,
      surname, "Demo Officer", `${u.username}@zps-oms.invalid`, nameKey(surname, "Demo Officer"), unit, now, now);
    await run(db, "INSERT INTO personnel_memberships (id, personnel_id, org_unit_id, valid_from, reason, recorded_by, created_at) VALUES (?,?,?,?,?,?,?)", `pmb_${pid}`, pid, unit, now.slice(0, 10), "Synthetic baseline registration", "u_plat", now);
    await run(db, "INSERT INTO disposition_history (personnel_id, previous_status, new_status, reason, authorised_by, effective_date, created_at) VALUES (?,NULL,'AVAILABLE_HOME','Initial registration',?,?,?)", pid, "u_plat", now.slice(0, 10), now);
    await run(db, "UPDATE users SET personnel_id = ? WHERE id = ? AND personnel_id IS NULL", pid, u.id);
    linked++;
  }
  const stillUnlinked = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM users WHERE personnel_id IS NULL"))?.c ?? 0);

  // 2. Pending confirmation ------------------------------------------------------------------------------------------
  for (const [id, label] of SCHOOL_PLACEHOLDERS) {
    const u = await one<{ name: string }>(db, "SELECT name FROM org_units WHERE id = ?", id);
    if (!u) continue;
    // Only the placeholder is replaced: a name the Service has supplied (WF-03) is never overwritten.
    if (OLD_SCHOOL_NAME.test(u.name)) await run(db, "UPDATE org_units SET name = ?, name_confirmed = 0 WHERE id = ?", label, id);
    else if (/Official Name Pending/.test(u.name)) await run(db, "UPDATE org_units SET name_confirmed = 0 WHERE id = ?", id);
  }
  // The common Second-in-Command of the three schools (one office for all three, or one per school?) is unconfirmed.
  await run(db, "UPDATE command_positions SET confirmation = 'PENDING_CONFIRMATION' WHERE id = 'pos_tw_2ic'");
  await run(db, "UPDATE reporting_relationships SET confirmation = 'PENDING_CONFIRMATION' WHERE ended_at IS NULL AND (subordinate_position_id = 'pos_tw_2ic' OR superior_position_id = 'pos_tw_2ic')");
  // The superior of each operational Section Commander is unconfirmed (the Area Commander is provisional).
  await run(db, `UPDATE reporting_relationships r JOIN command_positions p ON p.id = r.subordinate_position_id
                    SET r.confirmation = 'PENDING_CONFIRMATION'
                  WHERE r.ended_at IS NULL AND p.position_type = 'SECTION_COMMANDER'`);
  await audit(db, { actorId: null, action: "system.seed", category: "CONFIG", details: {
    note: `Officer identity: ${linked} synthetic accounts linked to synthetic officer records; ${stillUnlinked} accounts unlinked (cannot sign in). Provisional arrangements marked pending confirmation (#19).`,
  } });
}
