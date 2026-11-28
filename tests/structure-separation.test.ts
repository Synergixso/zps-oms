/**
 * Police identity, Operations Command and Technical Services administration; functional vs operational Sections
 * (clarification of 28 Nov 2026; DEC-093 … DEC-095). Synthetic data from seed steps 020 and 021. Positive and negative.
 */
import { describe, expect, it } from "vitest";
import { all, one, run } from "@/server/db/connection";
import { appoint, appointActing, commandChain, designatedRecipients, issueDirective, officesHeld } from "@/server/domain/command";
import { areaWorkspace, companyWorkspace, fieldOffices, functionalWorkspace, platoonWorkspace } from "@/server/domain/field-command";
import { assignRole, unlockAccount } from "@/server/domain/iam";
import { hasPermission } from "@/server/domain/policy";
import { appointTechnical, technicalPostsOf, technicalStructure, type TechPost } from "@/server/domain/technical";
import { buildOrganogram } from "@/server/domain/organogram";
import { addDays, today } from "@/server/domain/core";
import { KMU_COMPANIES } from "@/server/db/seed-kmu";
import { KMU_OPERATIONAL_SECTIONS, KMU_SECTIONS, SECTION_COMMANDER_OFFICE, sectionCommanderOffice, sectionOffice } from "@/server/db/seed-organogram";
import { actor, withDb } from "./helpers";

type Db = Parameters<typeof commandChain>[0];
const superior = async (db: Db, office: string) => (await one<{ s: string }>(db,
  "SELECT superior_position_id AS s FROM reporting_relationships WHERE subordinate_position_id = ? AND relationship_type = 'PRIMARY_COMMAND' AND ended_at IS NULL", office))?.s;
const flatTech = (p: TechPost[]): TechPost[] => p.flatMap((x) => [x, ...flatTech(x.children)]);
const D = (from: string, to: string) => ({ fromPositionId: from, toPositionId: to, category: "ADMIN_INSTRUCTION" as const, subject: "Synthetic instruction", instructions: "Synthetic administrative instruction for the test." });

