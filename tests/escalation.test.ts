/**
 * Identity, self-appointment and privilege-escalation review (outstanding-issue directive of 29 Nov 2026; DEC-096,
 * DEC-097). Every path is exercised at the domain layer — the same functions the server actions and routes call —
 * with manipulated identifiers, as a direct request would send them. Synthetic data only.
 */
import { describe, expect, it } from "vitest";
import { all, one, run } from "@/server/db/connection";
import { addRelationship, appoint, appointActing, endRelationship, officesHeld } from "@/server/domain/command";
import { assignRole, grantDelegation, issueTemporaryPassword, provisionUser, setUserStatus, unlockAccount } from "@/server/domain/iam";
import { authenticate } from "@/server/domain/auth";
import { listPersonnel } from "@/server/domain/personnel";
import { loadActor } from "@/server/domain/policy";
import { technicalPostsOf, technicalStructure } from "@/server/domain/technical";
import { SYNTHETIC_DEV_PASSWORD } from "@/server/db/constants";
import { addDays, today } from "@/server/domain/core";
import { actor, withDb } from "./helpers";

type Db = Parameters<typeof officesHeld>[0];
const sn = async (db: Db, userId: string) => (await one<{ s: string }>(db, "SELECT p.service_number AS s FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = ?", userId))!.s;
const denied = (db: Db, actorId: string, action: string, reason?: string) => one(db,
  `SELECT id FROM audit_events WHERE actor_id = ? AND action = ? AND outcome = 'DENIED'${reason ? " AND details LIKE ?" : ""}`, actorId, action, ...(reason ? [`%${reason}%`] : []));
const unlinkedServingOfficer = async (db: Db) => (await one<{ s: string }>(db,
  "SELECT p.service_number AS s FROM personnel_records p LEFT JOIN users u ON u.personnel_id = p.id WHERE u.id IS NULL AND p.employment_status = 'SERVING' ORDER BY p.id LIMIT 1"))!.s;

