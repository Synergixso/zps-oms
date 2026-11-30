/**
 * Officer self-registration, Service Headquarters–rooted membership and technical officers (DEC-112).
 * Numbers in the test names follow the directive's list of required tests. Synthetic data only; Smartfore mocked.
 * Reviewers in the seed: u_npa (HQ, national), u_cb_per (Copperbelt Division), u_kit_ops (Kitwe District, verify +
 * register + edit), u_kitc_cmd (Kitwe Central station, verify only), u_lsk_sops (Lusaka Division).
 */
import crypto from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { all, one, run } from "@/server/db/connection";
import type { DB } from "@/server/db/connection";
import {
  approveRegistration, correctRegistration, decideCorrection, listCorrections, listRegistrations, membershipIntegrity, membershipPath, myServiceProfile, registrationCatalogue,
  registrationDetail, registrationStatus, rejectRegistration, requestProfileCorrection, requestRegistrationOtp, submitRegistration, verifyRegistrationOtp, type RegistrationInput,
} from "@/server/domain/registration";
import { authenticate } from "@/server/domain/auth";
import { assignRole } from "@/server/domain/iam";
import { can, hasPermission, loadActor } from "@/server/domain/policy";
import { officesHeld } from "@/server/domain/command";
import { workspaceFor } from "@/server/domain/workspaces";
import { setClock } from "@/server/domain/core";
import { setSmsFetch } from "@/server/integrations/sms";
import { actor, withDb } from "./helpers";

const ENV = { ...process.env };
afterEach(() => { process.env = { ...ENV }; setSmsFetch(null); setClock(null); });

const PASSWORD = "Synthetic#Reg2026";
const client = () => crypto.randomBytes(8).toString("hex");
/** A complete, valid application; each call gets fresh synthetic numbers. */
function application(over: Partial<RegistrationInput> = {}): RegistrationInput {
  const n = String(700000 + Math.floor(Math.random() * 99999)).slice(0, 6);
  return {
    serviceNumber: `SYN-${n}`, rankCode: "PC", fullNames: "Demo Chileshe Banda", position: "General Duties Constable", postingLevel: "STATION",
    divisionId: "org_cb", districtId: "org_cb_kitwe", stationId: "org_cb_kitwe_central", formationId: "", phone: "0971 234 567",
    employeeNumber: `SYN-EMP-${n}`, password: PASSWORD, confirmPassword: PASSWORD, acceptTerms: true, ...over,
  };
}
const reg = (db: DB, id: string) => one<{ status: string; posting_unit_id: string; personnel_match: string; password_hash: string | null; user_id: string | null; personnel_id: string | null }>(db,
  "SELECT status, posting_unit_id, personnel_match, password_hash, user_id, personnel_id FROM officer_registrations WHERE id = ?", id);