describe("functional and operational Sections (§3)", () => {
  it("1. the four functional and five operational Sections are classified and sit directly under the Mobile Unit, never under a Company", () => withDb(async (db) => {
    const rows = await all<{ id: string; name: string; section_class: string; parent: string; synthetic: number }>(db,
      `SELECT o.id, o.name, o.section_class, r.parent_id AS parent, o.synthetic FROM org_units o JOIN org_relationships r ON r.child_id = o.id AND r.effective_to IS NULL WHERE o.section_class IS NOT NULL ORDER BY o.id`);
    expect(rows.filter((r) => r.section_class === "FUNCTIONAL").map((r) => r.id).sort()).toEqual(KMU_SECTIONS.map(([id]) => id).sort());
    expect(rows.filter((r) => r.section_class === "OPERATIONAL").map((r) => r.name).sort()).toEqual(["16 Feet Section", "B/Mountain Section", "Mindolo Section", "Mopani Section", "SAFF Section"]);
    expect(rows.every((r) => r.parent === "org_mu" && r.synthetic === 0)).toBe(true);
    // The database refuses a classification on anything that is not a Section.
    await expect(run(db, "UPDATE org_units SET section_class = 'FUNCTIONAL' WHERE id = 'org_mu_a'")).rejects.toThrow();
  }));

  it("2. Section Commanders exist only on operational Sections; Heads of Section only on functional Sections", () => withDb(async (db) => {
    const placed = await all<{ position_type: string; section_class: string }>(db,
      "SELECT DISTINCT p.position_type, o.section_class FROM command_positions p JOIN org_units o ON o.id = p.org_unit_id WHERE p.position_type IN ('SECTION_COMMANDER','HEAD_OF_SECTION','DEPUTY_HEAD_OF_SECTION','SECTION_ADMINISTRATOR') AND p.status = 'ACTIVE'");
    for (const p of placed) expect(p.section_class).toBe(p.position_type === "SECTION_COMMANDER" ? "OPERATIONAL" : "FUNCTIONAL");
    for (const [id] of KMU_OPERATIONAL_SECTIONS) expect(await one(db, "SELECT id FROM command_positions WHERE id = ?", sectionCommanderOffice(id))).toBeTruthy();
  }));

  it("3. Platoon and Section Commanders are operational peers; neither is the parent of the other", () => withDb(async (db) => {
    const plt = await superior(db, "pos_mu_plt");
    for (const [id] of KMU_OPERATIONAL_SECTIONS) {
      expect(await superior(db, sectionCommanderOffice(id))).toBe(plt);
      expect(await commandChain(db, sectionCommanderOffice(id))).not.toContain("pos_mu_plt");
    }
    expect(await commandChain(db, "pos_mu_plt")).not.toContain(SECTION_COMMANDER_OFFICE);
  }));

  it("4. Company Commanders and Heads of functional Sections remain parallel under Staff II", () => withDb(async (db) => {
    for (const [id] of KMU_COMPANIES) expect(await superior(db, `pos_mu_${id.replace(/^org_mu_/, "")}_cc`)).toBe("pos_mu_s2");
    for (const [id] of KMU_SECTIONS) expect(await superior(db, sectionOffice(id, "hos"))).toBe("pos_mu_s2");
  }));

  it("5. a Head of Section and a Section Commander get different workspaces and permissions", () => withDb(async (db) => {
    const head = await actor(db, "u_mu_hos_sig"), scmd = await actor(db, "u_mu_seccmd");
    expect((await fieldOffices(db, head, "functional")).map((h) => h.positionId)).toEqual([sectionOffice("org_mu_sec_sig", "hos")]);
    expect(await fieldOffices(db, head, "platoon")).toEqual([]);
    expect((await fieldOffices(db, scmd, "platoon")).map((h) => h.positionId)).toEqual([SECTION_COMMANDER_OFFICE]);
    expect(await fieldOffices(db, scmd, "functional")).toEqual([]);
    const f = await functionalWorkspace(db, head, sectionOffice("org_mu_sec_sig", "hos"));
    expect(f.section.section_class).toBe("FUNCTIONAL");
    expect(f.offices.map((o) => o.position_type)).toEqual(["HEAD_OF_SECTION", "DEPUTY_HEAD_OF_SECTION", "SECTION_ADMINISTRATOR"]);
    // The Head of Section cannot open the operational workspace (no attendance register), nor the reverse.
    await expect(platoonWorkspace(db, head, SECTION_COMMANDER_OFFICE)).rejects.toThrow();
    await expect(functionalWorkspace(db, scmd, sectionOffice("org_mu_sec_sig", "hos"))).rejects.toThrow();
    expect((await platoonWorkspace(db, scmd, SECTION_COMMANDER_OFFICE)).office.title).toBe("Section Commander, Mindolo Section");
  }));
});

describe("Area Commander (§5)", () => {
  it("6. the Area Commander holds the office by appointment and does not inherit Company Commander permissions", () => withDb(async (db) => {
    const area = await actor(db, "u_mu_acoy");
    expect(area.assignments.map((a) => a.roleCode)).not.toContain("COMPANY_COMMANDER");
    expect(hasPermission(area, "personnel.edit")).toBe(false);
    expect((await officesHeld(db, area)).map((h) => h.positionType)).toEqual(["AREA_COMMANDER"]);
    expect((await areaWorkspace(db, area, "pos_mu_area_a")).platoons.length).toBe(6);
    await expect(companyWorkspace(db, area, "pos_mu_a_cc")).rejects.toThrow();
    await expect(platoonWorkspace(db, area, "pos_mu_plt")).rejects.toThrow();
    // History kept: the earlier role is revoked with a reason, not deleted.
    expect(await one(db, "SELECT id FROM role_assignments WHERE user_id = 'u_mu_acoy' AND role_code = 'COMPANY_COMMANDER' AND revoked_at IS NOT NULL AND revoke_reason LIKE 'DEC-095%'")).toBeTruthy();
  }));
});