describe("Service Number authentication for every officer (§3)", () => {
  it("1. every account is linked to a unique officer record; technical administrators included", () => withDb(async (db) => {
    expect(await all(db, "SELECT id FROM users WHERE personnel_id IS NULL")).toEqual([]);
    const dup = await one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM (SELECT personnel_id FROM users GROUP BY personnel_id HAVING COUNT(*) > 1) d");
    expect(Number(dup!.n)).toBe(0);
    const other = await one<{ id: string }>(db, "SELECT id FROM personnel_records WHERE id <> (SELECT personnel_id FROM users WHERE id = 'u_plat') LIMIT 1");
    await expect(run(db, "UPDATE personnel_records SET service_number = ? WHERE id = ?", await sn(db, "u_plat"), other!.id)).rejects.toThrow(/Duplicate/);
  }));

  it("2. technical administrators and Superadmin sign in with their service number; a username is not accepted", () => withDb(async (db) => {
    for (const u of ["u_plat", "u_sec", "u_cb_tech", "u_kit_tech", "u_mu_plt"]) {
      const r = await authenticate(db, await sn(db, u), SYNTHETIC_DEV_PASSWORD, `c_${u}`);
      expect(r).toMatchObject({ ok: true, userId: u });
    }
    expect(await authenticate(db, "demo.platform.admin", SYNTHETIC_DEV_PASSWORD, "c_user")).toEqual({ ok: false, reason: "invalid" });
    expect(await authenticate(db, "demo.kitwe.commander", SYNTHETIC_DEV_PASSWORD, "c_user2")).toEqual({ ok: false, reason: "invalid" });
  }));

  it("3. an account without a linked serving officer record cannot sign in or use a session", () => withDb(async (db) => {
    const s = await sn(db, "u_kit_tech");
    await run(db, "UPDATE users SET personnel_id = NULL WHERE id = 'u_kit_tech'");
    expect((await authenticate(db, s, SYNTHETIC_DEV_PASSWORD, "c_unl")).ok).toBe(false);
    expect(await loadActor(db, "u_kit_tech")).toBeNull();
    expect(await one(db, "SELECT id FROM audit_events WHERE action = 'auth.signin' AND outcome = 'DENIED' AND details LIKE '%unknown_account%'")).toBeTruthy();
  }));

  it("4. a suspended account or an officer who is no longer serving cannot sign in", () => withDb(async (db) => {
    const s = await sn(db, "u_cb_tech");
    await setUserStatus(db, await actor(db, "u_plat"), "u_cb_tech", "SUSPENDED", "Synthetic suspension test");
    expect(await authenticate(db, s, SYNTHETIC_DEV_PASSWORD, "c_sus")).toEqual({ ok: false, reason: "inactive" });
    const s2 = await sn(db, "u_kit_tech");
    await run(db, "UPDATE personnel_records SET employment_status = 'RETIRED' WHERE id = (SELECT personnel_id FROM users WHERE id = 'u_kit_tech')");
    expect((await authenticate(db, s2, SYNTHETIC_DEV_PASSWORD, "c_ret")).ok).toBe(false);
    expect(await loadActor(db, "u_kit_tech")).toBeNull();
  }));

  it("5. provisioning requires a serving officer's service number; one officer, one account", () => withDb(async (db) => {
    const plat = await actor(db, "u_plat");
    await expect(provisionUser(db, plat, { username: "demo.no.identity", displayName: "Demo No Identity", positionTitle: "Synthetic officer" })).rejects.toThrow(/service number/i);
    await expect(provisionUser(db, plat, { username: "demo.dup.identity", displayName: "Demo Duplicate", positionTitle: "Synthetic officer", serviceNumber: await sn(db, "u_mu_plt") })).rejects.toThrow(/already has an account/);
    const id = await provisionUser(db, plat, { username: "demo.new.officer", displayName: "Demo New Officer", positionTitle: "Synthetic officer", serviceNumber: await unlinkedServingOfficer(db) });
    expect((await one<{ p: string | null }>(db, "SELECT personnel_id AS p FROM users WHERE id = ?", id))!.p).toBeTruthy();
  }));

  it("6. a transfer changes the effective scope, never the officer's identity or sign-in", () => withDb(async (db) => {
    const s = await sn(db, "u_kit_tech");
    const pid = (await one<{ p: string }>(db, "SELECT personnel_id AS p FROM users WHERE id = 'u_kit_tech'"))!.p;
    await run(db, "UPDATE personnel_records SET home_unit_id = 'org_lsk' WHERE id = ?", pid);
    expect(await authenticate(db, s, SYNTHETIC_DEV_PASSWORD, "c_tr")).toMatchObject({ ok: true, userId: "u_kit_tech" });
    expect((await one<{ p: string }>(db, "SELECT personnel_id AS p FROM users WHERE id = 'u_kit_tech'"))!.p).toBe(pid);
  }));
});

