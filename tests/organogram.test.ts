/**
 * Updated organogram (organogram directive, 28 Nov 2026; DEC-089 … DEC-092). Synthetic data from seed step 020.
 * Kamfinsa Mobile Unit line, the two parallel branches under Staff II, Head of Section vs Section Commander, the
 * DIG Administration Technical Services / Training Wing chain, officer records and service-number sign-in, recruits,
 * Superadmin outside the chain, and the dynamic organogram. Positive and negative cases.
 */
import { describe, expect, it } from "vitest";
import { all, one, run } from "@/server/db/connection";
import { commandChain, designatedRecipients, issueDirective, officesHeld, POSITION_TYPES } from "@/server/domain/command";
import { areaWorkspace, FIELD_OFFICE_TYPES } from "@/server/domain/field-command";
import { authenticate } from "@/server/domain/auth";
import { provisionUser } from "@/server/domain/iam";
import { buildOrganogram, natureOf, type OrgNode } from "@/server/domain/organogram";
import { keepsRecruitRegister, listRecruits, registerRecruit } from "@/server/domain/recruits";
import { SYNTHETIC_DEV_PASSWORD } from "@/server/db/constants";
import { KMU_COMPANIES } from "@/server/db/seed-kmu";
import { KMU_SECTIONS, sectionOffice, companyAdministrator, SECTION_COMMANDER_OFFICE } from "@/server/db/seed-organogram";
import { actor, withDb } from "./helpers";

type Db = Parameters<typeof commandChain>[0];
const rel = (db: Db, sub: string, type: string) => all<{ superior_position_id: string }>(db,
  "SELECT superior_position_id FROM reporting_relationships WHERE subordinate_position_id = ? AND relationship_type = ? AND ended_at IS NULL ORDER BY superior_position_id", sub, type).then((r) => r.map((x) => x.superior_position_id));
const subs = (db: Db, sup: string) => all<{ subordinate_position_id: string }>(db,
  "SELECT subordinate_position_id FROM reporting_relationships WHERE superior_position_id = ? AND relationship_type = 'PRIMARY_COMMAND' AND ended_at IS NULL", sup).then((r) => r.map((x) => x.subordinate_position_id));
const find = (nodes: OrgNode[], id: string): OrgNode | undefined => {
  for (const n of nodes) { if (n.id === id) return n; const f = find(n.children, id); if (f) return f; }
  return undefined;
};
const flat = (nodes: OrgNode[]): OrgNode[] => nodes.flatMap((n) => [n, ...flat(n.children)]);