describe("Technical Services and System Administration (§1–§2)", () => {
  it("7. technical posts at Headquarters, Division, Formation, District and Station report up to the Director – Technical Services", () => withDb(async (db) => {
    const t = await technicalStructure(db, await actor(db, "u_plat"));
    expect(t.director?.id).toBe("pos_dir_ts");
    const posts = flatTech(t.roots);
    expect(new Set(posts.map((p) => p.level))).toEqual(new Set(["HQ", "DIVISION", "FORMATION", "DISTRICT", "STATION"]));
    expect(posts.every((p) => p.confirmation === "PENDING_CONFIRMATION")).toBe(true);
    expect(t.roots.map((r) => r.id).sort()).toEqual(["tp_hq_platform", "tp_hq_sysadmin"]);
    expect((await one<{ o: string }>(db, "SELECT reports_to_office_id AS o FROM technical_posts WHERE id = 'tp_hq_sysadmin'"))!.o).toBe("pos_dir_ts");
    // Every holder is a Police officer (linked officer record with service number and rank) with technical roles only.
    for (const h of posts.flatMap((p) => p.holders)) {
      expect(h.serviceNumber).toMatch(/^SYN-/);
      expect(h.rank).toBeTruthy();
      expect(h.roles.every((r) => ["SUPERADMIN", "HQ_TECH_ADMIN", "UNIT_TECH_ADMIN", "DISTRICT_TECH_ADMIN", "STATION_TECH_ADMIN"].includes(r))).toBe(true);
    }
  }));

  it("8. technical access follows the technical scope: a District System Administrator supports its District only", () => withDb(async (db) => {
    const kit = await actor(db, "u_kit_tech");
    await unlockAccount(db, kit, "u_kitc_ops"); // inside Kitwe District
    await expect(unlockAccount(db, kit, "u_lsk_cmd")).rejects.toThrow(); // Lusaka: neutral not-found
    expect(await one(db, "SELECT id FROM audit_events WHERE actor_id = 'u_kit_tech' AND action = 'authz.denied:user.support' AND outcome = 'DENIED'")).toBeTruthy();
    // Its view of the technical structure is its own line, not the whole Service.
    const t = await technicalStructure(db, kit);
    expect(t.scoped).toBe(true);
    expect(flatTech(t.roots).map((p) => p.id)).not.toContain("tp_mu_sysadmin");
    expect((await technicalPostsOf(db, "u_kit_tech")).map((p) => p.id)).toEqual(["tp_kit_sysadmin"]);
  }));

  it("9. a technical administrator cannot acquire operational command authority through the technical role", () => withDb(async (db) => {
    const plat = await actor(db, "u_plat"), manager = await actor(db, "u_hqc");
    expect(await officesHeld(db, plat)).toEqual([]);
    await expect(issueDirective(db, plat, D("pos_ig", "pos_dig_ops"))).rejects.toThrow();
    await expect(appoint(db, manager, { positionId: sectionCommanderOffice("org_mu_os_bmtn"), userId: "u_plat", authorisingRef: "SYN-T" })).rejects.toThrow(/Technical administrators/);
    await expect(appointActing(db, await actor(db, "u_mu_cmd"), { positionId: "pos_mu_cmd", actingUserId: "u_mu_tech", validFrom: today(), validTo: addDays(today(), 3), actions: ["ACKNOWLEDGE"], authorisingRef: "SYN-T" })).rejects.toThrow(/Technical administrators/);
    // Superadmin cannot give itself or another technical account an operational role (separation of duties)...
    await expect(assignRole(db, plat, { userId: "u_plat", roleCode: "INSPECTOR_GENERAL", orgUnitId: "org_hq", justification: "Synthetic attempt at self-elevation." })).rejects.toThrow();
    await expect(assignRole(db, plat, { userId: "u_sec", roleCode: "DIG_OPERATIONS", orgUnitId: "org_hq", justification: "Synthetic attempt to combine roles." })).rejects.toThrow(/separation of duties/);
    expect(await one(db, "SELECT id FROM audit_events WHERE actor_id = 'u_plat' AND action = 'iam.grant.assign' AND outcome = 'DENIED' AND details LIKE '%separation_of_duties%'")).toBeTruthy();
    // ...and the technical structure itself confers nothing: Superadmin holds no business permission.
    for (const p of ["personnel.view", "request.assign", "command.structure.manage", "training.view"] as const) expect(hasPermission(plat, p)).toBe(false);
  }));

  it("10. an operational commander does not acquire technical administration automatically, and cannot be given it", () => withDb(async (db) => {
    const plt = await actor(db, "u_mu_plt"), plat = await actor(db, "u_plat");
    for (const p of ["platform.configure", "platform.operate", "user.support", "grant.assign"] as const) expect(hasPermission(plt, p)).toBe(false);
    await expect(assignRole(db, plat, { userId: "u_mu_plt", roleCode: "UNIT_TECH_ADMIN", orgUnitId: "org_mu", justification: "Synthetic attempt to give a commander technical access." })).rejects.toThrow(/separation of duties/);
    expect(await technicalPostsOf(db, "u_mu_plt")).toEqual([]);
    await expect(appointTechnical(db, plat, { postId: "tp_mu_sysadmin", userId: "u_mu_plt", authorisingRef: "SYN-T" })).rejects.toThrow(/technical administration roles/);
    // Only a national platform administrator records technical appointments.
    await expect(appointTechnical(db, await actor(db, "u_cb_tech"), { postId: "tp_kit_sysadmin", userId: "u_kit_tech", authorisingRef: "SYN-T" })).rejects.toThrow();
  }));

  it("11. the organogram shows the technical structure separately; technical administrators never see the Operations Command chain", () => withDb(async (db) => {
    const ig = await buildOrganogram(db, await actor(db, "u_rom"));
    expect(ig.technical?.roots.length).toBeGreaterThan(0);
    const cmdIds = JSON.stringify(ig.roots);
    expect(cmdIds).not.toMatch(/tp_hq_|Superadmin|System Administrator/);
    const tech = await buildOrganogram(db, await actor(db, "u_cb_tech"));
    expect(tech.commandVisible).toBe(false);
    expect(tech.roots).toEqual([]);
    expect(flatTech(tech.technical!.roots).map((p) => p.id)).toEqual(expect.arrayContaining(["tp_cb_sysadmin", "tp_kit_sysadmin"]));
  }));
});