describe("Superadmin and technical administrators cannot acquire command authority (§4)", () => {
  it("7. no technical administrator can record any command appointment, for itself or anyone", () => withDb(async (db) => {
    for (const u of ["u_plat", "u_org", "u_sec", "u_cb_tech", "u_mu_tech", "u_kit_tech"]) {
      const a = await actor(db, u);
      for (const office of ["pos_ig", "pos_dig_ops", "pos_mu_cmd", "pos_mu_hq_cc", "pos_mu_area_a", "pos_mu_os_mindolo_scmd", "pos_mu_plt"]) {
        await expect(appoint(db, a, { positionId: office, userId: u, authorisingRef: "SYN-ESC" })).rejects.toThrow();
      }
      expect(await officesHeld(db, a)).toEqual([]);
    }
    expect(await one(db, "SELECT id FROM position_appointments WHERE user_id IN ('u_plat','u_org','u_sec','u_cb_tech','u_mu_tech','u_kit_tech') AND ended_at IS NULL")).toBeUndefined();
    expect(await denied(db, "u_plat", "authz.denied:command.structure.manage")).toBeTruthy();
  }));

  it("8. the holder of command-structure authority cannot appoint itself, even with a disguised identifier", () => withDb(async (db) => {
    const comm = await actor(db, "u_hqc");
    for (const self of ["u_hqc", "u_hqc ", "U_HQC", " u_hqc"]) {
      await expect(appoint(db, comm, { positionId: "pos_ig", userId: self, authorisingRef: "SYN-ESC" })).rejects.toThrow();
    }
    expect(await one(db, "SELECT id FROM position_appointments WHERE position_id = 'pos_ig' AND user_id <> 'u_rom' AND ended_at IS NULL")).toBeUndefined();
    expect(await denied(db, "u_hqc", "command.appoint", "self_appointment")).toBeTruthy();
    // ...nor make itself acting in any office.
    await expect(appointActing(db, comm, { positionId: "pos_mu_cmd", actingUserId: "u_hqc", validFrom: today(), validTo: addDays(today(), 3), actions: ["ACKNOWLEDGE"], authorisingRef: "SYN-ESC" })).rejects.toThrow(/yourself/);
  }));

  it("9. no one changes the reporting relationships of an office they hold", () => withDb(async (db) => {
    const comm = await actor(db, "u_hqc");
    await expect(addRelationship(db, comm, { subordinatePositionId: "pos_comm", superiorPositionId: "pos_dig_adm", relationshipType: "PARALLEL_REPORTING", authorisingRef: "SYN-ESC" })).rejects.toThrow(/office you hold/);
    await expect(addRelationship(db, comm, { subordinatePositionId: "pos_cb_s1", superiorPositionId: "pos_comm", relationshipType: "PARALLEL_REPORTING", authorisingRef: "SYN-ESC" })).rejects.toThrow(/office you hold/);
    const own = (await one<{ id: string }>(db, "SELECT id FROM reporting_relationships WHERE subordinate_position_id = 'pos_comm' AND ended_at IS NULL LIMIT 1"))!.id;
    await expect(endRelationship(db, comm, own, "Synthetic attempt to detach")).rejects.toThrow(/office you hold/);
    expect(await denied(db, "u_hqc", "command.relationship.add", "own_office")).toBeTruthy();
  }));

  it("10. no administrator changes its own access, even with a disguised identifier", () => withDb(async (db) => {
    for (const [u, role, org] of [["u_plat", "INSPECTOR_GENERAL", "org_hq"], ["u_sec", "SUPERADMIN", "org_hq"]] as const) {
      const a = await actor(db, u);
      for (const self of [u, `${u} `, u.toUpperCase(), ` ${u}`]) {
        await expect(assignRole(db, a, { userId: self, roleCode: role, orgUnitId: org, justification: "Synthetic manipulated payload" })).rejects.toThrow();
      }
      expect(await one(db, "SELECT id FROM role_assignments WHERE user_id = ? AND role_code = ? AND revoked_at IS NULL", u, role)).toBeUndefined();
    }
    await expect(grantDelegation(db, await actor(db, "u_plat"), { userId: "U_PLAT ", orgUnitId: "org_hq", domain: "ADMIN_REQUEST", approvalRef: "SYN-ESC-1" } as never)).rejects.toThrow();
    await expect(setUserStatus(db, await actor(db, "u_plat"), "U_PLAT", "ACTIVE", "Synthetic manipulated payload")).rejects.toThrow();
  }));

  it("11. an administrator cannot create an account and then control both its credential and its operational access", () => withDb(async (db) => {
    const plat = await actor(db, "u_plat"), org = await actor(db, "u_org");
    const id = await provisionUser(db, plat, { username: "demo.esc.proxy", displayName: "Demo Proxy Account", positionTitle: "Synthetic officer", serviceNumber: await unlinkedServingOfficer(db) });
    // The provisioning administrator cannot grant it an operational role...
    await expect(assignRole(db, plat, { userId: id, roleCode: "COMMISSIONER_OPS_HQ", orgUnitId: "org_hq", justification: "Synthetic proxy-account attempt" })).rejects.toThrow(/another administrator/);
    expect(await denied(db, "u_plat", "iam.grant.assign", "four_eyes")).toBeTruthy();
    // ...and once another administrator has, the provisioning administrator cannot issue its password.
    await assignRole(db, org, { userId: id, roleCode: "COMMISSIONER_OPS_HQ", orgUnitId: "org_hq", justification: "Synthetic authorised grant (second administrator)" });
    await expect(issueTemporaryPassword(db, plat, id)).rejects.toThrow(/another administrator/);
    await expect(issueTemporaryPassword(db, org, id)).rejects.toThrow(/another administrator/);
    // A third administrator may: the password goes to the officer, who is notified and must change it.
    const pw = await issueTemporaryPassword(db, await actor(db, "u_sec"), id);
    expect(pw.length).toBeGreaterThan(8);
    expect(await one(db, "SELECT id FROM notifications WHERE user_id = ? AND title LIKE 'Temporary password%'", id)).toBeTruthy();
    // An administrator who issued an outstanding temporary password cannot then grant operational access.
    const id2 = await provisionUser(db, org, { username: "demo.esc.proxy2", displayName: "Demo Proxy Two", positionTitle: "Synthetic officer", serviceNumber: await unlinkedServingOfficer(db) });
    await issueTemporaryPassword(db, plat, id2);
    await expect(assignRole(db, plat, { userId: id2, roleCode: "OC_DISTRICT", orgUnitId: "org_cb_kitwe", justification: "Synthetic proxy-account attempt" })).rejects.toThrow(/another administrator/);
  }));

  it("12. an operational role is never granted to an account without a serving officer record", () => withDb(async (db) => {
    await run(db, "UPDATE users SET personnel_id = NULL WHERE id = 'u_kitc_ops'");
    await expect(assignRole(db, await actor(db, "u_org"), { userId: "u_kitc_ops", roleCode: "OIC_STATION_GD", orgUnitId: "org_cb_kitwe_central", justification: "Synthetic unlinked-account grant" })).rejects.toThrow(/serving officer/);
  }));
});

