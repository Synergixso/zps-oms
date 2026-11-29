/**
 * Beta environment reset, fresh provisioning, platform owner, Service Numbers, officer lifecycle and Technical Services
 * support (beta environment reset directive of 29 Nov 2026; DEC-099 … DEC-103). Each test runs the reset inside the
 * rolled-back test transaction, so the seeded regression fixtures are never changed. Synthetic data only.
 */
import { describe, expect, it } from "vitest";
import { all, one, run } from "@/server/db/connection";
import { resetBetaEnvironment, type ResetReport } from "@/server/db/beta-reset";
import { runSeedSteps } from "@/server/db/bootstrap";
import { authenticate } from "@/server/domain/auth";
import { appoint } from "@/server/domain/command";
import { ROLES } from "@/server/domain/catalogue";
import { assignRole, endUserSessions, issueTemporaryPassword, revokeAssignment, setUserStatus, unlockAccount } from "@/server/domain/iam";
import { OWNER_ID, bootstrapOwner, recoverOwner } from "@/server/domain/owner";
import { updatePersonnel } from "@/server/domain/personnel";
import { changeServiceNumber } from "@/server/domain/service-numbers";
import { escalateSupportRequest, getSupportRequest, recordSupportAction, requesterDecision, resolveSupportRequest, submitSupportRequest, supportQueue, takeSupportRequest } from "@/server/domain/support";
import { verifyAuditChain } from "@/server/domain/audit";
import { loadActor } from "@/server/domain/policy";
import { actor, withDb } from "./helpers";

type Db = Parameters<typeof runSeedSteps>[0];
const LONG = 180_000;
const withReset = (fn: (db: Db, r: ResetReport) => Promise<void>) => withDb(async (db) => { const r = await resetBetaEnvironment(db, { ownerLogin: "platform.owner" }); await fn(db, r); });
const holderOf = async (db: Db, positionId: string) => (await one<{ user_id: string }>(db, "SELECT user_id FROM position_appointments WHERE position_id = ? AND ended_at IS NULL", positionId))!.user_id;
const techAt = async (db: Db, unit: string) => (await one<{ user_id: string }>(db, `SELECT h.user_id FROM technical_post_holders h JOIN technical_posts p ON p.id = h.post_id WHERE p.org_unit_id = ? AND p.status = 'ACTIVE' AND h.ended_at IS NULL`, unit))!.user_id;
const pw = (r: ResetReport, id: string) => r.accounts.find((a) => a.id === id)!.password;
const login = (r: ResetReport, id: string) => r.accounts.find((a) => a.id === id)!.login;
const denied = (db: Db, actorId: string, action: string, reason: string) => one(db, "SELECT id FROM audit_events WHERE actor_id = ? AND action = ? AND outcome = 'DENIED' AND details LIKE ?", actorId, action, `%${reason}%`);

