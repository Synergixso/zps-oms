/**
 * Seed step 020 — updated organogram (organogram directive, 28 Nov 2026; DEC-089 … DEC-092).
 *
 * ESTABLISHED structure (confirmed by the stakeholders; synthetic = 0):
 *  - Kamfinsa Mobile Unit line: Division Commander → Deputy Commanding Officer → Staff I → Staff II, then two PARALLEL
 *    branches under Staff II: the five Company Commanders, and the Heads of Sections of the Technical Services, Signals,
 *    Police Band and Training Wing Sections (each with a Deputy Head and a Section Administrator). Each Company also has
 *    a Company Administrator. Other Sections are added only when the Service supplies them (no invented units).
 *  - Section Commander: a Platoon-level operational appointment, peer of the Platoon Commander under the Area Commander,
 *    placed in the Section structure (never in a Company); parallel reporting to the Head of its Section.
 *  - DIG Administration → Commissioner – Administration → Deputy Commissioner – Administration → Director – Technical
 *    Services → Deputy Director – Technical Services → three Training School Commanding Officers (parallel) → a common
 *    Second-in-Command → Staff Operations I, II, III (each with a Deputy) → Training Officer → Deputy Training Officer.
 *    The three schools' official names are NOT invented: they are recorded as "Training School 1/2/3 (official name to
 *    be supplied)" until the Service supplies them (GitHub issue).
 * SYNTHETIC: office holders, accounts, personnel, recruits. Idempotent; relationships are end-dated, never deleted.
 */
import type { DB } from "./connection";
import { all, one, run } from "./connection";
import { ROLE_BY_CODE } from "../domain/catalogue";
import { hashPassword } from "../domain/auth";
import { nameKey } from "../domain/personnel";
import { POSITION_TYPES } from "../domain/command";
import { rebuildClosure } from "../domain/org";
import { audit } from "../domain/audit";
import { SYNTHETIC_DEV_PASSWORD } from "./constants";
import { ESTABLISHED_SOURCE, KMU_COMPANIES } from "./seed-kmu";

const NOTE = "Established structure confirmed by the Zambia Police Service project stakeholders (organogram directive, Technical Services Section, Kamfinsa Mobile Unit, 28 Nov 2026).";
const SCHOOL_NOTE = "Established Training School of the Training Wing. Its official name is to be supplied by the Service; this label is a placeholder, not an official name.";
const SRC = `${ESTABLISHED_SOURCE}-ORG`;

/** [id, code, name] — KMU functional Sections named in the directive (other established Sections are added when supplied). */
export const KMU_SECTIONS: Array<[string, string, string]> = [
  ["org_mu_sec_ts", "SE-MU-TS", "Technical Services Section"],
  ["org_mu_sec_sig", "SE-MU-SIG", "Signals Section"],
  ["org_mu_sec_band", "SE-MU-BAND", "Police Band Section"],
  ["org_mu_sec_trg", "SE-MU-TRG", "Training Wing Section"],
];
/**
 * [id, code, name] — OPERATIONAL Sections (operational geographical Sections / areas) of Kamfinsa Mobile Unit, as named by
 * the stakeholders (clarification of 28 Nov 2026, DEC-093). Each has a Section Commander. No other area is invented;
 * duty stations are not recorded because none were supplied.
 */