describe("Phase 1: organisational membership rooted at Service Headquarters", () => {
  it("5. the geographical chain is real: Station → District → Division → Service Headquarters; every active unit and account is rooted", () => withDb(async (db) => {
    const p = await membershipPath(db, "org_cb_kitwe_central");
    expect(p.rooted).toBe(true);
    expect(p.path.map((u) => u.unit_type)).toEqual(["SERVICE_HQ", "PROVINCIAL_DIVISION", "DISTRICT", "STATION"]);
    const integrity = await membershipIntegrity(db);
    expect(integrity.unrootedUnits).toEqual([]);
    expect(integrity.accountsWithoutRootedMembership).toEqual([]);
    expect(integrity.accountsChecked).toBeGreaterThan(50);
    // The catalogue offers only real children: every district's division and every station's district.
    const cat = await registrationCatalogue(db);
    for (const d of cat.districts) expect(cat.divisions.some((x) => x.id === d.divisionId)).toBe(true);
    for (const s of cat.stations) expect(cat.districts.some((x) => x.id === s.districtId)).toBe(true);
    // A cycle or orphan is reported as not rooted, never looped over.
    await run(db, "INSERT INTO org_relationships (id, child_id, parent_id, relationship, effective_from, created_at) VALUES ('rel_cycle_test', 'org_cb', 'org_cb_kitwe_central', 'REPORTS_TO', '2026-01-01', ?)", new Date().toISOString());
    await run(db, "UPDATE org_relationships SET effective_to = '2026-01-01' WHERE child_id = 'org_cb' AND parent_id = 'org_hq'");
    expect((await membershipPath(db, "org_cb_kitwe_central")).rooted).toBe(false);
  }));

  it("6. invalid Division / District / Station combinations are refused, field by field", () => withDb(async (db) => {
    await expect(submitRegistration(db, application({ districtId: "org_lsk_central", stationId: "org_lsk_central_stn" }), client())).rejects.toMatchObject({ issues: [expect.objectContaining({ path: ["districtId"] })] });
    await expect(submitRegistration(db, application({ stationId: "org_lsk_central_stn" }), client())).rejects.toMatchObject({ issues: [expect.objectContaining({ path: ["stationId"] })] });
    await expect(submitRegistration(db, application({ postingLevel: "DISTRICT", divisionId: "org_lsk", districtId: "org_cb_kitwe" }), client())).rejects.toMatchObject({ issues: [expect.objectContaining({ path: ["districtId"] })] });
    await expect(submitRegistration(db, application({ postingLevel: "DIVISION", divisionId: "org_mu" }), client())).rejects.toMatchObject({ issues: [expect.objectContaining({ path: ["divisionId"] })] });
    await expect(submitRegistration(db, application({ postingLevel: "STATION", stationId: "" }), client())).rejects.toMatchObject({ issues: [expect.objectContaining({ path: ["stationId"] })] });
    // Organisational names are never typed: an unknown unit id is just refused (nothing is created).
    const before = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM org_units"))!.c);
    await expect(submitRegistration(db, application({ stationId: "New Police Station" }), client())).rejects.toBeTruthy();
    expect(Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM org_units"))!.c)).toBe(before);
  }));

  it("7. formation membership is validated on its own and kept apart from the geographical posting", () => withDb(async (db) => {
    await expect(submitRegistration(db, application({ formationId: "org_cb_kitwe" }), client())).rejects.toMatchObject({ issues: [expect.objectContaining({ path: ["formationId"] })] });
    const sub = (await one<{ id: string }>(db, "SELECT c.id FROM org_relationships r JOIN org_units c ON c.id = r.child_id WHERE r.parent_id = 'org_mu' AND c.unit_type = 'FORMATION' AND r.effective_to IS NULL LIMIT 1"));
    if (sub) await expect(submitRegistration(db, application({ formationId: sub.id }), client())).rejects.toMatchObject({ issues: [expect.objectContaining({ path: ["formationId"] })] });
    const s = await submitRegistration(db, application({ postingLevel: "DISTRICT", stationId: "", formationId: "org_mu" }), client());
    const { userId, personnelId } = await approveRegistration(db, await actor(db, "u_kit_ops"), s.id, { reason: "Identity confirmed against the station register (synthetic)." });
    const p = (await one<{ home_unit_id: string }>(db, "SELECT home_unit_id FROM personnel_records WHERE id = ?", personnelId))!;
    expect(p.home_unit_id).toBe("org_cb_kitwe"); // the posting, not the formation
    expect(await all(db, "SELECT formation_id FROM personnel_formation_memberships WHERE personnel_id = ? AND valid_to IS NULL", personnelId)).toEqual([{ formation_id: "org_mu" }]);
    const prof = (await myServiceProfile(db, await actor(db, userId)))!;
    expect(prof.path).toEqual(["Service Headquarters – Deputy Inspector General of Police - Operations (DIG Operations)", "Copperbelt Division", "Kitwe District Command (synthetic)"].map((x, i) => i === 0 ? expect.stringContaining("Service Headquarters") : x));
    expect(prof.formations.map((f) => f.name)).toEqual(["Kamfinsa Mobile Unit Division"]);
  }));
});

describe("Phase 2–3: registration, verification and activation", () => {
  it("1–4. registration at each level; approval places the officer under Service Headquarters → Division → District → Station", () => withDb(async (db) => {
    const cases: Array<[Partial<RegistrationInput>, string, string, string[]]> = [
      [{ postingLevel: "SERVICE_HQ", divisionId: "", districtId: "", stationId: "" }, "u_npa", "org_hq", ["SERVICE_HQ"]],
      [{ postingLevel: "DIVISION", districtId: "", stationId: "" }, "u_cb_per", "org_cb", ["SERVICE_HQ", "PROVINCIAL_DIVISION"]],
      [{ postingLevel: "DISTRICT", stationId: "" }, "u_kit_ops", "org_cb_kitwe", ["SERVICE_HQ", "PROVINCIAL_DIVISION", "DISTRICT"]],
      [{ postingLevel: "STATION" }, "u_kit_ops", "org_cb_kitwe_central", ["SERVICE_HQ", "PROVINCIAL_DIVISION", "DISTRICT", "STATION"]],
    ];
    for (const [over, reviewer, unit, chain] of cases) {
      const s = await submitRegistration(db, application(over), client());
      expect(s.reference).toMatch(/^REG-\d{4}-\d{6}$/);
      expect(s.status).toBe("PENDING_APPROVAL");
      expect((await reg(db, s.id))!.posting_unit_id).toBe(unit);
      const { personnelId } = await approveRegistration(db, await actor(db, reviewer), s.id, { reason: "Identity confirmed against the personnel file (synthetic)." });
      const p = (await one<{ home_unit_id: string }>(db, "SELECT home_unit_id FROM personnel_records WHERE id = ?", personnelId))!;
      expect(p.home_unit_id).toBe(unit);
      expect((await membershipPath(db, p.home_unit_id)).path.map((u) => u.unit_type)).toEqual(chain);
    }
    expect((await membershipIntegrity(db)).accountsWithoutRootedMembership).toEqual([]);
  }));

  it("8–9. duplicate Service Number and Employee Number are refused (open request, existing account, another officer)", () => withDb(async (db) => {
    const a = application();
    await submitRegistration(db, a, client());
    await expect(submitRegistration(db, { ...application(), serviceNumber: a.serviceNumber }, client())).rejects.toMatchObject({ issues: [expect.objectContaining({ path: ["serviceNumber"], message: expect.stringMatching(/awaiting review/) })] });
    await expect(submitRegistration(db, { ...application(), employeeNumber: a.employeeNumber }, client())).rejects.toMatchObject({ issues: [expect.objectContaining({ path: ["employeeNumber"] })] });
    // An officer who already has an account cannot register again.
    const sn = (await one<{ sn: string }>(db, "SELECT p.service_number AS sn FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = 'u_mu_cst'"))!.sn;
    await expect(submitRegistration(db, application({ serviceNumber: sn }), client())).rejects.toMatchObject({ issues: [expect.objectContaining({ message: expect.stringMatching(/already exists.*One officer, one account/) })] });
    // Service Number and Employee Number are distinct identifiers.
    await expect(submitRegistration(db, application({ employeeNumber: "SYN-123456" }), client())).rejects.toMatchObject({ issues: [expect.objectContaining({ path: ["employeeNumber"] })] });
  }));

  it("10–11. password strength and confirmation; Zambian cellphone numbers validated and normalised; synthetic names in development", () => withDb(async (db) => {
    const field = async (over: Partial<RegistrationInput>) => { try { await submitRegistration(db, application(over), client()); return null; } catch (e) { return (e as { issues?: Array<{ path: string[] }> }).issues?.[0]?.path[0] ?? String(e); } };
    expect(await field({ password: "short", confirmPassword: "short" })).toBe("password");
    expect(await field({ password: "alllowercaseletters", confirmPassword: "alllowercaseletters" })).toBe("password");
    expect(await field({ confirmPassword: "Different#Pass2026" })).toBe("confirmPassword");
    expect(await field({ phone: "12345" })).toBe("phone");
    expect(await field({ phone: "+44 7700 900123" })).toBe("phone");
    expect(await field({ fullNames: "Chileshe Banda" })).toBe("fullNames");
    expect(await field({ acceptTerms: false as unknown as true })).toBe("acceptTerms");
    const s = await submitRegistration(db, application({ phone: "+260 96 123 4567" }), client());
    const row = (await one<{ phone: string; password_hash: string }>(db, "SELECT phone, password_hash FROM officer_registrations WHERE id = ?", s.id))!;
    expect(row.phone).toBe("260961234567");
    expect(row.password_hash).toMatch(/^scrypt\$/);
    expect(JSON.stringify(await all(db, "SELECT * FROM officer_registrations WHERE id = ?", s.id))).not.toContain(PASSWORD);
    expect(JSON.stringify(await all(db, "SELECT details FROM audit_events WHERE entity_id = ?", s.id))).not.toContain(PASSWORD);
  }));

  it("12. SMS verification (provider OTP): required when available, throttled, expiry refused, then review", () => withDb(async (db) => {
    process.env.ZPS_SMARTFORE_API_KEY = "sk_test_" + "r".repeat(40);
    for (const [k, v] of Object.entries({ "otp.enabled": "1", "otp.brand": "ZPS OMS", "sms.provider": "SMARTFORE", "registration.require_phone_otp": "1" }))
      await run(db, "INSERT INTO app_settings (`key`, value, description) VALUES (?,?,'') ON DUPLICATE KEY UPDATE value = VALUES(value)", k, v);
    let valid = false;
    setSmsFetch((async (url: string | URL | Request) => {
      const p = new URL(String(url)).pathname;
      if (p.endsWith("/otp/send")) return new Response(JSON.stringify({ ok: true, request_id: 41, expires_in: 300, credits_used: 1, balance: 10 }), { status: 201 });
      return new Response(JSON.stringify({ ok: true, valid, reason: valid ? null : "wrong_code" }), { status: 200 });
    }) as typeof fetch);
    const s = await submitRegistration(db, application(), client());
    expect(s.status).toBe("PENDING_VERIFICATION");
    // Not reviewable until the number is verified.
    await expect(approveRegistration(db, await actor(db, "u_kit_ops"), s.id, { reason: "Identity confirmed (synthetic)." })).rejects.toThrow(/not yet verified/);
    const t0 = Date.now();
    await requestRegistrationOtp(db, s.token);
    await expect(requestRegistrationOtp(db, s.token)).rejects.toThrow(/30 seconds/);
    await expect(verifyRegistrationOtp(db, s.token, "000000")).rejects.toThrow(/not correct/);
    // An expired code is refused.
    setClock(() => new Date(t0 + 6 * 60_000));
    await expect(verifyRegistrationOtp(db, s.token, "123456")).rejects.toThrow(/expired/i);
    setClock(() => new Date(t0 + 7 * 60_000));
    await requestRegistrationOtp(db, s.token);
    valid = true;
    expect(await verifyRegistrationOtp(db, s.token, "123456")).toEqual({ status: "PENDING_APPROVAL" });
    expect((await registrationStatus(db, s.token))).toMatchObject({ status: "PENDING_APPROVAL", phoneVerified: true });
    const cols = (await all<{ c: string }>(db, "SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'otp_requests'")).map((x) => x.c);
    expect(cols.some((c) => /code/.test(c))).toBe(false);
    expect(JSON.stringify(await all(db, "SELECT details FROM audit_events WHERE entity_id = ?", s.id))).not.toContain("123456");
  }));

  it("13. a pending registration cannot sign in; the public status shows only reference, status and next step", () => withDb(async (db) => {
    const a = application();
    const s = await submitRegistration(db, a, client());
    expect(await authenticate(db, a.serviceNumber, PASSWORD, client())).toEqual({ ok: false, reason: "invalid" });
    const st = (await registrationStatus(db, s.token))!;
    expect(st).toMatchObject({ reference: s.reference, status: "PENDING_APPROVAL", phoneHint: "…4567" });
    expect(JSON.stringify(st)).not.toMatch(/personnel_match|password|scrypt|NOT_FOUND/);
    expect(await registrationStatus(db, "x".repeat(43))).toBeNull();
  }));

  it("14 & 16–17. approval creates an ACTIVE account with the officer's password and no role; roles come only through the access workflow; dashboard follows the role", () => withDb(async (db) => {
    const a = application();
    const s = await submitRegistration(db, a, client());
    const reviewer = await actor(db, "u_kit_ops");
    const { userId } = await approveRegistration(db, reviewer, s.id, { reason: "Identity confirmed against the station nominal roll (synthetic)." });
    const r = (await reg(db, s.id))!;
    expect(r).toMatchObject({ status: "APPROVED", user_id: userId, password_hash: null });
    const login = await authenticate(db, a.serviceNumber, PASSWORD, client());
    expect(login).toMatchObject({ ok: true, userId, mustChangePassword: false });
    const officer = (await loadActor(db, userId))!;
    expect(officer.assignments).toEqual([]);
    expect(workspaceFor(officer)).toBeNull();
    expect(hasPermission(officer, "personnel.view")).toBe(false);
    // The approver created the account, so cannot also grant it operational access (four-eyes); grant.assign holders may.
    await expect(assignRole(db, reviewer, { userId, roleCode: "OIC_STATION_GD", orgUnitId: "org_cb_kitwe_central", justification: "Synthetic test grant reference" })).rejects.toThrow(/not authorised/);
    await assignRole(db, await actor(db, "u_plat"), { userId, roleCode: "STATION_ADMIN_STORES", orgUnitId: "org_cb_kitwe_central", justification: "Synthetic test grant SYN-REF-1" });
    expect(workspaceFor((await loadActor(db, userId))!)!.role).toBe("STATION_ADMIN_STORES");
    expect((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM notification_events WHERE user_id = ? AND template_code = 'AUTH_ACCOUNT_APPROVED'", userId))!.c).toBe(1);
  }));

  it("15. nobody decides their own registration; out-of-scope reviewers cannot see or decide it", () => withDb(async (db) => {
    // A reviewer whose own record carries the applied-for numbers is the applicant.
    const me = (await one<{ sn: string; pid: string }>(db, "SELECT p.service_number AS sn, p.id AS pid FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = 'u_kit_ops'"))!;
    const a = application();
    const s = await submitRegistration(db, a, client());
    await run(db, "UPDATE personnel_records SET employee_number = ? WHERE id = ?", a.employeeNumber, me.pid);
    await expect(approveRegistration(db, await actor(db, "u_kit_ops"), s.id, { reason: "Identity confirmed (synthetic)." })).rejects.toThrow(/own registration/);
    expect(await one(db, "SELECT id FROM audit_events WHERE action = 'registration.approve' AND outcome = 'DENIED' AND entity_id = ?", s.id)).toBeTruthy();
    expect((await registrationDetail(db, await actor(db, "u_kit_ops"), s.id)).canDecide).toBe(false);
    // Lusaka cannot see a Copperbelt registration; a station OIC without personnel.register cannot create a new record.
    await expect(registrationDetail(db, await actor(db, "u_lsk_sops"), s.id)).rejects.toThrow(/not found/i);
    expect((await listRegistrations(db, await actor(db, "u_lsk_sops"))).some((x) => x.id === s.id)).toBe(false);
    await run(db, "UPDATE personnel_records SET employee_number = NULL WHERE id = ?", me.pid);
    await expect(approveRegistration(db, await actor(db, "u_kitc_cmd"), s.id, { reason: "Identity confirmed (synthetic)." })).rejects.toThrow(/not authorised/);
    await rejectRegistration(db, await actor(db, "u_kitc_cmd"), s.id, "Not a member of this station (synthetic test).");
    expect((await registrationStatus(db, s.token))).toMatchObject({ status: "REJECTED", reason: "Not a member of this station (synthetic test)." });
    expect((await reg(db, s.id))!.password_hash).toBeNull();
  }));

  it("23. an approved posting that differs from the registry is a transfer: the previous membership is closed, history kept", () => withDb(async (db) => {
    const p = (await one<{ id: string; service_number: string; surname: string; first_names: string; rank_code: string; home_unit_id: string }>(db,
      "SELECT p.id, p.service_number, p.surname, p.first_names, p.rank_code, p.home_unit_id FROM personnel_records p LEFT JOIN users u ON u.personnel_id = p.id WHERE u.id IS NULL AND p.employment_status = 'SERVING' AND p.home_unit_id = 'org_cb_kitwe' LIMIT 1"))!;
    const s = await submitRegistration(db, application({ serviceNumber: p.service_number, rankCode: p.rank_code, fullNames: `${p.first_names} ${p.surname}` }), client());
    expect((await reg(db, s.id))!.personnel_match).toBe("DIFFERENCES");
    const detail = await registrationDetail(db, await actor(db, "u_kit_ops"), s.id);
    expect(detail).toMatchObject({ transfer: true, blocking: [] });
    // A wrong rank blocks approval until corrected by the reviewer (recorded with its reason).
    await run(db, "UPDATE officer_registrations SET rank_code = ? WHERE id = ?", p.rank_code === "SGT" ? "PC" : "SGT", s.id);
    await expect(approveRegistration(db, await actor(db, "u_kit_ops"), s.id, { reason: "Identity confirmed (synthetic)." })).rejects.toThrow(/rank differs/);
    await correctRegistration(db, await actor(db, "u_kit_ops"), s.id, { rankCode: p.rank_code, fullNames: `${p.first_names} ${p.surname}`, position: "General Duties Constable", employeeNumber: application().employeeNumber,
      postingLevel: "STATION", divisionId: "org_cb", districtId: "org_cb_kitwe", stationId: "org_cb_kitwe_central", reason: "Rank confirmed from the personnel file (synthetic)." });
    const { personnelId } = await approveRegistration(db, await actor(db, "u_kit_ops"), s.id, { reason: "Identity and posting confirmed (synthetic)." });
    expect(personnelId).toBe(p.id);
    const m = await all<{ org_unit_id: string; valid_to: string | null }>(db, "SELECT org_unit_id, valid_to FROM personnel_memberships WHERE personnel_id = ? ORDER BY created_at", p.id);
    expect(m.at(-1)).toEqual({ org_unit_id: "org_cb_kitwe_central", valid_to: null });
    expect(m.filter((x) => x.org_unit_id === "org_cb_kitwe").every((x) => x.valid_to !== null)).toBe(true);
    expect(await one(db, "SELECT personnel_id FROM personnel_history WHERE personnel_id = ? AND field = 'home_unit' AND old_value = 'org_cb_kitwe'", p.id)).toBeTruthy();
    expect(await one(db, "SELECT action FROM officer_registration_events WHERE registration_id = ? AND action = 'CORRECTED'", s.id)).toBeTruthy();
  }));
});

describe("Phase 4: technical officers are serving Police officers with a scoped technical role", () => {
  async function technicalOfficer(db: DB, over: Partial<RegistrationInput>, reviewer: string, role: string, unit: string) {
    const s = await submitRegistration(db, application({ position: "System Administrator (technical appointment)", rankCode: "SGT", ...over }), client());
    const { userId, personnelId } = await approveRegistration(db, await actor(db, reviewer), s.id, { reason: "Identity confirmed; technical appointment noted (synthetic)." });
    await assignRole(db, await actor(db, "u_plat"), { userId, roleCode: role, orgUnitId: unit, justification: "Synthetic technical appointment SYN-TECH-1" });
    return { userId, personnelId, a: (await loadActor(db, userId))! };
  }

  it("18–22. Division, District and Station technical officers: rank kept, support limited to their scope, no command, personnel or Superadmin access", () => withDb(async (db) => {
    const div = await technicalOfficer(db, { postingLevel: "DIVISION", districtId: "", stationId: "" }, "u_cb_per", "UNIT_TECH_ADMIN", "org_cb");
    const dis = await technicalOfficer(db, { postingLevel: "DISTRICT", stationId: "" }, "u_kit_ops", "DISTRICT_TECH_ADMIN", "org_cb_kitwe");
    const stn = await technicalOfficer(db, {}, "u_kit_ops", "STATION_TECH_ADMIN", "org_cb_kitwe_central");
    // Police identity: substantive rank on the personnel record; the technical designation is a role, never a rank.
    for (const t of [div, dis, stn]) {
      expect((await one<{ rank_code: string }>(db, "SELECT rank_code FROM personnel_records WHERE id = ?", t.personnelId))!.rank_code).toBe("SGT");
      expect(hasPermission(t.a, "platform.configure")).toBe(false);
      expect(t.a.assignments.some((x) => x.roleCode === "SUPERADMIN")).toBe(false);
      expect(hasPermission(t.a, "personnel.view")).toBe(false);
      expect(hasPermission(t.a, "grant.assign")).toBe(false);
      expect(await officesHeld(db, t.a)).toEqual([]);
    }
    expect(await all(db, "SELECT code FROM ranks WHERE name LIKE '%Technical%' OR name LIKE '%ICT%'")).toEqual([]);
    // Support scope follows the assignment: Division (subtree), District (and its stations), Station only.
    expect(can(div.a, "user.support", "org_cb_kitwe_central")).toBe(true);
    expect(can(div.a, "user.support", "org_lsk")).toBe(false);
    expect(can(dis.a, "user.support", "org_cb_kitwe_nkana")).toBe(true);
    expect(can(dis.a, "user.support", "org_cb_mufulira")).toBe(false);
    expect(can(stn.a, "user.support", "org_cb_kitwe_central")).toBe(true);
    expect(can(stn.a, "user.support", "org_cb_kitwe_nkana")).toBe(false);
    expect(workspaceFor(stn.a)!.role).toBe("STATION_TECH_ADMIN");
    // A technical account never also holds an operational role (separation of duties, DEC-094).
    await expect(assignRole(db, await actor(db, "u_org"), { userId: stn.userId, roleCode: "OIC_STATION_GD", orgUnitId: "org_cb_kitwe_central", justification: "Synthetic test grant SYN-REF-2" })).rejects.toThrow(/separation of duties/);
    // Support elsewhere needs an explicit, separate assignment.
    await assignRole(db, await actor(db, "u_plat"), { userId: stn.userId, roleCode: "STATION_TECH_ADMIN", orgUnitId: "org_cb_kitwe_nkana", justification: "Synthetic additional support SYN-TECH-2" });
    expect(can((await loadActor(db, stn.userId))!, "user.support", "org_cb_kitwe_nkana")).toBe(true);
    expect((await one<{ home_unit_id: string }>(db, "SELECT home_unit_id FROM personnel_records WHERE id = ?", stn.personnelId))!.home_unit_id).toBe("org_cb_kitwe_central");
  }));
});

describe("Phase 5–6: server-side enforcement, profile corrections and audit", () => {
  it("24. reviewing and correcting are refused without personnel verification in scope", () => withDb(async (db) => {
    const s = await submitRegistration(db, application(), client());
    await expect(listRegistrations(db, await actor(db, "u_mu_cst"))).rejects.toThrow(/not authorised/);
    await expect(approveRegistration(db, await actor(db, "u_plat"), s.id, { reason: "Platform owner attempt (synthetic)." })).rejects.toThrow(/not found/i);
    await expect(rejectRegistration(db, await actor(db, "u_mu_cst"), s.id, "Not authorised attempt (synthetic).")).rejects.toThrow(/not found/i);
    await expect(correctRegistration(db, await actor(db, "u_lsk_sops"), s.id, { rankCode: "PC", fullNames: "Demo X Y", position: "Constable", employeeNumber: "SYN-EMP-999999", postingLevel: "SERVICE_HQ", reason: "Out-of-scope attempt (synthetic)." })).rejects.toThrow(/not found/i);
  }));

  it("verified details are not self-edited: the officer requests a correction, personnel administration decides", () => withDb(async (db) => {
    const s = await submitRegistration(db, application(), client());
    const { userId } = await approveRegistration(db, await actor(db, "u_kit_ops"), s.id, { reason: "Identity confirmed (synthetic)." });
    const officer = await actor(db, userId);
    const prof = (await myServiceProfile(db, officer))!;
    expect(prof).toMatchObject({ rooted: true, verification_status: "VERIFIED", position_title: "General Duties Constable" });
    expect(prof.path).toHaveLength(4);
    const id = await requestProfileCorrection(db, officer, { field: "RANK", requestedValue: "Sergeant", reason: "Promoted on 1 November (synthetic)." });
    await expect(requestProfileCorrection(db, officer, { field: "RANK", requestedValue: "Sergeant", reason: "Promoted on 1 November (synthetic)." })).rejects.toThrow(/already open/);
    await expect(decideCorrection(db, officer, id, "RESOLVED", "Self decision attempt")).rejects.toThrow(/not authorised|own/);
    const admin = await actor(db, "u_kit_per");
    expect((await listCorrections(db, admin)).map((c) => c.id)).toContain(id);
    await decideCorrection(db, admin, id, "RESOLVED", "Rank updated through personnel administration (synthetic).");
    expect((await myServiceProfile(db, officer))!.corrections[0]).toMatchObject({ status: "RESOLVED" });
  }));

  it("25. registration, verification, approval, rejection, correction and throttling are audited", () => withDb(async (db) => {
    const c = client();
    const s = await submitRegistration(db, application(), c);
    await correctRegistration(db, await actor(db, "u_kit_ops"), s.id, { rankCode: "PC", fullNames: "Demo Chileshe Banda", position: "Station Orderly", employeeNumber: application().employeeNumber,
      postingLevel: "STATION", divisionId: "org_cb", districtId: "org_cb_kitwe", stationId: "org_cb_kitwe_central", reason: "Position confirmed by the station (synthetic)." });
    await approveRegistration(db, await actor(db, "u_kit_ops"), s.id, { reason: "Identity confirmed (synthetic)." });
    const actions = (await all<{ action: string }>(db, "SELECT action FROM audit_events WHERE entity_id = ? ORDER BY seq", s.id)).map((x) => x.action);
    expect(actions).toEqual(["registration.submit", "registration.correct", "registration.approve"]);
    const events = (await all<{ action: string }>(db, "SELECT action FROM officer_registration_events WHERE registration_id = ? ORDER BY at", s.id)).map((x) => x.action);
    expect(events).toEqual(["SUBMITTED", "CORRECTED", "APPROVED"]);
    // Ten attempts an hour per device.
    for (let i = 0; i < 9; i++) await submitRegistration(db, application({ phone: "1" }), c).catch(() => null);
    await expect(submitRegistration(db, application(), c)).rejects.toThrow(/Too many registration attempts/);
    expect(await one(db, "SELECT id FROM audit_events WHERE action = 'registration.submit' AND outcome = 'DENIED'")).toBeTruthy();
  }));
});