describe("Beta reset: removal of the existing accounts (§4)", () => {
  it("1. every existing account is removed: no credential, session, active access or personnel link remains; history is kept", () => withDb(async (db) => {
    const before = await all<{ id: string }>(db, "SELECT id FROM users WHERE is_platform_owner = 0");
    const audits = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM audit_events"))!.c);
    const units = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM org_units"))!.c);
    const offices = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM command_positions"))!.c);
    const roles = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM roles WHERE status = 'ACTIVE'"))!.c);
    await run(db, "INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at) VALUES (REPEAT('a', 64), 'u_hqc', '2026-11-29T00:00:00.000Z', '2099-01-01T00:00:00.000Z', '2026-11-29T00:00:00.000Z')");
    const r = await resetBetaEnvironment(db, { ownerLogin: "platform.owner" });
    expect(r.removedAccounts).toBe(before.length);
    expect(r.deletedAccounts + r.historicalReferences).toBe(before.length);
    const ids = before.map((u) => u.id);
    const inList = ids.map(() => "?").join(",");
    const left = await all<{ status: string; password_hash: string | null; personnel_id: string | null; username: string }>(db, `SELECT status, password_hash, personnel_id, username FROM users WHERE id IN (${inList})`, ...ids);
    expect(left.every((u) => u.status === "REMOVED" && u.password_hash === null && u.personnel_id === null && u.username.startsWith("removed."))).toBe(true);
    for (const [sql] of [["SELECT COUNT(*) AS c FROM sessions WHERE user_id IN"], ["SELECT COUNT(*) AS c FROM role_assignments WHERE revoked_at IS NULL AND user_id IN"],
      ["SELECT COUNT(*) AS c FROM position_appointments WHERE ended_at IS NULL AND user_id IN"], ["SELECT COUNT(*) AS c FROM technical_post_holders WHERE ended_at IS NULL AND user_id IN"],
      ["SELECT COUNT(*) AS c FROM delegations WHERE revoked_at IS NULL AND user_id IN"], ["SELECT COUNT(*) AS c FROM notification_preferences WHERE user_id IN"]]) {
      expect(Number((await one<{ c: number }>(db, `${sql} (${inList})`, ...ids))!.c), sql).toBe(0);
    }
    // Schema, organisation, offices, roles and audit history are preserved; the audit chain still verifies.
    expect(Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM audit_events"))!.c)).toBeGreaterThan(audits);
    expect(Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM org_units"))!.c)).toBe(units);
    expect(Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM command_positions"))!.c)).toBe(offices);
    expect(Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM roles WHERE status = 'ACTIVE'"))!.c)).toBe(roles);
    expect((await verifyAuditChain(db)).ok).toBe(true);
    // A removed account cannot sign in or act, with the old service number or any session.
    expect(await loadActor(db, "u_hqc")).toBeNull();
    expect(Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM users WHERE status = 'REMOVED'"))!.c)).toBe(r.historicalReferences);
    // Seed steps never run again on the reset database (they rely on the removed seed accounts).
    await run(db, "DELETE FROM seed_steps WHERE name = '022_identity_confirmation'");
    expect(await runSeedSteps(db)).toEqual([]);
  }), LONG);

  it("2. the reset refuses a database holding any non-synthetic account", () => withDb(async (db) => {
    await run(db, "UPDATE users SET synthetic = 0 WHERE id = 'u_hqc'");
    await expect(resetBetaEnvironment(db, { ownerLogin: "platform.owner" })).rejects.toThrow(/non-synthetic/);
  }), LONG);
});

describe("Fresh accounts: coverage of every role, office and organisational level (§6, §10, §11)", () => {
  it("3. every login-eligible role has an account; Superadmin only the platform owner", () => withReset(async (db, r) => {
    for (const role of ROLES) {
      const n = Number((await one<{ c: number }>(db, "SELECT COUNT(DISTINCT a.user_id) AS c FROM role_assignments a JOIN users u ON u.id = a.user_id AND u.status = 'ACTIVE' WHERE a.role_code = ? AND a.revoked_at IS NULL", role.code))!.c);
      expect(n, role.code).toBeGreaterThan(0);
    }
    expect(await all(db, "SELECT user_id FROM role_assignments WHERE role_code = 'SUPERADMIN' AND revoked_at IS NULL")).toEqual([{ user_id: OWNER_ID }]);
    expect(r.accounts.filter((a) => a.kind === "OWNER")).toHaveLength(1);
  }), LONG);

  it("4. every active office has exactly one holder, linked to a serving synthetic officer; the IG has no superior", () => withReset(async (db) => {
    const offices = await all<{ id: string; n: number }>(db, "SELECT p.id, (SELECT COUNT(*) FROM position_appointments a WHERE a.position_id = p.id AND a.ended_at IS NULL) AS n FROM command_positions p WHERE p.status = 'ACTIVE'");
    expect(offices.length).toBeGreaterThan(70);
    expect(offices.filter((o) => Number(o.n) !== 1)).toEqual([]);
    const ig = await holderOf(db, "pos_ig");
    expect(await one(db, "SELECT id FROM reporting_relationships WHERE subordinate_position_id = 'pos_ig' AND ended_at IS NULL")).toBeUndefined();
    expect(await one(db, "SELECT u.id FROM users u JOIN personnel_records p ON p.id = u.personnel_id AND p.employment_status = 'SERVING' AND p.synthetic = 1 WHERE u.id = ?", ig)).toBeTruthy();
    // The five Companies and the five operational Sections are separate accounts and scopes.
    const cc = await Promise.all(["pos_mu_hq_cc", "pos_mu_a_cc", "pos_mu_b_cc", "pos_mu_c_cc", "pos_mu_d_cc"].map((p) => holderOf(db, p)));
    const sc = await Promise.all(["pos_mu_os_bmtn_scmd", "pos_mu_os_mindolo_scmd", "pos_mu_os_16ft_scmd", "pos_mu_os_saff_scmd", "pos_mu_os_mopani_scmd"].map((p) => holderOf(db, p)));
    expect(new Set([...cc, ...sc]).size).toBe(10);
    // Operational Section Commanders are not functional Section heads, and the Area Commander holds no Company Commander role.
    const area = await holderOf(db, "pos_mu_area_a");
    expect(await one(db, "SELECT id FROM role_assignments WHERE user_id = ? AND role_code = 'COMPANY_COMMANDER' AND revoked_at IS NULL", area)).toBeUndefined();
  }), LONG);

  it("5. every Province, Formation, District and Station has a System Administrator; every Province and District a command account", () => withReset(async (db) => {
    for (const u of await all<{ id: string; unit_type: string }>(db, "SELECT id, unit_type FROM org_units WHERE unit_type IN ('PROVINCIAL_DIVISION','FORMATION','DISTRICT','STATION') AND status = 'ACTIVE'")) {
      const tech = await techAt(db, u.id);
      const a = await actor(db, tech);
      expect(a.assignments.every((x) => ["UNIT_TECH_ADMIN", "DISTRICT_TECH_ADMIN", "STATION_TECH_ADMIN"].includes(x.roleCode)), u.id).toBe(true);
      if (u.unit_type === "PROVINCIAL_DIVISION" || u.unit_type === "DISTRICT") {
        const cmd = await one(db, `SELECT a.user_id FROM role_assignments a WHERE a.org_unit_id = ? AND a.revoked_at IS NULL AND a.role_code IN ('FORMATION_COMMANDING_OFFICER','OC_DISTRICT')`, u.id);
        expect(cmd, u.id).toBeTruthy();
      }
    }
    // Technical posts reported provisional; the former platform-administrator post is closed (the owner is not in the TS structure).
    expect(await one(db, "SELECT id FROM technical_posts WHERE title LIKE 'Platform Administrator%' AND status = 'ACTIVE'")).toBeUndefined();
    expect(await one(db, "SELECT id FROM technical_posts WHERE status = 'ACTIVE' AND confirmation <> 'PENDING_CONFIRMATION'")).toBeUndefined();
  }), LONG);

  it("6. all nine Service Number categories are used, each consistent with the rank group; numbers unique and synthetic", () => withReset(async (db, r) => {
    const cats = await all<{ c: string; g: string; ranks: string }>(db, `SELECT c.code AS c, c.group_code AS g, GROUP_CONCAT(DISTINCT r.category) AS ranks
       FROM personnel_records p JOIN users u ON u.personnel_id = p.id AND u.status = 'ACTIVE' JOIN service_number_categories c ON c.code = p.service_number_category JOIN ranks r ON r.code = p.rank_code GROUP BY c.code, c.group_code`);
    expect(cats).toHaveLength(9);
    for (const c of cats) expect(c.g === "SENIOR" ? c.ranks === "SENIOR_OFFICER" : !c.ranks.includes("SENIOR_OFFICER"), c.c).toBe(true);
    const logins = r.accounts.filter((a) => a.kind !== "OWNER").map((a) => a.login);
    expect(new Set(logins).size).toBe(logins.length);
    expect(logins.every((s) => /^SYN-9\d{5}$/.test(s))).toBe(true);
    expect(new Set(r.accounts.map((a) => a.password)).size).toBe(r.accounts.length);
    // The lowest account is a serving Constable; recruits never receive accounts.
    const cst = await holderOf(db, "pos_mu_cst");
    expect((await one<{ rank_code: string }>(db, "SELECT p.rank_code FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = ?", cst))!.rank_code).toBe("PC");
    expect(Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.status = 'ACTIVE' AND p.rank_code NOT IN (SELECT code FROM ranks)"))!.c)).toBe(0);
  }), LONG);

  it("7. every new account signs in with its service number and temporary password and must change it; the old accounts cannot", () => withReset(async (db, r) => {
    const cst = await holderOf(db, "pos_mu_cst");
    const ok = await authenticate(db, login(r, cst), pw(r, cst), "beta-test");
    expect(ok).toMatchObject({ ok: true, userId: cst, mustChangePassword: true });
    const tech = await techAt(db, "org_cb_kitwe");
    expect(await authenticate(db, login(r, tech), pw(r, tech), "beta-test")).toMatchObject({ ok: true, mustChangePassword: true });
    expect(await authenticate(db, login(r, tech), "Wrong-password-123!", "beta-test")).toMatchObject({ ok: false, reason: "invalid" });
    expect(await authenticate(db, `demo.b.${tech.slice(2).replace(/_/g, ".")}`, pw(r, tech), "beta-test")).toMatchObject({ ok: false });
    expect(await one(db, "SELECT id FROM users WHERE status = 'ACTIVE' AND must_change_password = 0")).toBeUndefined();
  }), LONG);
});

describe("Platform owner (§2)", () => {
  it("8. the owner signs in with its owner identifier, has no Police identity and is outside the command structure", () => withReset(async (db, r) => {
    expect(await authenticate(db, "platform.owner", pw(r, OWNER_ID), "beta-test")).toMatchObject({ ok: true, userId: OWNER_ID, mustChangePassword: true });
    const o = await one<{ personnel_id: string | null }>(db, "SELECT personnel_id FROM users WHERE id = ?", OWNER_ID);
    expect(o!.personnel_id).toBeNull();
    expect(await one(db, "SELECT id FROM position_appointments WHERE user_id = ?", OWNER_ID)).toBeUndefined();
    expect(await one(db, "SELECT id FROM technical_post_holders WHERE user_id = ? AND ended_at IS NULL", OWNER_ID)).toBeUndefined();
    expect((await actor(db, OWNER_ID)).isPlatformOwner).toBe(true);
    // Exactly one owner: a second is refused by the database, and the bootstrap does not create another.
    await expect(run(db, "INSERT INTO users (id, username, display_name, position_title, status, is_platform_owner, created_at) VALUES ('u_x', 'x.owner', 'X', 'X', 'ACTIVE', 1, '2026-11-29T00:00:00.000Z')")).rejects.toThrow(/Duplicate/);
    expect((await bootstrapOwner(db, "another.owner")).created).toBe(false);
  }), LONG);

  it("9. no other account can change the owner's status, credentials, sessions or root access, or grant Superadmin", () => withReset(async (db) => {
    const hqTech = await actor(db, await techAt(db, "org_hq"));
    await expect(setUserStatus(db, hqTech, OWNER_ID, "SUSPENDED", "Attempt to suspend the owner")).rejects.toThrow(/protected/);
    await expect(issueTemporaryPassword(db, hqTech, OWNER_ID)).rejects.toThrow(/protected/);
    await expect(unlockAccount(db, hqTech, OWNER_ID)).rejects.toThrow(/protected/);
    await expect(endUserSessions(db, hqTech, OWNER_ID)).rejects.toThrow(/protected/);
    await expect(revokeAssignment(db, hqTech, "asg_platform_owner", "Attempt to remove root")).rejects.toThrow(/protected/);
    expect(await denied(db, hqTech.userId, "iam.user.suspended", "owner_protected")).toBeTruthy();
    // Even the owner cannot grant Superadmin: there is one owner and ownership is not transferable in the application.
    const owner = await actor(db, OWNER_ID);
    await expect(assignRole(db, owner, { userId: hqTech.userId, roleCode: "SUPERADMIN", orgUnitId: "org_hq", justification: "Attempt to create a second Superadmin" })).rejects.toThrow(/belongs only to the primary platform owner/);
    // Owner recovery resets the existing account; it never creates another.
    const n = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM users"))!.c);
    const rec = await recoverOwner(db);
    expect(Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM users"))!.c)).toBe(n);
    expect(await authenticate(db, rec.login, rec.password, "beta-test")).toMatchObject({ ok: true, userId: OWNER_ID });
    expect(await one(db, "SELECT id FROM audit_events WHERE action = 'owner.recovery'")).toBeTruthy();
  }), LONG);
});

describe("Technical Services: support without command authority (§3, §11)", () => {
  it("10. System Administrators hold no command authority and cannot hold or record appointments", () => withReset(async (db) => {
    const t = await actor(db, await techAt(db, "org_mu"));
    await expect(appoint(db, t, { positionId: "pos_mu_a_cc", userId: await holderOf(db, "pos_mu_cst"), authorisingRef: "SYN-REF" })).rejects.toThrow();
    const commissioner = await actor(db, await holderOf(db, "pos_comm"));
    await expect(appoint(db, commissioner, { positionId: "pos_mu_a_dcc", userId: t.userId, authorisingRef: "SYN-REF" })).rejects.toThrow(/Technical administrators/);
    // No System Administrator holds a command office: technical posts sit in the Technical Services structure only.
    expect(await one(db, `SELECT pa.id FROM position_appointments pa JOIN technical_post_holders h ON h.user_id = pa.user_id AND h.ended_at IS NULL WHERE pa.ended_at IS NULL`)).toBeUndefined();
    expect(t.assignments.some((a) => a.roleCode !== "UNIT_TECH_ADMIN")).toBe(false);
  }), LONG);

  it("11. a Constable's support request is routed, handled, escalated, resolved and closed through Technical Services", () => withReset(async (db) => {
    const cst = await actor(db, await holderOf(db, "pos_mu_cst"));
    await expect(submitSupportRequest(db, cst, { category: "SIGN_IN", summary: "Need the patrol route of the informant" })).rejects.toThrow(/must not contain/);
    const id = await submitSupportRequest(db, cst, { category: "DASHBOARD", summary: "My dashboard does not show my section duty list." });
    const r0 = await one<{ support_unit_id: string; status: string }>(db, "SELECT support_unit_id, status FROM support_requests WHERE id = ?", id);
    expect(r0).toEqual({ support_unit_id: "org_mu", status: "OPEN" });
    const kitTech = await actor(db, await techAt(db, "org_cb_kitwe"));
    await expect(getSupportRequest(db, kitTech, id)).rejects.toThrow(); // outside its technical scope
    const muTech = await actor(db, await techAt(db, "org_mu"));
    expect((await supportQueue(db, muTech)).map((x) => x.id)).toContain(id);
    await takeSupportRequest(db, muTech, id);
    await recordSupportAction(db, muTech, id, "Checked the account and the office appointment; dashboard cache cleared.");
    expect(await escalateSupportRequest(db, muTech, id, "Still failing after local checks; needs Headquarters.")).toBe("org_hq");
    const hqTech = await actor(db, await techAt(db, "org_hq"));
    await resolveSupportRequest(db, hqTech, id, "Workspace configuration corrected at Headquarters.");
    const seen = await getSupportRequest(db, cst, id);
    expect(seen.request.status).toBe("RESOLVED");
    expect(seen.events.map((e) => e.action)).toEqual(["SUBMITTED", "TAKEN", "ACTION", "ESCALATED", "RESOLVED"]);
    expect(seen.canHandle).toBe(false);
    await requesterDecision(db, cst, id, "CLOSE");
    expect((await one<{ status: string }>(db, "SELECT status FROM support_requests WHERE id = ?", id))!.status).toBe("CLOSED");
    // Handling support created no command relationship and no approval.
    expect(await one(db, "SELECT id FROM command_directives WHERE issuer_user_id IN (?, ?)", muTech.userId, hqTech.userId)).toBeUndefined();
    // A System Administrator cannot handle their own request.
    const own = await submitSupportRequest(db, muTech, { category: "ACCOUNT", summary: "Password reset reminder for my own account." });
    await expect(takeSupportRequest(db, muTech, own)).rejects.toThrow(/own support request/);
  }), LONG);
});

describe("Officer lifecycle and Service Number history (§7, §8)", () => {
  it("12. retirement, death and dismissal disable the account and end all access; suspension suspends it; history is kept", () => withReset(async (db, r) => {
    const oc = await actor(db, await holderOf(db, "pos_dcomm")); // Deputy Commissioner Operations HQ: personnel administration, national
    const cases: Array<[string, "RETIRED" | "DECEASED" | "DISMISSED" | "SUSPENDED"]> = [["pos_kitc_si", "RETIRED"], ["pos_kitc_adm", "DECEASED"], ["pos_kitc_oic", "DISMISSED"], ["pos_kit_ops", "SUSPENDED"]];
    for (const [pos, status] of cases) {
      const uid = await holderOf(db, pos);
      await run(db, "INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, '2026-11-29T00:00:00.000Z', '2099-01-01T00:00:00.000Z', '2026-11-29T00:00:00.000Z')", uid.padEnd(64, "x").slice(0, 64), uid);
      const p = (await one<{ id: string; surname: string; first_names: string; rank_code: string }>(db, "SELECT p.id, p.surname, p.first_names, p.rank_code FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = ?", uid))!;
      await updatePersonnel(db, oc, p.id, { surname: p.surname, firstNames: p.first_names, rankCode: p.rank_code, employmentStatus: status, reason: `Synthetic lifecycle test: ${status}` });
      const u = (await one<{ status: string }>(db, "SELECT status FROM users WHERE id = ?", uid))!;
      expect(u.status, status).toBe(status === "SUSPENDED" ? "SUSPENDED" : "DEACTIVATED");
      expect(await one(db, "SELECT id FROM sessions WHERE user_id = ?", uid)).toBeUndefined();
      expect(await authenticate(db, login(r, uid), pw(r, uid), "beta-test")).toMatchObject({ ok: false });
      if (status !== "SUSPENDED") {
        expect(await one(db, "SELECT id FROM role_assignments WHERE user_id = ? AND revoked_at IS NULL", uid)).toBeUndefined();
        expect(await one(db, "SELECT id FROM position_appointments WHERE user_id = ? AND ended_at IS NULL", uid)).toBeUndefined();
        expect(await one(db, "SELECT id FROM position_appointments WHERE user_id = ? AND ended_at IS NOT NULL", uid)).toBeTruthy();
      }
      expect(await one(db, "SELECT id FROM personnel_records WHERE id = ?", p.id)).toBeTruthy();
    }
  }), LONG);

  it("13. a Service Number change keeps the internal identity, records history and moves sign-in; a promotion does not change it", () => withReset(async (db, r) => {
    const oc = await actor(db, await holderOf(db, "pos_dcomm")); // Deputy Commissioner Operations HQ: personnel administration, national
    const uid = await holderOf(db, "pos_kitc_si");
    const p = (await one<{ id: string; surname: string; first_names: string; service_number: string; service_number_category: string }>(db,
      "SELECT p.id, p.surname, p.first_names, p.service_number, p.service_number_category FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = ?", uid))!;
    // Promotion: rank changes, Service Number does not.
    await updatePersonnel(db, oc, p.id, { surname: p.surname, firstNames: p.first_names, rankCode: "CI", employmentStatus: "SERVING", reason: "Synthetic promotion to Chief Inspector" });
    expect((await one<{ service_number: string }>(db, "SELECT service_number FROM personnel_records WHERE id = ?", p.id))!.service_number).toBe(p.service_number);
    // Category must fit the rank group.
    await expect(changeServiceNumber(db, oc, p.id, { newNumber: "SYN-981234", newCategory: "SENIOR_1", effectiveDate: "2026-12-01", authorisingRef: "SYN-SN-1", reason: "Synthetic test of a category mismatch" })).rejects.toThrow(/Senior Officer categories/);
    // A number held by another officer is refused.
    const other = r.accounts.find((a) => a.kind === "OFFICE" && a.id !== uid)!.login;
    await expect(changeServiceNumber(db, oc, p.id, { newNumber: other, newCategory: "SUBORDINATE_2", effectiveDate: "2026-12-01", authorisingRef: "SYN-SN-1", reason: "Synthetic test of a duplicate number" })).rejects.toThrow(/never reissued/);
    await changeServiceNumber(db, oc, p.id, { newNumber: "SYN-981234", newCategory: "SUBORDINATE_2", effectiveDate: "2026-12-01", authorisingRef: "SYN-SN-1", reason: "Synthetic authorised Service Number change" });
    const h = await one<{ previous_number: string; new_number: string; previous_category: string; new_category: string; authorised_by: string }>(db, "SELECT * FROM service_number_history WHERE personnel_id = ? AND previous_number IS NOT NULL", p.id);
    expect(h).toMatchObject({ previous_number: p.service_number, new_number: "SYN-981234", previous_category: p.service_number_category, new_category: "SUBORDINATE_2", authorised_by: oc.userId });
    expect((await one<{ personnel_id: string }>(db, "SELECT personnel_id FROM users WHERE id = ?", uid))!.personnel_id).toBe(p.id);
    expect(await authenticate(db, "SYN-981234", pw(r, uid), "beta-test")).toMatchObject({ ok: true, userId: uid });
    expect(await authenticate(db, p.service_number, pw(r, uid), "beta-test")).toMatchObject({ ok: false });
    // The previous number is never issued to anyone else.
    const another = (await one<{ id: string }>(db, "SELECT p.id FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = ?", await holderOf(db, "pos_kitc_adm")))!.id;
    await expect(changeServiceNumber(db, oc, another, { newNumber: p.service_number, newCategory: "SUBORDINATE_3", effectiveDate: "2026-12-01", authorisingRef: "SYN-SN-2", reason: "Synthetic test of reissuing a number" })).rejects.toThrow(/never reissued/);
  }), LONG);
});