export const KMU_OPERATIONAL_SECTIONS: Array<[string, string, string]> = [
  ["org_mu_os_bmtn", "OS-MU-BMTN", "B/Mountain Section"],
  ["org_mu_os_mindolo", "OS-MU-MINDOLO", "Mindolo Section"],
  ["org_mu_os_16ft", "OS-MU-16FT", "16 Feet Section"],
  ["org_mu_os_saff", "OS-MU-SAFF", "SAFF Section"],
  ["org_mu_os_mopani", "OS-MU-MOPANI", "Mopani Section"],
];
const OPS_NOTE = "Established operational Section (area) of Kamfinsa Mobile Unit, named by the Zambia Police Service project stakeholders (clarification of 28 Nov 2026). Led by a Section Commander; not part of any Company.";
/** DIG Administration — Technical Services Directorate, Training Wing and its three schools. */
export const TRAINING_UNITS: Array<[string, string, string, string, string]> = [
  ["org_hq_ts", "HQ-TS", "Technical Services Directorate", "org_hq", NOTE],
  ["org_hq_tw", "HQ-TS-TW", "Training Wing (Technical Services)", "org_hq_ts", NOTE],
  ["org_hq_ts1", "HQ-TS-TS1", "Training School 1 (official name to be supplied)", "org_hq_tw", SCHOOL_NOTE],
  ["org_hq_ts2", "HQ-TS-TS2", "Training School 2 (official name to be supplied)", "org_hq_tw", SCHOOL_NOTE],
  ["org_hq_ts3", "HQ-TS-TS3", "Training School 3 (official name to be supplied)", "org_hq_tw", SCHOOL_NOTE],
];
const sectionKey = (id: string) => id.replace(/^org_mu_sec_/, "");
export const sectionOffice = (id: string, kind: "hos" | "dhos" | "sa") => `pos_mu_sec_${sectionKey(id)}_${kind}`;
export const companyAdministrator = (companyId: string) => `pos_mu_${companyId.replace(/^org_mu_/, "")}_cad`;
export const sectionCommanderOffice = (id: string) => `pos_mu_os_${id.replace(/^org_mu_os_/, "")}_scmd`;
/** The Section Commander office given a synthetic holder (Mindolo Section). */
export const SECTION_COMMANDER_OFFICE = sectionCommanderOffice("org_mu_os_mindolo");

/** Rank recorded on the synthetic personnel record created for an office holder (synthetic data only). */
const RANK_FOR: Record<string, string> = {
  COMMISSIONER_OPS: "CP", DEPUTY_COMMISSIONER_OPS: "SACP", DIVISIONAL_COMMANDER: "CP", DEPUTY_DIVISION_COMMANDER: "SACP", STAFF_I: "SSP", STAFF_II: "SP",
  FORMATION_STAFF_ADMIN: "ASP", COMPANY_COMMANDER: "SP", DEPUTY_COMPANY_COMMANDER: "ASP", DETACHMENT_COMMANDER: "CI", AREA_COMMANDER: "SP", SECTION_PLATOON_COMMANDER: "CI",
  SECTION_COMMANDER: "CI", HEAD_OF_SECTION: "SP", INSPECTOR: "INSP", SERGEANT: "SGT", CONSTABLE: "PC", OC_DISTRICT: "SSP", DEPUTY_OC_DISTRICT: "SP", OPS_OFFICER_DISTRICT: "SP", OIC_STATION: "CI",
  STATION_INSPECTOR: "INSP", STATION_ADMINISTRATOR: "SI", TRAINING_OFFICER: "SI", DIG_ADMINISTRATION: "CP", DIG_SPECIAL_DUTIES: "CP", DIG_OPERATIONS: "CP", IG: "CP",
};