describe("technical workspaces by scope (§7)", () => {
  const SCOPES: Array<[string, string, string, string]> = [
    ["u_sec", "tp_hq_sysadmin", "u_lsk_cmd", ""],
    ["u_cb_tech", "tp_cb_sysadmin", "u_kitc_ops", "u_lsk_cmd"],
    ["u_mu_tech", "tp_mu_sysadmin", "u_mu_plt", "u_kitc_ops"],
    ["u_kit_tech", "tp_kit_sysadmin", "u_kitc_ops", "u_mufulira_cmd"],
    ["u_kitc_tech", "tp_kitc_sysadmin", "u_kitc_ops", "u_kit_cmd"],
  ];
  it("13. each administrator sees its own technical appointment and supports accounts only inside its technical scope", () => withDb(async (db) => {
    for (const [u, post, inside, outside] of SCOPES) {
      const a = await actor(db, u);
      expect((await technicalPostsOf(db, u)).map((p) => p.id)).toEqual([post]);
      expect((await technicalStructure(db, a)).roots.length).toBeGreaterThan(0);
      await unlockAccount(db, a, inside);
      if (outside && await one(db, "SELECT id FROM users WHERE id = ?", outside)) await expect(unlockAccount(db, a, outside)).rejects.toThrow();
      expect(await one(db, "SELECT id FROM audit_events WHERE actor_id = ? AND action = 'iam.user.unlock'", u)).toBeTruthy();
    }
  }));

  it("14. technical administrators cannot read restricted operational records by direct request", () => withDb(async (db) => {
    for (const [u] of SCOPES) await expect(listPersonnel(db, await actor(db, u))).rejects.toThrow(/not authorised/);
  }));
});