describe("Kamfinsa Mobile Unit line (directive §3)", () => {
  it("1. Division Commander → Deputy Commanding Officer → Staff I → Staff II", () => withDb(async (db) => {
    expect((await commandChain(db, "pos_mu_s2")).slice(0, 3)).toEqual(["pos_mu_s1", "pos_mu_ddc", "pos_mu_cmd"]);
    expect((await one<{ title: string }>(db, "SELECT title FROM command_positions WHERE id = 'pos_mu_cmd'"))!.title).toBe("Division Commander, Kamfinsa Mobile Unit");
    expect((await one<{ title: string }>(db, "SELECT title FROM command_positions WHERE id = 'pos_mu_ddc'"))!.title).toBe("Deputy Commanding Officer, Kamfinsa Mobile Unit");
    // The earlier Staff I → Division Commander relationship is end-dated, not deleted (history preserved).
    expect(await one(db, "SELECT id FROM reporting_relationships WHERE subordinate_position_id = 'pos_mu_s1' AND superior_position_id = 'pos_mu_cmd' AND ended_at IS NOT NULL")).toBeTruthy();
  }));

  it("2. Company Commanders and Heads of Sections are parallel branches directly under Staff II", () => withDb(async (db) => {
    const below = await subs(db, "pos_mu_s2");
    for (const [id] of KMU_COMPANIES) expect(below).toContain(`pos_mu_${id.replace(/^org_mu_/, "")}_cc`);
    for (const [id] of KMU_SECTIONS) expect(below).toContain(sectionOffice(id, "hos"));
    // Neither branch is subordinate to the other.
    for (const [id] of KMU_SECTIONS) expect(await commandChain(db, sectionOffice(id, "hos"))).not.toContain("pos_mu_a_cc");
    for (const [id] of KMU_COMPANIES) {
      const chain = await commandChain(db, `pos_mu_${id.replace(/^org_mu_/, "")}_cc`);
      for (const [s] of KMU_SECTIONS) expect(chain).not.toContain(sectionOffice(s, "hos"));
    }
  }));

  it("3. each Company has a Deputy Company Commander and a Company Administrator; each Section a Deputy Head and a Section Administrator", () => withDb(async (db) => {
    for (const [id] of KMU_COMPANIES) {
      const cc = `pos_mu_${id.replace(/^org_mu_/, "")}_cc`;
      expect(await rel(db, companyAdministrator(id), "PRIMARY_COMMAND")).toEqual([cc]);
      expect(await one(db, "SELECT id FROM command_positions WHERE org_unit_id = ? AND position_type = 'DEPUTY_COMPANY_COMMANDER'", id)).toBeTruthy();
    }
    for (const [id] of KMU_SECTIONS) {
      expect(await rel(db, sectionOffice(id, "dhos"), "PRIMARY_COMMAND")).toEqual([sectionOffice(id, "hos")]);
      expect(await rel(db, sectionOffice(id, "sa"), "PRIMARY_COMMAND")).toEqual([sectionOffice(id, "hos")]);
    }
  }));

  it("4. the four named functional Sections are established units of the Mobile Unit — nothing else is invented", () => withDb(async (db) => {
    const rows = await all<{ id: string; name: string; synthetic: number }>(db, `SELECT o.id, o.name, o.synthetic FROM org_units o JOIN org_relationships r ON r.child_id = o.id AND r.effective_to IS NULL
      WHERE r.parent_id = 'org_mu' AND o.unit_type = 'SECTION' AND o.section_class = 'FUNCTIONAL' ORDER BY o.id`);
    expect(rows.map((r) => r.name).sort()).toEqual(["Police Band Section", "Signals Section", "Technical Services Section", "Training Wing Section"]);
    expect(rows.every((r) => r.synthetic === 0)).toBe(true);
  }));

  it("5. Detachments, the Company route and the Area / Platoon Commander arrangements are preserved", () => withDb(async (db) => {
    expect(Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM org_units WHERE unit_type = 'DETACHMENT' AND synthetic = 0 AND duty_station IS NOT NULL"))!.c)).toBe(6);
    expect(await rel(db, "pos_mu_area_a", "PRIMARY_COMMAND")).toEqual(["pos_mu_s2"]);
    expect(await rel(db, "pos_mu_plt", "PRIMARY_COMMAND")).toEqual(["pos_mu_area_a"]);
    expect(await commandChain(db, "pos_dig_ops")).toEqual(["pos_ig"]);
  }));
});

describe("Head of Section vs Section Commander (directive §7)", () => {
  it("6. the Section Commander of an operational Section is a Platoon-level peer of the Platoon Commander under the Area Commander, outside every Company", () => withDb(async (db) => {
    expect(await rel(db, SECTION_COMMANDER_OFFICE, "PRIMARY_COMMAND")).toEqual(await rel(db, "pos_mu_plt", "PRIMARY_COMMAND"));
    // Operational Sections are not functional departments: no reporting line to a Head of Section (DEC-093).
    expect(await rel(db, SECTION_COMMANDER_OFFICE, "PARALLEL_REPORTING")).toEqual([]);
    const unit = (await one<{ org_unit_id: string }>(db, "SELECT org_unit_id FROM command_positions WHERE id = ?", SECTION_COMMANDER_OFFICE))!.org_unit_id;
    const companies = await all(db, "SELECT c.ancestor_id FROM org_unit_closure c JOIN org_units o ON o.id = c.ancestor_id WHERE c.descendant_id = ? AND o.unit_type = 'COMPANY'", unit);
    expect(companies).toHaveLength(0);
    const chain = await commandChain(db, SECTION_COMMANDER_OFFICE);
    for (const [id] of KMU_COMPANIES) expect(chain).not.toContain(`pos_mu_${id.replace(/^org_mu_/, "")}_cc`);
  }));

  it("7. the Section Commander has the Platoon-level field functions; the Head of Section does not", () => withDb(async (db) => {
    expect(FIELD_OFFICE_TYPES.platoon).toContain("SECTION_COMMANDER");
    expect(FIELD_OFFICE_TYPES.platoon).not.toContain("HEAD_OF_SECTION");
    expect((await officesHeld(db, await actor(db, "u_mu_seccmd"))).map((h) => h.positionType)).toEqual(["SECTION_COMMANDER"]);
    const area = await areaWorkspace(db, await actor(db, "u_mu_acoy"), "pos_mu_area_a");
    expect(area.platoons.map((p) => p.positionId)).toEqual(expect.arrayContaining(["pos_mu_plt", SECTION_COMMANDER_OFFICE]));
  }));

  it("8. Head of Section is administrative / functional; Section and Platoon Commanders are operational — distinct office types", () => {
    expect(natureOf("HEAD_OF_SECTION")).toBe("ADMIN");
    expect(natureOf("SECTION_ADMINISTRATOR")).toBe("ADMIN");
    expect(natureOf("COMPANY_ADMINISTRATOR")).toBe("ADMIN");
    expect(natureOf("SECTION_COMMANDER")).toBe("OPERATIONAL");
    expect(natureOf("SECTION_PLATOON_COMMANDER")).toBe("OPERATIONAL");
    expect(natureOf("COMPANY_COMMANDER")).toBe("OPERATIONAL");
    expect(POSITION_TYPES.HEAD_OF_SECTION.label).not.toBe(POSITION_TYPES.SECTION_COMMANDER.label);
  });
});

describe("DIG Administration — Technical Services and Training Wing (directive §4)", () => {
  it("9. DIG Administration → Commissioner → Deputy Commissioner → Director → Deputy Director Technical Services → School COs", () => withDb(async (db) => {
    expect(await commandChain(db, "pos_ts1_co")).toEqual(["pos_ddir_ts", "pos_dir_ts", "pos_dcomm_adm", "pos_comm_adm", "pos_dig_adm", "pos_ig"]);
  }));

  it("10. the three Training School Commanding Officers are parallel; none is placed under another", () => withDb(async (db) => {
    for (const i of [1, 2, 3]) expect(await rel(db, `pos_ts${i}_co`, "PRIMARY_COMMAND")).toEqual(["pos_ddir_ts"]);
    const names = await all<{ name: string }>(db, "SELECT name FROM org_units WHERE id IN ('org_hq_ts1','org_hq_ts2','org_hq_ts3') ORDER BY id");
    // Official names supplied by the owner (DEC-104), in the order given.
    expect(names.map((n) => n.name)).toEqual(["Lilayi Police College", "School of Public Order Maintenance (SPOM)", "Geoffrey Mukuma Paramilitary Training School (Sondela)"]);
  }));

  it("10b. placement (DEC-105): Lilayi under Service Headquarters; SPOM and Sondela are components of their Divisions", () => withDb(async (db) => {
    const parent = async (id: string) => (await one<{ p: string }>(db, "SELECT parent_id AS p FROM org_relationships WHERE child_id = ? AND effective_to IS NULL", id))!.p;
    expect(await parent("org_hq_ts1")).toBe("org_hq");
    expect(await parent("org_hq_ts2")).toBe("org_mu");
    expect(await parent("org_hq_ts3")).toBe("org_pmb");
    // The old line to the Training Wing is end-dated, not deleted.
    expect(await all(db, "SELECT id FROM org_relationships WHERE child_id = 'org_hq_ts2' AND parent_id = 'org_hq_tw' AND effective_to IS NOT NULL")).toHaveLength(1);
    // Each Division has three components: Central Administration, its school, Operations.
    for (const [div, school] of [["org_mu", "org_hq_ts2"], ["org_pmb", "org_hq_ts3"]]) {
      const kids = (await all<{ id: string }>(db, "SELECT child_id AS id FROM org_relationships r JOIN org_units o ON o.id = r.child_id WHERE r.parent_id = ? AND r.effective_to IS NULL AND o.unit_type = 'DEPARTMENT' ORDER BY child_id", div)).map((r) => r.id);
      expect(kids).toEqual([`${div}_cadm`, `${div}_ops`, school].sort());
    }
    // Scope follows the structure: SPOM is in the Mobile Unit subtree, Sondela in the Battalion's, Lilayi in neither.
    const under = async (a: string, d: string) => Boolean(await one(db, "SELECT 1 AS ok FROM org_unit_closure WHERE ancestor_id = ? AND descendant_id = ?", a, d));
    expect([await under("org_mu", "org_hq_ts2"), await under("org_pmb", "org_hq_ts3"), await under("org_hq_tw", "org_hq_ts1"), await under("org_hq", "org_hq_ts1")]).toEqual([true, true, false, true]);
    expect((await one<{ t: string }>(db, "SELECT tenant_id AS t FROM org_units WHERE id = 'org_hq_ts2'"))!.t).toBe("t_mu");
    expect((await one<{ n: string }>(db, "SELECT name AS n FROM org_units WHERE id = 'org_mu'"))!.n).toBe("Kamfinsa Mobile Unit Division");
    // Lilayi is headed by a Commandant; the school heads' superiors are not stated and stay provisional.
    expect((await one<{ t: string }>(db, "SELECT title AS t FROM command_positions WHERE id = 'pos_ts1_co'"))!.t).toBe("Commandant, Lilayi Police College");
    expect(await all(db, "SELECT id FROM reporting_relationships WHERE ended_at IS NULL AND subordinate_position_id IN ('pos_ts1_co','pos_ts2_co','pos_ts3_co') AND confirmation <> 'PENDING_CONFIRMATION'")).toEqual([]);
    // Recruits can still be registered at all three, wherever they sit.
    const { trainingSchools } = await import("@/server/domain/recruits");
    expect((await trainingSchools(db)).map((s) => s.id).sort()).toEqual(["org_hq_ts1", "org_hq_ts2", "org_hq_ts3"]);
  }));

  it("11. one common Second-in-Command reports to all three Commanding Officers", () => withDb(async (db) => {
    expect(await all(db, "SELECT id FROM command_positions WHERE position_type = 'TRAINING_SCHOOLS_2IC'")).toHaveLength(1);
    const r = await designatedRecipients(db, "pos_tw_2ic");
    expect(r.primary.map((x) => x.superior_position_id).sort()).toEqual(["pos_ts1_co", "pos_ts2_co", "pos_ts3_co"]);
    expect(await rel(db, "pos_tw_2ic", "PRIMARY_COMMAND")).toEqual([]); // not placed under any one school
  }));

  it("12. Staff Operations I, II and III, each with a Deputy, under the Second-in-Command", () => withDb(async (db) => {
    for (const n of [1, 2, 3]) {
      expect(await rel(db, `pos_tw_so${n}`, "PRIMARY_COMMAND")).toEqual(["pos_tw_2ic"]);
      expect(await rel(db, `pos_tw_dso${n}`, "PRIMARY_COMMAND")).toEqual([`pos_tw_so${n}`]);
    }
    const titles = (await all<{ title: string }>(db, "SELECT title FROM command_positions WHERE id IN ('pos_tw_so1','pos_tw_so2','pos_tw_so3') ORDER BY id")).map((t) => t.title);
    expect(titles).toEqual(["Staff Operations I – Training Operations", "Staff Operations II – Administration and Logistics", "Staff Operations III – Records, Assessment and Quality"]);
  }));

  it("13. Training Officer: primary to Staff Operations I, parallel to II and III; Deputy Training Officer under the Training Officer", () => withDb(async (db) => {
    expect(await rel(db, "pos_tw_to", "PRIMARY_COMMAND")).toEqual(["pos_tw_so1"]);
    expect(await rel(db, "pos_tw_to", "PARALLEL_REPORTING")).toEqual(["pos_tw_so2", "pos_tw_so3"]);
    expect(await rel(db, "pos_tw_dto", "PRIMARY_COMMAND")).toEqual(["pos_tw_to"]);
    expect(await commandChain(db, "pos_tw_dto")).toEqual(["pos_tw_to", "pos_tw_so1", "pos_tw_2ic"]);
  }));

  it("14. the Training Wing line holds its office by appointment and cannot instruct the Operations line", () => withDb(async (db) => {
    const to = await actor(db, "u_tw_to");
    expect(to.assignments).toHaveLength(0);
    expect((await officesHeld(db, to)).map((h) => h.positionId)).toEqual(["pos_tw_to"]);
    await expect(issueDirective(db, to, { fromPositionId: "pos_tw_to", toPositionId: "pos_mu_plt", category: "ADMIN_INSTRUCTION", subject: "Synthetic", instructions: "Synthetic instruction across lines." })).rejects.toThrow();
  }));
});

describe("recruits (directive §4.6)", () => {
  it("15. recruits sit under the Training Wing schools and are registered only by its offices", () => withDb(async (db) => {
    const to = await actor(db, "u_tw_to");
    expect(await keepsRecruitRegister(db, to)).toBe(true);
    const r = await registerRecruit(db, to, { surname: "Testcase", firstNames: "Demo Recruit", intake: "SYN-INTAKE-T", trainingUnitId: "org_hq_ts3" });
    expect(r.reference).toMatch(/^RCT-\d{4}-\d{6}$/);
    expect((await listRecruits(db, to)).some((x) => x.id === r.id)).toBe(true);
    await expect(registerRecruit(db, to, { surname: "Testcase", firstNames: "Demo Recruit", intake: "SYN-INTAKE-T", trainingUnitId: "org_mu_sec_trg" })).rejects.toThrow(/Training School/);
    const outsider = await actor(db, "u_mu_s2");
    await expect(listRecruits(db, outsider)).rejects.toThrow(/Training Wing/);
    expect(await one(db, "SELECT id FROM audit_events WHERE action = 'recruit.view' AND outcome = 'DENIED' AND actor_id = 'u_mu_s2'")).toBeTruthy();
  }));

  it("16. a recruit can never be given a back-office account", () => withDb(async (db) => {
    const cols = (await all<{ COLUMN_NAME: string }>(db, "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'recruits'")).map((c) => c.COLUMN_NAME);
    expect(cols.some((c) => /user|personnel|account|password/i.test(c))).toBe(false);
    const rec = (await one<{ reference: string }>(db, "SELECT reference FROM recruits LIMIT 1"))!;
    await expect(provisionUser(db, await actor(db, "u_plat"), { username: "demo.recruit.attempt", displayName: "Demo Recruit Attempt", positionTitle: "Recruit", serviceNumber: rec.reference })).rejects.toThrow(/registered officer/);
  }));
});

describe("officer records and sign-in (directive §6)", () => {
  it("17. every synthetic office holder has a linked officer record: service and serial number, rank, e-mail; one officer, one account", () => withDb(async (db) => {
    const p = (await one<{ service_number: string; serial_number: string; rank_code: string; email: string }>(db,
      "SELECT p.service_number, p.serial_number, p.rank_code, p.email FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = 'u_mu_seccmd'"))!;
    expect(p.service_number).toMatch(/^SYN-/);
    expect(p.serial_number).toMatch(/^SYN-S/);
    expect(p.rank_code).toBe("CI");
    expect(p.email).toMatch(/\.invalid$/);
    const pid = (await one<{ personnel_id: string }>(db, "SELECT personnel_id FROM users WHERE id = 'u_mu_seccmd'"))!.personnel_id;
    await expect(run(db, "UPDATE users SET personnel_id = ? WHERE id = 'u_mu_cst'", pid)).rejects.toThrow(/Duplicate|uq_users_personnel/);
  }));

  it("18. the service number is the sign-in identifier; role and scope are resolved from the account after sign-in", () => withDb(async (db) => {
    const sn = (await one<{ service_number: string }>(db, "SELECT p.service_number FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = 'u_mu_s2'"))!.service_number;
    const bySn = await authenticate(db, sn, SYNTHETIC_DEV_PASSWORD, "og-1");
    const byName = await authenticate(db, "demo.mu.staff2", SYNTHETIC_DEV_PASSWORD, "og-2");
    expect(bySn).toMatchObject({ ok: true, userId: "u_mu_s2" });
    expect(byName).toEqual({ ok: false, reason: "invalid" }); // no username sign-in for any account (DEC-096)
    expect(await authenticate(db, sn.toLowerCase(), SYNTHETIC_DEV_PASSWORD, "og-3")).toMatchObject({ ok: true, userId: "u_mu_s2" });
    expect((await actor(db, "u_mu_s2")).assignments.map((a) => a.roleCode)).toEqual(["DIVISION_STAFF_II"]);
    // A record that is no longer SERVING no longer signs in by service number.
    await run(db, "UPDATE personnel_records SET employment_status = 'RETIRED' WHERE service_number = ?", sn);
    expect(await authenticate(db, sn, SYNTHETIC_DEV_PASSWORD, "og-4")).toEqual({ ok: false, reason: "invalid" });
  }));
});

describe("Superadmin and the dynamic organogram (directive §8–§9)", () => {
  it("19. Superadmin stays outside the police chain", () => withDb(async (db) => {
    expect(await all(db, "SELECT id FROM command_positions WHERE mapped_role_code IN ('SUPERADMIN','HQ_TECH_ADMIN')")).toHaveLength(0);
    expect(await all(db, "SELECT a.id FROM position_appointments a JOIN role_assignments r ON r.user_id = a.user_id AND r.role_code = 'SUPERADMIN' WHERE a.ended_at IS NULL")).toHaveLength(0);
    const o = await buildOrganogram(db, await actor(db, "u_rom"));
    expect(o.technicalAccounts).toBeGreaterThan(0);
    expect(flat(o.roots).some((n) => /superadmin/i.test(n.title))).toBe(false);
  }));

  it("20. the organogram is built live: both branches under Staff II, the common Second-in-Command drawn once, filters, recruits apart", () => withDb(async (db) => {
    const ig = await actor(db, "u_rom");
    const o = await buildOrganogram(db, ig, { branch: "KMU" });
    const s2 = find(o.roots, "pos_mu_s2")!;
    expect(s2.children.map((c) => c.id)).toEqual(expect.arrayContaining(["pos_mu_a_cc", sectionOffice("org_mu_sec_sig", "hos")]));
    expect(find(o.roots, sectionOffice("org_mu_sec_sig", "hos"))!.nature).toBe("ADMIN");
    expect(find(o.roots, "pos_mu_a_cc")!.nature).toBe("OPERATIONAL");
    const adm = await buildOrganogram(db, ig, { branch: "ADMIN", nature: "ADMIN" });
    const all2ic = flat(adm.roots).filter((n) => n.id === "pos_tw_2ic");
    expect(all2ic).toHaveLength(1);
    expect(all2ic[0].commonTo).toHaveLength(3);
    expect(find(adm.roots, "pos_ddir_ts")!.children.map((c) => c.id).sort()).toEqual(["pos_ts1_co", "pos_ts2_co", "pos_ts3_co", "pos_tw_2ic"]);
    expect(adm.recruits.reduce((s, r) => s + r.in_training, 0)).toBeGreaterThan(0);
    // A change shows immediately (no static picture): appoint a holder and rebuild.
    await run(db, "INSERT INTO position_appointments (id, position_id, user_id, valid_from, authorising_ref, created_at) VALUES ('pap_t_ts2','pos_ts2_co','u_mu_cst','2025-01-01T00:00:00.000Z','SYN-T','2025-01-01T00:00:00.000Z')");
    expect(find((await buildOrganogram(db, ig, { branch: "ADMIN" })).roots, "pos_ts2_co")!.holder?.name).toBeTruthy();
  }));

  it("21. an office holder without structure permission sees only their own line; others are refused", () => withDb(async (db) => {
    const o = await buildOrganogram(db, await actor(db, "u_tw_to"));
    const ids = flat(o.roots).map((n) => n.id);
    expect(o.scoped).toBe(true);
    expect(ids).toEqual(expect.arrayContaining(["pos_tw_to", "pos_tw_dto", "pos_tw_so1", "pos_tw_2ic"]));
    expect(ids).not.toContain("pos_mu_cmd");
    await expect(buildOrganogram(db, await actor(db, "u_asset"))).rejects.toThrow(/not authorised/);
  }));
});
