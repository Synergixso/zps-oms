/**
 * Beta environment reset and fresh account provisioning (owner directive of 29 Nov 2026; DEC-100).
 *
 * Runs only against a verified SYNTHETIC beta database (every account and personnel record synthetic, never production;
 * the CLI in scripts/beta-reset.mts adds the database-name and confirmation checks). It never drops a table, migration,
 * organisational unit, office, rank, role, permission, policy or audit event.
 *
 * Removal of the existing accounts:
 *  - sessions, notification preferences and notifications, personal tasks, saved reports, schedules and deliveries,
 *    MFA material and credentials are deleted;
 *  - role assignments, delegations, office appointments, acting appointments and technical posts are ENDED with the
 *    reset as reason (kept as access history, never active);
 *  - an account no record refers to is deleted; an account that audit or workflow history refers to is kept only as a
 *    non-login historical actor reference: status REMOVED, no credential, no personnel link, label `removed.<id>`;
 *  - the synthetic officer records created only to carry an account identity (nothing but their own registration rows
 *    refers to them) are deleted; synthetic register records used elsewhere stay as unlinked register entries.
 *
 * Fresh provisioning (all synthetic, beta-only identifiers in the reserved SYN-9xxxxx block):
 *  - the primary platform owner, if there is none (owner.bootstrapOwner);
 *  - one officer for EVERY active command office, with the office's mapped role (or the role its previous holder used
 *    there), so every Company, Section, Detachment, Training School and executive office is separately testable;
 *  - one System Administrator for every Technical Services post; missing posts are added for every Provincial Division,
 *    Formation, District Command and Police Station (titles proposed, PENDING_CONFIRMATION, decision C of #19);
 *  - role-only accounts so that every login-eligible role has an account at every Province and District.
 * Each account gets a unique random temporary password (scrypt-hashed, change at first sign-in), returned to the caller
 * for the private, git-ignored credential manifest only. Recruits never receive accounts.
 */
import type { DB } from "./connection";
import { all, one, run } from "./connection";
import { audit } from "../domain/audit";
import { hashPassword } from "../domain/auth";
import { ROLE_BY_CODE, type RoleCode } from "../domain/catalogue";
import { OWNER_ID, bootstrapOwner, strongPassword } from "../domain/owner";
import { nameKey } from "../domain/personnel";
import { isProduction } from "../lib/environment";

export const RESET_REASON = "Beta environment reset (DEC-100)";
export const BETA_AUTH_REF = "SYN-BETA-RESET";

export interface BetaAccount {
  id: string; username: string; login: string; displayName: string; rank: string | null; category: string | null;
  roles: Array<{ role: RoleCode; unit: string }>; office: string | null; officeTitle: string | null; techPost: string | null;
  unit: string; reportsTo: string | null; password: string; kind: "OWNER" | "OFFICE" | "TECHNICAL" | "ROLE";
}
export interface ResetReport {
  removedAccounts: number; deletedAccounts: number; historicalReferences: number; sessionsEnded: number;
  deletedPersonnel: number; unlinkedPersonnel: number; createdPosts: string[]; accounts: BetaAccount[]; ownerCreated: boolean;
}