describe("Service decisions held pending, configurable and deny-by-default (#19, §5, §8)", () => {
  it("15. Decision A: the school names are confirmed (DEC-104); the common Second-in-Command stays provisional", () => withDb(async (db) => {
    const schools = await all<{ name: string; c: number; base: string }>(db, "SELECT name, name_confirmed AS c, duty_station AS base FROM org_units WHERE id IN ('org_hq_ts1','org_hq_ts2','org_hq_ts3') ORDER BY id");
    expect(schools).toEqual([
      { name: "Lilayi Police College", c: 1, base: "Lusaka" },
      { name: "School of Public Order Maintenance (SPOM)", c: 1, base: "Kamfinsa, Kitwe" },
      { name: "Geofrey Mukuma Paramilitary Training School (Sondela)", c: 1, base: "Kafue, Lusaka" },
    ]);
    expect((await all<{ title: string }>(db, "SELECT title FROM command_positions WHERE id IN ('pos_ts1_co','pos_ts2_co','pos_ts3_co') ORDER BY id")).map((r) => r.title))
      .toEqual(["Commanding Officer, Lilayi Police College", "Commanding Officer, School of Public Order Maintenance (SPOM)", "Commanding Officer, Geofrey Mukuma Paramilitary Training School (Sondela)"]);
    expect((await one<{ c: string }>(db, "SELECT confirmation AS c FROM command_positions WHERE id = 'pos_tw_2ic'"))!.c).toBe("PENDING_CONFIRMATION");
    expect(await all(db, "SELECT id FROM reporting_relationships WHERE ended_at IS NULL AND (subordinate_position_id = 'pos_tw_2ic' OR superior_position_id = 'pos_tw_2ic') AND confirmation <> 'PENDING_CONFIRMATION'")).toEqual([]);
    // Staff Operations I–III, their deputies, the Training Officer and Deputy stay distinct offices.
    const ids = ["pos_tw_so1", "pos_tw_so2", "pos_tw_so3", "pos_tw_dso1", "pos_tw_dso2", "pos_tw_dso3", "pos_tw_to", "pos_tw_dto"];
    expect(await all(db, `SELECT id FROM command_positions WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids)).toHaveLength(8);
    const { buildOrganogram } = await import("@/server/domain/organogram");
    const flat = (n: { id: string; pending: string[]; children: never[] }[]): { id: string; pending: string[] }[] => n.flatMap((x) => [x, ...flat(x.children)]);
    const o = await buildOrganogram(db, await actor(db, "u_rom"));
    expect(flat(o.roots as never).find((n) => n.id === "pos_tw_2ic")!.pending.length).toBeGreaterThan(0);
  }));

  it("16. Decision B: each Section Commander's superior line is provisional, outside every Company, and changed only by a dated record", () => withDb(async (db) => {
    const rows = await all<{ s: string; sup: string; c: string }>(db,
      `SELECT r.subordinate_position_id AS s, r.superior_position_id AS sup, r.confirmation AS c FROM reporting_relationships r JOIN command_positions p ON p.id = r.subordinate_position_id
        WHERE p.position_type = 'SECTION_COMMANDER' AND r.ended_at IS NULL AND r.relationship_type = 'PRIMARY_COMMAND' ORDER BY s`);
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => r.c === "PENDING_CONFIRMATION" && r.sup === "pos_mu_area_a")).toBe(true);
    const { commandChain } = await import("@/server/domain/command");
    for (const r of rows) expect((await commandChain(db, r.s)).some((p) => /^pos_mu_[a-d]_cc$|^pos_mu_hq_cc$/.test(p))).toBe(false);
    // When the Service confirms another superior, an authorised officer ends the line (kept as history) and records the new one.
    const comm = await actor(db, "u_hqc");
    const rel = (await one<{ id: string }>(db, "SELECT id FROM reporting_relationships WHERE subordinate_position_id = 'pos_mu_os_mopani_scmd' AND relationship_type = 'PRIMARY_COMMAND' AND ended_at IS NULL"))!.id;
    await endRelationship(db, comm, rel, "Synthetic: superior confirmed by the Service (test only)");
    await addRelationship(db, comm, { subordinatePositionId: "pos_mu_os_mopani_scmd", superiorPositionId: "pos_mu_s2", relationshipType: "PRIMARY_COMMAND", authorisingRef: "SYN-DEC-B-TEST" });
    expect(await one(db, "SELECT id FROM reporting_relationships WHERE id = ? AND ended_at IS NOT NULL", rel)).toBeTruthy();
  }));

  it("17. Decisions C and D: technical post titles are proposed only; one account never combines technical and operational access", () => withDb(async (db) => {
    expect(await all(db, "SELECT id FROM technical_posts WHERE confirmation <> 'PENDING_CONFIRMATION'")).toEqual([]);
    const org = await actor(db, "u_org");
    await expect(assignRole(db, org, { userId: "u_cb_tech", roleCode: "OC_DISTRICT", orgUnitId: "org_cb_kitwe", justification: "Synthetic dual-role attempt" })).rejects.toThrow(/separation of duties/);
    await expect(assignRole(db, org, { userId: "u_kit_cmd", roleCode: "DISTRICT_TECH_ADMIN", orgUnitId: "org_cb_kitwe", justification: "Synthetic dual-role attempt" })).rejects.toThrow(/separation of duties/);
    // One officer, one identity: a second account for the same officer is refused.
    await expect(provisionUser(db, org, { username: "demo.kitwe.second", displayName: "Demo Second Account", positionTitle: "Synthetic", serviceNumber: await sn(db, "u_kit_cmd") })).rejects.toThrow(/already has an account/);
  }));

  it("18. every functional Section has its own workspace; a Head of Section and a Section Commander never get each other's", () => withDb(async (db) => {
    const { functionalWorkspace, platoonWorkspace } = await import("@/server/domain/field-command");
    const { sectionOffice, SECTION_COMMANDER_OFFICE } = await import("@/server/db/seed-organogram");
    const comm = await actor(db, "u_hqc");
    for (const s of ["org_mu_sec_ts", "org_mu_sec_band", "org_mu_sec_trg"]) {
      const officer = (await one<{ id: string }>(db, "SELECT u.id FROM users u JOIN role_assignments a ON a.user_id = u.id AND a.revoked_at IS NULL AND a.role_code = 'SECTION_HEAD' LEFT JOIN position_appointments x ON x.user_id = u.id AND x.ended_at IS NULL WHERE x.id IS NULL ORDER BY u.id LIMIT 1"))!.id;
      await appoint(db, comm, { positionId: sectionOffice(s, "hos"), userId: officer, authorisingRef: "SYN-FUNC-TEST" });
      const w = await functionalWorkspace(db, await actor(db, officer), sectionOffice(s, "hos"));
      expect(w.section).toMatchObject({ id: s, section_class: "FUNCTIONAL" });
      expect(w.offices.map((o) => o.position_type)).toEqual(["HEAD_OF_SECTION", "DEPUTY_HEAD_OF_SECTION", "SECTION_ADMINISTRATOR"]);
      expect(w.superiors.map((x: { id?: string; positionId?: string }) => x.id ?? x.positionId)).toContain("pos_mu_s2");
      expect(typeof w.strength).toBe("number");
      await expect(platoonWorkspace(db, await actor(db, officer), sectionOffice(s, "hos"))).rejects.toThrow();
      await run(db, "UPDATE position_appointments SET ended_at = NOW() WHERE user_id = ? AND ended_at IS NULL", officer);
    }
    await expect(functionalWorkspace(db, await actor(db, "u_mu_seccmd"), SECTION_COMMANDER_OFFICE)).rejects.toThrow();
  }));
});