export async function seedOrganogram(db: DB) {
  const t0 = "2025-01-01T08:00:00.000Z";
  const now = new Date().toISOString();
  if (!await one(db, "SELECT id FROM command_positions WHERE id = 'pos_mu_cmd'")) return;
  const tenantOf = async (unit: string) => (await one<{ tenant_id: string }>(db, "SELECT tenant_id FROM org_units WHERE id = ?", unit))!.tenant_id;

  const unit = async (id: string, code: string, name: string, type: string, branch: string, parent: string, note: string, sectionClass: "FUNCTIONAL" | "OPERATIONAL" | null = null) => {
    if (await one(db, "SELECT id FROM org_units WHERE id = ?", id)) return;
    await run(db, `INSERT INTO org_units (id, tenant_id, code, name, unit_type, section_class, branch, status, effective_from, approval_ref, validation_note, synthetic, created_at)
                   VALUES (?,?,?,?,?,?,?, 'ACTIVE', '2025-01-01', ?,?, 0, ?)`, id, await tenantOf(parent), code, name, type, sectionClass, branch, SRC, note, now);
    await run(db, "INSERT INTO org_relationships (id, child_id, parent_id, relationship, effective_from, approval_ref, created_at) VALUES (?,?,?, 'REPORTS_TO', '2025-01-01', ?, ?)", `rel_${id}`, id, parent, SRC, now);
  };
  const office = async (id: string, type: string, unitId: string, title: string) => {
    if (await one(db, "SELECT id FROM command_positions WHERE id = ?", id)) return;
    await run(db, "INSERT INTO command_positions (id, code, title, position_type, org_unit_id, mapped_role_code, created_at) VALUES (?,?,?,?,?,?,?)",
      id, id.replace(/^pos_/, "").toUpperCase().slice(0, 40), title, type, unitId, POSITION_TYPES[type]?.role ?? null, t0);
  };
  let relSeq = 0;
  const relate = async (sub: string, sup: string, type: string, channel: string) => {
    if (await one(db, "SELECT id FROM reporting_relationships WHERE subordinate_position_id = ? AND superior_position_id = ? AND relationship_type = ? AND ended_at IS NULL", sub, sup, type)) return;
    await run(db, "INSERT INTO reporting_relationships (id, subordinate_position_id, superior_position_id, relationship_type, channel, valid_from, authorising_ref, created_at) VALUES (?,?,?,?,?,?,?,?)",
      `rel_og_${String(++relSeq).padStart(3, "0")}_${Date.now().toString(36)}`.slice(0, 40), sub, sup, type, channel, t0, SRC, now);
  };
  const endRelationship = (sub: string, sup: string, type: string) =>
    run(db, "UPDATE reporting_relationships SET ended_at = ?, valid_to = COALESCE(valid_to, ?) WHERE subordinate_position_id = ? AND superior_position_id = ? AND relationship_type = ? AND ended_at IS NULL", now, now, sub, sup, type);

  // 1. Kamfinsa Mobile Unit line: Division Commander → Deputy Commanding Officer → Staff I → Staff II --------------
  await run(db, "UPDATE command_positions SET title = 'Division Commander, Kamfinsa Mobile Unit' WHERE id = 'pos_mu_cmd'");
  await run(db, "UPDATE command_positions SET title = 'Deputy Commanding Officer, Kamfinsa Mobile Unit' WHERE id = 'pos_mu_ddc'");
  // "Section/Platoon Commander" blurred the distinction the directive draws (§7): the office is the Platoon Commander.
  await run(db, "UPDATE command_positions SET title = 'Platoon Commander, 1 Platoon' WHERE id = 'pos_mu_plt' AND title = 'Section/Platoon Commander, 1 Platoon'");
  await endRelationship("pos_mu_s1", "pos_mu_cmd", "PRIMARY_COMMAND");
  await relate("pos_mu_s1", "pos_mu_ddc", "PRIMARY_COMMAND", "B: Mobile Unit formation command");
  const MU = "Mobile Unit command";

  // 2. Company Administrators ----------------------------------------------------------------------------------
  for (const [id, , name] of KMU_COMPANIES) {
    await office(companyAdministrator(id), "COMPANY_ADMINISTRATOR", id, `Company Administrator, ${name}`);
    await relate(companyAdministrator(id), `pos_mu_${id.replace(/^org_mu_/, "")}_cc`, "PRIMARY_COMMAND", MU);
  }

  // 3. Heads of Sections branch (parallel to the Company Commanders under Staff II) ------------------------------
  for (const [id, code, name] of KMU_SECTIONS) {
    await unit(id, code, name, "SECTION", "FORMATION", "org_mu", NOTE, "FUNCTIONAL");
    await office(sectionOffice(id, "hos"), "HEAD_OF_SECTION", id, `Head of Section, ${name}`);
    await office(sectionOffice(id, "dhos"), "DEPUTY_HEAD_OF_SECTION", id, `Deputy Head of Section, ${name}`);
    await office(sectionOffice(id, "sa"), "SECTION_ADMINISTRATOR", id, `Section Administrator, ${name}`);
    await relate(sectionOffice(id, "hos"), "pos_mu_s2", "PRIMARY_COMMAND", MU);
    await relate(sectionOffice(id, "dhos"), sectionOffice(id, "hos"), "PRIMARY_COMMAND", MU);
    await relate(sectionOffice(id, "sa"), sectionOffice(id, "hos"), "PRIMARY_COMMAND", MU);
  }

  // 4. Operational Sections, each led by a Section Commander (Platoon-level), peer of the Platoon Commander ------------
  //    The Section Commander is outside every Company. Configured under the Area Commander, who works with the Platoon
  //    Commanders; the operational superior of each Section Commander is pending Service confirmation (O-05).
  for (const [id, code, name] of KMU_OPERATIONAL_SECTIONS) {
    await unit(id, code, name, "SECTION", "FORMATION", "org_mu", OPS_NOTE, "OPERATIONAL");
    await office(sectionCommanderOffice(id), "SECTION_COMMANDER", id, `Section Commander, ${name}`);
    await relate(sectionCommanderOffice(id), "pos_mu_area_a", "PRIMARY_COMMAND", "Mobile Unit field command");
  }

  // 4a. The Area Commander is a distinct appointment and does not inherit Company Commander permissions (DEC-095): the
  //     synthetic Area Commander account loses its Company Commander application role and holds the office by
  //     appointment (FIELD_APPOINTMENT_TYPES). History is kept: the assignment is revoked, not deleted.
  await run(db, "UPDATE role_assignments SET revoked_at = ?, revoke_reason = ? WHERE user_id = 'u_mu_acoy' AND role_code = 'COMPANY_COMMANDER' AND revoked_at IS NULL",
    now, "DEC-095: the Area Commander does not inherit Company Commander permissions; the office is held by appointment.");
  await run(db, "UPDATE users SET display_name = 'Demo A Company Area Commander', position_title = 'Area Commander, A Company area (synthetic)' WHERE id = 'u_mu_acoy' AND display_name = 'Demo A Company Commander'");

  // 4b. Geographical District association, recorded separately from the permanent Company affiliation (synthetic Districts).
  for (const [det, district] of [["org_mu_hq5", "org_cb_kitwe"], ["org_mu_d3", "org_cb_mufulira"]]) {
    if (await one(db, "SELECT id FROM org_units WHERE id = ?", district)) await run(db, "UPDATE org_units SET geographic_unit_id = ? WHERE id = ? AND geographic_unit_id IS NULL", district, det);
  }

  // 5. DIG Administration — Technical Services and Training Wing --------------------------------------------------
  for (const [id, code, name, parent, note] of TRAINING_UNITS) await unit(id, code, name, "HQ_OFFICE", "HQ", parent, note);
  await rebuildClosure(db);
  const ADM = "Administration command";
  await office("pos_comm_adm", "COMMISSIONER_ADMIN", "org_hq", "Commissioner of Police – Administration");
  await office("pos_dcomm_adm", "DEPUTY_COMMISSIONER_ADMIN", "org_hq", "Deputy Commissioner of Police – Administration");
  await office("pos_dir_ts", "DIRECTOR_TECHNICAL_SERVICES", "org_hq_ts", "Director – Technical Services");
  await office("pos_ddir_ts", "DEPUTY_DIRECTOR_TECHNICAL_SERVICES", "org_hq_ts", "Deputy Director – Technical Services");
  await relate("pos_comm_adm", "pos_dig_adm", "PRIMARY_COMMAND", ADM);
  await relate("pos_dcomm_adm", "pos_comm_adm", "PRIMARY_COMMAND", ADM);
  await relate("pos_dir_ts", "pos_dcomm_adm", "PRIMARY_COMMAND", ADM);
  await relate("pos_ddir_ts", "pos_dir_ts", "PRIMARY_COMMAND", ADM);
  const schools = ["org_hq_ts1", "org_hq_ts2", "org_hq_ts3"];
  for (const [i, s] of schools.entries()) {
    await office(`pos_ts${i + 1}_co`, "TRAINING_SCHOOL_CO", s, `Commanding Officer, Training School ${i + 1}`);
    await relate(`pos_ts${i + 1}_co`, "pos_ddir_ts", "PRIMARY_COMMAND", ADM);
  }
  // The common Second-in-Command serves all three schools: administrative coordination by, and primary reporting to,
  // each Commanding Officer — one office, not three, and no school is placed under another.
  await office("pos_tw_2ic", "TRAINING_SCHOOLS_2IC", "org_hq_tw", "Second-in-Command – Training Schools");
  for (const i of [1, 2, 3]) {
    await relate("pos_tw_2ic", `pos_ts${i}_co`, "ADMIN_COORDINATION", "Training Wing");
    await relate("pos_tw_2ic", `pos_ts${i}_co`, "PRIMARY_REPORTING", "Training Wing");
  }
  const STAFF = [["1", "Training Operations"], ["2", "Administration and Logistics"], ["3", "Records, Assessment and Quality"]];
  for (const [n, area] of STAFF) {
    await office(`pos_tw_so${n}`, "TRAINING_STAFF_OPS", "org_hq_tw", `Staff Operations ${"I".repeat(Number(n))} – ${area}`);
    await office(`pos_tw_dso${n}`, "DEPUTY_TRAINING_STAFF_OPS", "org_hq_tw", `Deputy Staff Operations ${"I".repeat(Number(n))} – ${area}`);
    await relate(`pos_tw_so${n}`, "pos_tw_2ic", "PRIMARY_COMMAND", "Training Wing");
    await relate(`pos_tw_dso${n}`, `pos_tw_so${n}`, "PRIMARY_COMMAND", "Training Wing");
  }
  await office("pos_tw_to", "TRAINING_OFFICER", "org_hq_tw", "Training Officer – Training Wing");
  await office("pos_tw_dto", "DEPUTY_TRAINING_OFFICER", "org_hq_tw", "Deputy Training Officer – Training Wing");
  await relate("pos_tw_to", "pos_tw_so1", "PRIMARY_COMMAND", "Training Wing");
  await relate("pos_tw_to", "pos_tw_so2", "PARALLEL_REPORTING", "Training Wing");
  await relate("pos_tw_to", "pos_tw_so3", "PARALLEL_REPORTING", "Training Wing");
  await relate("pos_tw_dto", "pos_tw_to", "PRIMARY_COMMAND", "Training Wing");

  // 6. Synthetic holders: a Section Commander (Mindolo, operational) and a Head of Section (Signals, functional) --------
  const holder = async (userId: string, username: string, name: string, unitId: string, officeId: string) => {
    if (!await one(db, "SELECT id FROM users WHERE id = ?", userId)) {
      await run(db, "INSERT INTO users (id, username, display_name, position_title, status, created_at) VALUES (?,?,?,?, 'ACTIVE', ?)", userId, username, name, `${ROLE_BY_CODE.SECTION_HEAD.name} (synthetic)`, t0);
      await run(db, "INSERT INTO role_assignments (id, user_id, role_code, org_unit_id, valid_from, justification, created_at) VALUES (?,?,'SECTION_HEAD',?,?,?,?)", `asg_${userId}_0`, userId, unitId, t0, "Synthetic baseline assignment for demonstration (SYN-BASELINE-ORG).", now);
    }
    if (!await one(db, "SELECT id FROM position_appointments WHERE position_id = ? AND ended_at IS NULL", officeId)) {
      await run(db, "INSERT INTO position_appointments (id, position_id, user_id, valid_from, authorising_ref, created_at) VALUES (?,?,?,?, 'SYN-APPT-ORG', ?)", `pap_${officeId}`.slice(0, 40), officeId, userId, t0, now);
    }
  };
  await holder("u_mu_seccmd", "demo.mu.section.commander", "Demo Mindolo Section Commander", "org_mu_os_mindolo", SECTION_COMMANDER_OFFICE);
  await holder("u_mu_hos_sig", "demo.mu.signals.head", "Demo Signals Head of Section", "org_mu_sec_sig", sectionOffice("org_mu_sec_sig", "hos"));
  // Synthetic Training Officer (an appointment of the DIG Administration line, held without an application role).
  if (!await one(db, "SELECT id FROM users WHERE id = 'u_tw_to'")) {
    await run(db, "INSERT INTO users (id, username, display_name, position_title, status, created_at) VALUES ('u_tw_to','demo.tw.training.officer','Demo Training Officer','Training Officer – Training Wing (synthetic)', 'ACTIVE', ?)", t0);
  }
  if (!await one(db, "SELECT id FROM position_appointments WHERE position_id = 'pos_tw_to' AND ended_at IS NULL")) {
    await run(db, "INSERT INTO position_appointments (id, position_id, user_id, valid_from, authorising_ref, created_at) VALUES ('pap_pos_tw_to','pos_tw_to','u_tw_to',?, 'SYN-APPT-ORG', ?)", t0, now);
  }
  await run(db, "UPDATE users SET password_hash = ?, password_changed_at = ? WHERE synthetic = 1 AND password_hash IS NULL", await hashPassword(SYNTHETIC_DEV_PASSWORD), now);
  let n = Number((await one<{ n: number }>(db, "SELECT MAX(CAST(SUBSTRING(personnel_ref, 5) AS UNSIGNED)) AS n FROM personnel_records WHERE personnel_ref LIKE 'PER-%'"))?.n ?? 0);
  const newPerson = async (unitId: string, surname: string, first: string, rank: string) => {
    n++;
    const id = `per_${String(n).padStart(4, "0")}`, ref = `PER-${String(n).padStart(6, "0")}`;
    await run(db, `INSERT INTO personnel_records (id, tenant_id, personnel_ref, service_number, serial_number, surname, first_names, name_key, rank_code, home_unit_id, employment_status, disposition_status, verification_status, synthetic, created_by, created_at, updated_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?, 'SERVING', 'AVAILABLE_HOME', 'UNVERIFIED', 1, 'u_mu_adm', ?, ?)`,
      id, await tenantOf(unitId), ref, `SYN-${String(600000 + n * 7).padStart(6, "0")}`, `SYN-S${String(n).padStart(5, "0")}`, surname, first, nameKey(surname, first), rank, unitId, now, now);
    await run(db, "INSERT INTO personnel_memberships (id, personnel_id, org_unit_id, valid_from, reason, recorded_by, created_at) VALUES (?,?,?,?,?,?,?)", `pmb_${id}`, id, unitId, now.slice(0, 10), "Synthetic baseline registration", "u_mu_adm", now);
    await run(db, "INSERT INTO disposition_history (personnel_id, previous_status, new_status, reason, authorised_by, effective_date, created_at) VALUES (?,NULL,'AVAILABLE_HOME','Initial registration',?,?,?)", id, "u_mu_adm", now.slice(0, 10), now);
    return id;
  };
  if (!await one(db, "SELECT id FROM personnel_records WHERE home_unit_id = 'org_mu_os_mindolo'")) {
    const names: Array<[string, string, string]> = [["Mwenya", "Demo Kunda", "INSP"], ["Lungu", "Demo Mapalo", "SGT"], ["Phiri", "Demo Chola", "SGT"], ["Zulu", "Demo Mutinta", "PC"], ["Banda", "Demo Inonge", "PC"], ["Tembo", "Demo Kasonde", "PC"]];
    for (const [s, f, r] of names) await newPerson("org_mu_os_mindolo", s, f, r);
  }

  // 7. Officer accounts linked to personnel records (service number = sign-in identifier, DEC-092) -----------------
  const holders = await all<{ user_id: string; username: string; display_name: string; position_type: string; org_unit_id: string }>(db,
    `SELECT u.id AS user_id, u.username, u.display_name, p.position_type, p.org_unit_id FROM position_appointments a JOIN users u ON u.id = a.user_id JOIN command_positions p ON p.id = a.position_id
      WHERE a.ended_at IS NULL AND u.personnel_id IS NULL AND u.synthetic = 1 ORDER BY u.id`);
  const done = new Set<string>();
  const SURNAMES = ["Mwansa", "Chileshe", "Mumba", "Nkhoma", "Sichone", "Kaunda", "Mbewe", "Siame", "Musonda", "Hamweemba", "Simukonda", "Kapambwe"];
  const FIRST = ["Chanda", "Mutale", "Bupe", "Kalaba", "Nalucha", "Mwiche", "Twaambo", "Chipo", "Lweendo", "Namakau"];
  for (const h of holders) {
    if (done.has(h.user_id) || !RANK_FOR[h.position_type]) continue;
    done.add(h.user_id);
    const k = done.size - 1;
    const pid = await newPerson(h.org_unit_id, SURNAMES[k % SURNAMES.length], `Demo ${FIRST[(k * 7) % FIRST.length]}`, RANK_FOR[h.position_type]);
    await run(db, "UPDATE personnel_records SET email = ? WHERE id = ?", `${h.username}@zps-oms.invalid`, pid);
    await run(db, "UPDATE users SET personnel_id = ? WHERE id = ?", pid, h.user_id);
  }

  // 8. Recruits (Training Wing register; no accounts) -----------------------------------------------------------
  if (!await one(db, "SELECT id FROM recruits LIMIT 1")) {
    const R: Array<[string, string]> = [["Chanda", "Demo Bwalya"], ["Mulenga", "Demo Natasha"], ["Sakala", "Demo Kondwani"], ["Daka", "Demo Mwila"], ["Ngoma", "Demo Temwani"], ["Kabwe", "Demo Luyando"]];
    for (const [i, [s, f]] of R.entries()) {
      await run(db, "INSERT INTO recruits (id, reference, surname, first_names, intake, training_unit_id, status, synthetic, recorded_by, created_at, updated_at) VALUES (?,?,?,?,?,?, 'IN_TRAINING', 1, 'u_mu_adm', ?, ?)",
        `rec_${String(i + 1).padStart(3, "0")}`, `RCT-2026-${String(i + 1).padStart(6, "0")}`, s, f, "SYN-INTAKE-2026-1", i < 4 ? "org_hq_ts1" : "org_hq_ts2", now, now);
    }
  }
  await audit(db, { actorId: null, action: "system.seed", category: "CONFIG", details: { note: "Organogram: KMU Sections, Section Commander, Training Wing, officer records and recruits loaded (directive 28 Nov 2026)" } });
}