/** Ranks used for synthetic office holders (synthetic test data, not a statement of the Service's establishment). */
const RANK_FOR_OFFICE: Record<string, string> = {
  IG: "CP", DIG_OPERATIONS: "CP", DIG_ADMINISTRATION: "CP", DIG_SPECIAL_DUTIES: "CP", COMMISSIONER_OPS: "CP", COMMISSIONER_ADMIN: "CP",
  DEPUTY_COMMISSIONER_OPS: "SACP", DEPUTY_COMMISSIONER_ADMIN: "SACP", DIRECTOR_TECHNICAL_SERVICES: "SACP", DEPUTY_DIRECTOR_TECHNICAL_SERVICES: "ACP",
  DIVISIONAL_COMMANDER: "CP", DEPUTY_DIVISION_COMMANDER: "SACP", STAFF_I: "SSP", STAFF_II: "SP", FORMATION_STAFF_ADMIN: "ASP",
  COMPANY_COMMANDER: "SP", DEPUTY_COMPANY_COMMANDER: "ASP", COMPANY_ADMINISTRATOR: "INSP", AREA_COMMANDER: "SP", DETACHMENT_COMMANDER: "CI",
  SECTION_PLATOON_COMMANDER: "CI", SECTION_COMMANDER: "CI", INSPECTOR: "INSP", SERGEANT: "SGT", CONSTABLE: "PC",
  HEAD_OF_SECTION: "SP", DEPUTY_HEAD_OF_SECTION: "ASP", SECTION_ADMINISTRATOR: "SI",
  OC_DISTRICT: "SSP", DEPUTY_OC_DISTRICT: "SP", OPS_OFFICER_DISTRICT: "SP", OIC_STATION: "CI", STATION_INSPECTOR: "INSP", STATION_ADMINISTRATOR: "SI",
  TRAINING_SCHOOL_CO: "SSP", TRAINING_SCHOOLS_2IC: "SP", TRAINING_OFFICER: "SI", DEPUTY_TRAINING_OFFICER: "INSP", TRAINING_STAFF_OPS: "ASP", DEPUTY_TRAINING_STAFF_OPS: "INSP",
};
const RANK_FOR_ROLE: Partial<Record<RoleCode, string>> = {
  FORMATION_COMMANDING_OFFICER: "CP", DIVISION_STAFF_I: "SSP", DIVISION_STAFF_II: "SP", OC_DISTRICT: "SSP", OPS_OFFICER_DISTRICT: "SP",
  DEPUTY_OPS_OFFICER_DISTRICT: "INSP", OIC_STATION_GD: "CI", STATION_INSPECTOR_GD: "INSP", STATION_ADMIN_STORES: "SI", STORES_OFFICER_DISTRICT: "INSP",
  QM_STORES_OFFICER: "INSP", PRINCIPAL_ARMOURER: "INSP", MTO_OIC: "INSP", FORMATION_OPS_STAFF_ADMIN: "ASP",
  NATIONAL_INTEL_OFFICER: "SP", DIVISION_INTEL_OFFICER: "INSP", DISTRICT_INTEL_OFFICER: "INSP", INTEL_OFFICER: "SGT",
};
const TECH_ROLE: Record<string, RoleCode> = { HQ: "HQ_TECH_ADMIN", DIVISION: "UNIT_TECH_ADMIN", FORMATION: "UNIT_TECH_ADMIN", DISTRICT: "DISTRICT_TECH_ADMIN", STATION: "STATION_TECH_ADMIN" };
const TECH_RANK: Record<string, string> = { HQ: "ASP", DIVISION: "CI", FORMATION: "CI", DISTRICT: "INSP", STATION: "SGT" };

const SURNAMES = ["Banda", "Phiri", "Mulenga", "Tembo", "Zulu", "Ngoma", "Mwansa", "Chanda", "Daka", "Lungu", "Mumba", "Bwalya", "Kunda", "Sakala", "Mutale", "Nyirenda", "Kabwe", "Musonda", "Simukonda", "Chileshe"];
const GIVEN = ["Beta", "Test", "Trial", "Pilot", "Sample"];

/** The account-related tables whose rows belong to an account and are deleted with it. */
const PERSONAL_TABLES: Array<[table: string, column: string]> = [
  ["sessions", "user_id"], ["notification_preferences", "user_id"], ["notifications", "user_id"], ["administrative_tasks", "user_id"],
  ["report_deliveries", "user_id"], ["report_schedules", "user_id"], ["saved_reports", "user_id"],
];

async function fkReferences(db: DB, table: "users" | "personnel_records") {
  return all<{ t: string; c: string }>(db, `SELECT table_name AS t, column_name AS c FROM information_schema.key_column_usage
     WHERE table_schema = DATABASE() AND referenced_table_name = ? AND referenced_column_name = 'id'`, table);
}