describe("history, affiliation and cross-organisational access (§6–§8)", () => {
  it("12. a succession of appointments keeps the history and does not change the reporting relationships", () => withDb(async (db) => {
    const office = sectionCommanderOffice("org_mu_os_saff");
    const before = await designatedRecipients(db, office);
    const manager = await actor(db, "u_hqc");
    await appoint(db, manager, { positionId: office, userId: "u_mu_seccmd", authorisingRef: "SYN-T1" });
    await appoint(db, manager, { positionId: office, userId: "u_mu_cst", authorisingRef: "SYN-T2" });
    expect(await designatedRecipients(db, office)).toEqual(before);
    expect(await all(db, "SELECT id FROM position_appointments WHERE position_id = ?", office)).toHaveLength(2);
    expect((await officesHeld(db, await actor(db, "u_mu_seccmd"))).map((h) => h.positionId)).toEqual([SECTION_COMMANDER_OFFICE]); // SAFF ended on succession
  }));

  it("13. a Detachment keeps its permanent Company affiliation; its geographical District is recorded separately", () => withDb(async (db) => {
    const hq5 = (await one<{ parent: string; geo: string | null; station: string }>(db,
      "SELECT r.parent_id AS parent, o.geographic_unit_id AS geo, o.duty_station AS station FROM org_units o JOIN org_relationships r ON r.child_id = o.id AND r.effective_to IS NULL WHERE o.id = 'org_mu_hq5'"))!;
    expect(hq5).toEqual({ parent: "org_mu_hq", geo: "org_cb_kitwe", station: "Kitwe, Copperbelt Province" });
    // The District association grants the District nothing over the Detachment.
    expect(await commandChain(db, "pos_mu_hq5_dc")).not.toContain("pos_kit_oc");
  }));

  it("14. cross-organisational access is refused server-side", () => withDb(async (db) => {
    const head = await actor(db, "u_mu_hos_sig");
    await expect(functionalWorkspace(db, head, sectionOffice("org_mu_sec_ts", "hos"))).rejects.toThrow(); // another Section
    expect(await one(db, "SELECT id FROM audit_events WHERE actor_id = 'u_mu_hos_sig' AND action = 'field.functional.view' AND outcome = 'DENIED'")).toBeTruthy();
    await expect(technicalStructure(db, head)).rejects.toThrow(/not authorised/);
    await expect(buildOrganogram(db, await actor(db, "u_asset"))).rejects.toThrow(/not authorised/);
  }));
});