async function referenced(db: DB, refs: Array<{ t: string; c: string }>, id: string, skip: (t: string, c: string) => boolean) {
  for (const r of refs) {
    if (skip(r.t, r.c)) continue;
    if (await one(db, `SELECT 1 AS x FROM \`${r.t}\` WHERE \`${r.c}\` = ? LIMIT 1`, id)) return true;
  }
  return false;
}

/** Throws unless every account and personnel record is synthetic and the environment is not production. */
export async function assertSyntheticBeta(db: DB) {
  if (isProduction()) throw new Error("The beta reset never runs in production.");
  const realUsers = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM users WHERE synthetic = 0"))?.c ?? 0);
  const realPersonnel = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM personnel_records WHERE synthetic = 0"))?.c ?? 0);
  if (realUsers || realPersonnel) throw new Error(`Refused: the database holds non-synthetic records (${realUsers} accounts, ${realPersonnel} personnel). A beta reset never touches real data.`);
}

export async function resetBetaEnvironment(db: DB, opts: { ownerLogin: string }): Promise<ResetReport> {
  await assertSyntheticBeta(db);
  const t = new Date().toISOString();
  const report: ResetReport = { removedAccounts: 0, deletedAccounts: 0, historicalReferences: 0, sessionsEnded: 0, deletedPersonnel: 0, unlinkedPersonnel: 0, createdPosts: [], accounts: [], ownerCreated: false };

  // Precedent: the role each office's previous holder used at the office's unit (captured before access is ended).
  const precedent = new Map<string, RoleCode>();
  for (const r of await all<{ position_type: string; role_code: string }>(db, `SELECT p.position_type, a.role_code FROM position_appointments pa
      JOIN command_positions p ON p.id = pa.position_id JOIN role_assignments a ON a.user_id = pa.user_id AND a.org_unit_id = p.org_unit_id AND a.revoked_at IS NULL
     WHERE pa.ended_at IS NULL ORDER BY pa.created_at`)) if (ROLE_BY_CODE[r.role_code as RoleCode] && !precedent.has(r.position_type)) precedent.set(r.position_type, r.role_code as RoleCode);

  // 1. Remove every existing account except the protected owner ------------------------------------------------------
  const old = await all<{ id: string; personnel_id: string | null }>(db, "SELECT id, personnel_id FROM users WHERE is_platform_owner = 0 AND status <> 'REMOVED'");
  const oldIds = old.map((u) => u.id);
  report.removedAccounts = old.length;
  if (oldIds.length) {
    const inList = oldIds.map(() => "?").join(",");
    report.sessionsEnded = (await run(db, `DELETE FROM sessions WHERE user_id IN (${inList})`, ...oldIds)).changes;
    // Notification events of removed accounts carry their contact addresses: delete attempts, deliveries and events (DEC-107).
    const oldPersonnel = old.map((u) => u.personnel_id).filter((p): p is string => Boolean(p));
    const pList = oldPersonnel.length ? oldPersonnel.map(() => "?").join(",") : "NULL";
    const events = `SELECT id FROM notification_events WHERE user_id IN (${inList}) OR personnel_id IN (${pList})`;
    await run(db, `DELETE FROM notification_delivery_attempts WHERE delivery_id IN (SELECT id FROM notification_deliveries WHERE event_id IN (${events}))`, ...oldIds, ...oldPersonnel);
    await run(db, `DELETE FROM notification_deliveries WHERE event_id IN (${events})`, ...oldIds, ...oldPersonnel);
    await run(db, `DELETE FROM notification_events WHERE user_id IN (${inList}) OR personnel_id IN (${pList})`, ...oldIds, ...oldPersonnel);
    for (const [table, col] of PERSONAL_TABLES) await run(db, `DELETE FROM \`${table}\` WHERE \`${col}\` IN (${inList})`, ...oldIds);
    await run(db, `UPDATE role_assignments SET revoked_at = ?, revoke_reason = ? WHERE user_id IN (${inList}) AND revoked_at IS NULL`, t, RESET_REASON, ...oldIds);
    await run(db, `UPDATE delegations SET revoked_at = ? WHERE user_id IN (${inList}) AND revoked_at IS NULL`, t, ...oldIds);
    await run(db, `UPDATE position_appointments SET ended_at = ?, end_reason = ?, valid_to = COALESCE(valid_to, ?) WHERE user_id IN (${inList}) AND ended_at IS NULL`, t, RESET_REASON, t, ...oldIds);
    await run(db, `UPDATE acting_appointments SET revoked_at = ? WHERE (acting_user_id IN (${inList}) OR original_user_id IN (${inList})) AND revoked_at IS NULL`, t, ...oldIds, ...oldIds);
    await run(db, `UPDATE technical_post_holders SET ended_at = ?, end_reason = ?, valid_to = COALESCE(valid_to, ?) WHERE user_id IN (${inList}) AND ended_at IS NULL`, t, RESET_REASON, t, ...oldIds);
    await run(db, `UPDATE users SET password_hash = NULL, mfa_enabled = 0, mfa_secret = NULL, must_change_password = 0, failed_logins = 0, locked_until = NULL, personnel_id = NULL WHERE id IN (${inList})`, ...oldIds);
    const userRefs = await fkReferences(db, "users");
    for (const u of old) {
      if (await referenced(db, userRefs, u.id, () => false)) {
        await run(db, "UPDATE users SET status = 'REMOVED', status_reason = ?, removed_at = ?, username = ? WHERE id = ?", RESET_REASON, t, `removed.${u.id}`.slice(0, 80), u.id);
        report.historicalReferences++;
      } else {
        await run(db, "DELETE FROM users WHERE id = ?", u.id);
        report.deletedAccounts++;
      }
    }
    // Synthetic officer records that existed only to carry an account identity.
    const perRefs = await fkReferences(db, "personnel_records");
    const own = new Set(["personnel_memberships", "personnel_formation_memberships", "disposition_history", "personnel_history", "service_number_history"]);
    for (const u of old) {
      if (!u.personnel_id) continue;
      if (await referenced(db, perRefs, u.personnel_id, (tb) => own.has(tb))) { report.unlinkedPersonnel++; continue; }
      for (const tb of own) await run(db, `DELETE FROM \`${tb}\` WHERE personnel_id = ?`, u.personnel_id);
      await run(db, "DELETE FROM personnel_records WHERE id = ? AND synthetic = 1", u.personnel_id);
      report.deletedPersonnel++;
    }
  }
  await audit(db, { actorId: null, action: "beta.reset.accounts_removed", category: "SECURITY", details: { removed: report.removedAccounts, deleted: report.deletedAccounts,
    historicalReferences: report.historicalReferences, sessionsEnded: report.sessionsEnded, deletedPersonnel: report.deletedPersonnel, unlinkedPersonnel: report.unlinkedPersonnel, reason: RESET_REASON } });

  // 2. The protected platform owner -------------------------------------------------------------------------------
  const owner = await bootstrapOwner(db, opts.ownerLogin);
  report.ownerCreated = owner.created;
  if (owner.password) {
    report.accounts.push({ id: OWNER_ID, username: owner.login, login: owner.login, displayName: "Platform Owner (Synergix Solutions)", rank: null, category: null,
      roles: [{ role: "SUPERADMIN", unit: "org_hq" }], office: null, officeTitle: "Primary platform owner (not a Police appointment)", techPost: null, unit: "org_hq", reportsTo: null, password: owner.password, kind: "OWNER" });
  }
  // The platform owner is not part of the Technical Services structure: the former platform-administrator post closes.
  await run(db, "UPDATE technical_posts SET status = 'INACTIVE' WHERE title LIKE 'Platform Administrator%' AND status = 'ACTIVE'");

  // 3. Technical Services posts at every Province, Formation, District and Station --------------------------------
  const unitName = async (id: string) => (await one<{ name: string }>(db, "SELECT name FROM org_units WHERE id = ?", id))?.name ?? id;
  const postAt = async (unit: string) => (await one<{ id: string }>(db, "SELECT id FROM technical_posts WHERE org_unit_id = ? AND status = 'ACTIVE' AND level <> 'HQ' ORDER BY id LIMIT 1", unit))?.id;
  const hqPost = (await one<{ id: string }>(db, "SELECT id FROM technical_posts WHERE org_unit_id = 'org_hq' AND status = 'ACTIVE' AND title LIKE 'System Administrator%' ORDER BY id LIMIT 1"))?.id;
  if (!hqPost) throw new Error("No active Headquarters System Administrator post: the Technical Services structure (seed step 021) is missing.");
  const parentOf = async (id: string) => (await one<{ p: string }>(db, "SELECT ancestor_id AS p FROM org_unit_closure WHERE descendant_id = ? AND depth = 1", id))?.p ?? null;
  const levels: Array<[unitType: string, level: string]> = [["PROVINCIAL_DIVISION", "DIVISION"], ["FORMATION", "FORMATION"], ["DISTRICT", "DISTRICT"], ["STATION", "STATION"]];
  for (const [unitType, level] of levels) {
    for (const u of await all<{ id: string; name: string }>(db, "SELECT id, name FROM org_units WHERE unit_type = ? AND status = 'ACTIVE' ORDER BY id", unitType)) {
      if (await postAt(u.id)) continue;
      const parent = level === "DIVISION" || level === "FORMATION" ? null : await parentOf(u.id);
      const up = parent ? (await postAt(parent)) ?? hqPost : hqPost;
      const id = `tp_${u.id.replace(/^org_/, "")}_sysadmin`.slice(0, 40);
      await run(db, "INSERT INTO technical_posts (id, title, org_unit_id, level, reports_to_post_id, reports_to_office_id, confirmation, status, created_at) VALUES (?,?,?,?,?, NULL, 'PENDING_CONFIRMATION', 'ACTIVE', ?)",
        id, `System Administrator — ${u.name.replace(/ \(synthetic\)$/, "")}`.slice(0, 160), u.id, level, up, t);
      report.createdPosts.push(id);
    }
  }
  if (report.createdPosts.length) await audit(db, { actorId: null, action: "beta.reset.technical_posts", category: "CONFIG", details: { created: report.createdPosts, confirmation: "PENDING_CONFIRMATION (titles proposed, #19 decision C)" } });

  // 4. Fresh synthetic officers and accounts ----------------------------------------------------------------------
  let perN = Number((await one<{ n: number }>(db, "SELECT MAX(CAST(SUBSTRING(personnel_ref, 5) AS UNSIGNED)) AS n FROM personnel_records WHERE personnel_ref LIKE 'PER-%'"))?.n ?? 0);
  let snN = 0;
  const usedSlugs = new Set<string>();
  const catCount: Record<string, number> = { SENIOR: 0, SUBORDINATE: 0 };
  const rankCat = new Map((await all<{ code: string; category: string }>(db, "SELECT code, category FROM ranks")).map((r) => [r.code, r.category]));
  const nextNumber = async () => {
    for (;;) {
      snN++;
      const s = `SYN-9${String(snN).padStart(5, "0")}`;
      if (!(await one(db, "SELECT id FROM personnel_records WHERE service_number = ?", s)) && !(await one(db, "SELECT id FROM service_number_history WHERE new_number = ? OR previous_number = ?", s, s))) return s;
    }
  };
  const tenantOf = async (unit: string) => (await one<{ t: string }>(db, "SELECT tenant_id AS t FROM org_units WHERE id = ?", unit))!.t;

  async function create(slugRaw: string, unit: string, rank: string, title: string, kind: BetaAccount["kind"]) {
    let slug = slugRaw.toLowerCase().replace(/[^a-z0-9.]+/g, ".").replace(/\.+/g, ".").replace(/^\.|\.$/g, "").slice(0, 34);
    for (let i = 2; usedSlugs.has(slug); i++) slug = `${slugRaw.slice(0, 30)}.${i}`.toLowerCase().replace(/[^a-z0-9.]+/g, ".");
    usedSlugs.add(slug);
    const n = report.accounts.length;
    perN++;
    const pid = `per_b${String(perN).padStart(5, "0")}`;
    const surname = SURNAMES[n % SURNAMES.length];
    const given = `Demo ${GIVEN[Math.floor(n / SURNAMES.length) % GIVEN.length]}`;
    const group = rankCat.get(rank) === "SENIOR_OFFICER" ? "SENIOR" : "SUBORDINATE";
    const category = `${group}_${(catCount[group]++ % (group === "SENIOR" ? 4 : 5)) + 1}`;
    const sn = await nextNumber();
    const username = `demo.b.${slug}`;
    await run(db, `INSERT INTO personnel_records (id, tenant_id, personnel_ref, service_number, serial_number, surname, first_names, email, name_key, rank_code, home_unit_id, employment_status, disposition_status, verification_status, synthetic, service_number_category, created_by, created_at, updated_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?, 'SERVING', 'AVAILABLE_HOME', 'UNVERIFIED', 1, ?, NULL, ?, ?)`,
      pid, await tenantOf(unit), `PER-${String(perN).padStart(6, "0")}`, sn, `SYN-B${String(perN).padStart(5, "0")}`, surname, given, `${username}@zps-oms.invalid`, nameKey(surname, given), rank, unit, category, t, t);
    await run(db, "INSERT INTO personnel_memberships (id, personnel_id, org_unit_id, valid_from, reason, recorded_by, created_at) VALUES (?,?,?,?,?, NULL, ?)", `pmb_${pid}`, pid, unit, t.slice(0, 10), "Synthetic beta registration", t);
    await run(db, "INSERT INTO disposition_history (personnel_id, previous_status, new_status, reason, authorised_by, effective_date, created_at) VALUES (?, NULL, 'AVAILABLE_HOME', 'Initial registration (synthetic beta)', NULL, ?, ?)", pid, t.slice(0, 10), t);
    await run(db, `INSERT INTO service_number_history (id, personnel_id, previous_number, new_number, previous_category, new_category, effective_date, authorised_by, authorising_ref, reason, created_at)
                   VALUES (?,?, NULL, ?, NULL, ?, ?, NULL, ?, 'Initial synthetic beta Service Number', ?)`, `snh_${pid}`, pid, sn, category, t.slice(0, 10), BETA_AUTH_REF, t);
    const password = strongPassword(20);
    const id = `b_${slug.replace(/\./g, "_")}`.slice(0, 40);
    await run(db, `INSERT INTO users (id, username, personnel_id, display_name, position_title, status, password_hash, password_changed_at, must_change_password, synthetic, provisioned_by, created_at)
                   VALUES (?,?,?,?,?, 'ACTIVE', ?, ?, 1, 1, NULL, ?)`, id, username, pid, `${given} ${surname}`, title.slice(0, 120), await hashPassword(password), t, t);
    const acc: BetaAccount = { id, username, login: sn, displayName: `${given} ${surname}`, rank, category, roles: [], office: null, officeTitle: null, techPost: null, unit, reportsTo: null, password, kind };
    report.accounts.push(acc);
    return acc;
  }
  async function grant(acc: BetaAccount, role: RoleCode, unit: string) {
    await run(db, "INSERT INTO role_assignments (id, user_id, role_code, org_unit_id, valid_from, justification, granted_by, created_at) VALUES (?,?,?,?,?,?, NULL, ?)",
      `asg_${acc.id.slice(2)}_${acc.roles.length}`.slice(0, 40), acc.id, role, unit, t, `${RESET_REASON}: synthetic beta account provisioning`, t);
    acc.roles.push({ role, unit });
  }

  // 4a. Every active command office.
  const offices = await all<{ id: string; code: string; title: string; position_type: string; org_unit_id: string; mapped_role_code: string | null }>(db,
    "SELECT id, code, title, position_type, org_unit_id, mapped_role_code FROM command_positions WHERE status = 'ACTIVE' ORDER BY org_unit_id, id");
  for (const p of offices) {
    const acc = await create(p.id.replace(/^pos_/, ""), p.org_unit_id, RANK_FOR_OFFICE[p.position_type] ?? "INSP", p.title, "OFFICE");
    const role = (p.mapped_role_code as RoleCode | null) ?? precedent.get(p.position_type) ?? null;
    if (role && ROLE_BY_CODE[role] && ROLE_BY_CODE[role].assignableTo.includes(((await one<{ u: string }>(db, "SELECT unit_type AS u FROM org_units WHERE id = ?", p.org_unit_id))!.u) as never)) await grant(acc, role, p.org_unit_id);
    await run(db, "INSERT INTO position_appointments (id, position_id, user_id, valid_from, authorising_ref, created_by, created_at) VALUES (?,?,?,?,?, NULL, ?)", `pap_${acc.id.slice(2)}`.slice(0, 40), p.id, acc.id, t, BETA_AUTH_REF, t);
    acc.office = p.id; acc.officeTitle = p.title;
    const sup = await one<{ title: string }>(db, `SELECT s.title FROM reporting_relationships r JOIN command_positions s ON s.id = r.superior_position_id
       WHERE r.subordinate_position_id = ? AND r.ended_at IS NULL ORDER BY r.relationship_type = 'PRIMARY_COMMAND' DESC, r.relationship_type = 'PRIMARY_REPORTING' DESC LIMIT 1`, p.id);
    acc.reportsTo = sup?.title ?? (p.position_type === "IG" ? "None — highest Police command authority" : null);
  }

  // 4b. Every Technical Services post (Technical Services structure, never the command structure).
  for (const tp of await all<{ id: string; title: string; org_unit_id: string; level: string; reports_to_post_id: string | null; reports_to_office_id: string | null }>(db,
      "SELECT * FROM technical_posts WHERE status = 'ACTIVE' ORDER BY FIELD(level, 'HQ','DIVISION','FORMATION','DISTRICT','STATION'), id")) {
    const acc = await create(`tech.${tp.org_unit_id.replace(/^org_/, "")}`, tp.org_unit_id, TECH_RANK[tp.level] ?? "INSP", tp.title, "TECHNICAL");
    await grant(acc, TECH_ROLE[tp.level], tp.org_unit_id);
    await run(db, "INSERT INTO technical_post_holders (id, post_id, user_id, valid_from, authorising_ref, created_by, created_at) VALUES (?,?,?,?,?, NULL, ?)", `tph_${acc.id.slice(2)}`.slice(0, 40), tp.id, acc.id, t, BETA_AUTH_REF, t);
    acc.techPost = tp.id;
    acc.reportsTo = tp.reports_to_post_id ? (await one<{ title: string }>(db, "SELECT title FROM technical_posts WHERE id = ?", tp.reports_to_post_id))?.title ?? null
      : (await one<{ title: string }>(db, "SELECT title FROM command_positions WHERE id = ?", tp.reports_to_office_id))?.title ?? null;
  }

  // 4c. Role-only accounts: every login-eligible role at every Province and District, and the functional roles.
  const roleOnly = async (slug: string, role: RoleCode, unit: string, title?: string) => {
    const acc = await create(slug, unit, RANK_FOR_ROLE[role] ?? "INSP", title ?? `${ROLE_BY_CODE[role].name}, ${(await unitName(unit)).replace(/ \(synthetic\)$/, "")}`, "ROLE");
    await grant(acc, role, unit);
    acc.reportsTo = "Role-based access only (no command office)";
  };
  const commanded = new Set(offices.filter((p) => p.position_type === "DIVISIONAL_COMMANDER" || p.position_type === "OC_DISTRICT" || p.position_type === "OIC_STATION").map((p) => p.org_unit_id));
  for (const u of await all<{ id: string }>(db, "SELECT id FROM org_units WHERE unit_type = 'PROVINCIAL_DIVISION' AND status = 'ACTIVE' ORDER BY id")) {
    if (!commanded.has(u.id)) await roleOnly(`co.${u.id.replace(/^org_/, "")}`, "FORMATION_COMMANDING_OFFICER", u.id);
  }
  for (const u of await all<{ id: string }>(db, "SELECT id FROM org_units WHERE unit_type = 'DISTRICT' AND status = 'ACTIVE' ORDER BY id")) {
    const s = u.id.replace(/^org_/, "");
    if (!commanded.has(u.id)) { await roleOnly(`oc.${s}`, "OC_DISTRICT", u.id); await roleOnly(`ops.${s}`, "OPS_OFFICER_DISTRICT", u.id); }
    await roleOnly(`dops.${s}`, "DEPUTY_OPS_OFFICER_DISTRICT", u.id);
    await roleOnly(`stores.${s}`, "STORES_OFFICER_DISTRICT", u.id);
  }
  for (const u of await all<{ id: string }>(db, "SELECT id FROM org_units WHERE unit_type = 'STATION' AND status = 'ACTIVE' ORDER BY id")) {
    const s = u.id.replace(/^org_/, "");
    if (!commanded.has(u.id)) await roleOnly(`oic.${s}`, "OIC_STATION_GD", u.id);
  }
  for (const u of await all<{ id: string }>(db, "SELECT id FROM org_units WHERE unit_type = 'POST' AND status = 'ACTIVE' ORDER BY id")) await roleOnly(`si.${u.id.replace(/^org_/, "")}`, "STATION_INSPECTOR_GD", u.id);
  const has = async (id: string) => Boolean(await one(db, "SELECT id FROM org_units WHERE id = ? AND status = 'ACTIVE'", id));
  const fixed: Array<[string, RoleCode, string]> = [
    ["staff1.cen", "DIVISION_STAFF_I", "org_cen"], ["staff2.cb.originator", "DIVISION_STAFF_II", "org_cb"],
    ["qm.lsk", "QM_STORES_OFFICER", "org_lsk"], ["qm.cb", "QM_STORES_OFFICER", "org_cb"], ["armourer.cen", "PRINCIPAL_ARMOURER", "org_cen"],
    ["mto.lsk", "MTO_OIC", "org_lsk"], ["mto.lsk.verifier", "MTO_OIC", "org_lsk"], ["mto.mu", "MTO_OIC", "org_mu"], ["staffadmin.ap", "FORMATION_OPS_STAFF_ADMIN", "org_ap"],
    ["sadm.lsk.central.stn", "STATION_ADMIN_STORES", "org_lsk_central_stn"],
    ["liaison.hq", "NATIONAL_INTEL_OFFICER", "org_hq"], ["liaison.cb", "DIVISION_INTEL_OFFICER", "org_cb"], ["liaison.kitwe", "DISTRICT_INTEL_OFFICER", "org_cb_kitwe"],
    ["liaison.lsk.central", "DISTRICT_INTEL_OFFICER", "org_lsk_central"], ["liaison.kitwe.central", "INTEL_OFFICER", "org_cb_kitwe_central"], ["liaison.mu.section", "INTEL_OFFICER", "org_mu_a1p1s1"],
  ];
  for (const [slug, role, unit] of fixed) if (await has(unit)) await roleOnly(slug, role, unit);

  // 5. References and the reset marker ------------------------------------------------------------------------------
  const max = await one<{ m: string | null }>(db, "SELECT MAX(user_ref) AS m FROM users");
  let ref = max?.m ? Number(max.m.slice(4)) : 0;
  for (const u of await all<{ id: string }>(db, "SELECT id FROM users WHERE user_ref IS NULL ORDER BY created_at, id")) await run(db, "UPDATE users SET user_ref = ? WHERE id = ?", `USR-${String(++ref).padStart(6, "0")}`, u.id);
  await run(db, "INSERT INTO app_settings (`key`, value, description) VALUES ('beta.environment.reset_at', ?, 'Beta environment reset (DEC-100): synthetic seed steps are not applied to this database again.') ON DUPLICATE KEY UPDATE value = VALUES(value)", t);
  await audit(db, { actorId: null, action: "beta.reset.accounts_provisioned", category: "SECURITY", details: {
    accounts: report.accounts.length, byKind: report.accounts.reduce<Record<string, number>>((m, a) => ({ ...m, [a.kind]: (m[a.kind] ?? 0) + 1 }), {}), credentials: "unique random temporary passwords; change at first sign-in" } });
  return report;
}
