/**
 * Officer registration and account management (DEC-112 as revised by DEC-113) and the official General Duties structure.
 * Synthetic officers only; Smartfore mocked. System Administrators in the seed: u_plat and u_org (Superadmin),
 * u_sec (HQ Tech), u_cb_tech (Copperbelt Division), u_mu_tech (Kamfinsa Mobile Unit), u_kit_tech (Kitwe District),
 * u_kitc_tech (Kitwe Central station). Command officers: u_rom (IG), u_dig (DIG Operations), u_cb_per (Division
 * staff), u_kit_cmd (OC Kitwe District), u_kitc_cmd (OIC Kitwe Central).
 */
import crypto from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { all, one, run } from "@/server/db/connection";
import type { DB } from "@/server/db/connection";
import {
  activateRegistration, approveRegistration, correctRegistration, createOfficerAccount, decideCorrection, listCorrections, listRegistrations, membershipIntegrity, membershipPath,
  myServiceProfile, registrationCatalogue, registrationDetail, registrationOverview, registrationStatus, rejectRegistration, requestProfileCorrection, requestRegistrationOtp,
  submitRegistration, verifyRegistrationOtp, type AdminCreateInput, type RegistrationInput,
} from "@/server/domain/registration";
import { OFFICIAL_DISTRICTS, syncOfficialStructure } from "@/server/db/official-structure";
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
const nums = () => { const n = String(700000 + Math.floor(Math.random() * 99999)).slice(0, 6); return { serviceNumber: `SYN-${n}`, employeeNumber: `SYN-EMP-${n}` }; };
/** A complete, valid self-registration (fresh synthetic numbers each call): Kitwe Central Police Station. */
function application(over: Partial<RegistrationInput> = {}): RegistrationInput {
  return { ...nums(), rankCode: "PC", fullNames: "Demo Chileshe Banda", position: "General Duties Constable", divisionId: "org_cb", stationId: "org_cb_kitwe_central",
    phone: "0971 234 567", email: "demo.officer@example.test", requestedRole: "NONE", password: PASSWORD, confirmPassword: PASSWORD, acceptTerms: true, ...over };
}
function assisted(over: Partial<AdminCreateInput> = {}): AdminCreateInput {
  return { ...nums(), rankCode: "CP", fullNames: "Demo Mutinta Hamoonga", position: "Divisional Commander", divisionId: "org_cb", stationId: "org_cb", phone: "0961 234 567",
    email: "demo.commander@example.test", requestedRole: "NONE", verificationMethod: "IN_PERSON_DOCUMENTS", verificationNote: "Service identity card seen in person (synthetic).", acknowledge: true, ...over };
}
const reg = (db: DB, id: string) => one<{ status: string; posting_unit_id: string; personnel_match: string; password_hash: string | null; user_id: string | null; personnel_id: string | null; terms_accepted_at: string | null; admin_acknowledged_at: string | null; submitted_by: string | null; origin: string; formation_id: string | null; district_id: string | null }>(db,
  "SELECT status, posting_unit_id, personnel_match, password_hash, user_id, personnel_id, terms_accepted_at, admin_acknowledged_at, submitted_by, origin, formation_id, district_id FROM officer_registrations WHERE id = ?", id);
const field = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return (e as { issues?: Array<{ path: string[] }> }).issues?.[0]?.path[0] ?? String(e); } };
const REASON = "Identity verified against the personnel file (synthetic).";

describe("official organisational structure", () => {
  it("the ten Provincial Divisions carry their published Police Districts, grades and commanding appointments; the sync is idempotent", () => withDb(async (db) => {
    const divisions = await all<{ code: string }>(db, "SELECT code FROM org_units WHERE unit_type = 'PROVINCIAL_DIVISION' AND status = 'ACTIVE'");
    expect(divisions).toHaveLength(10);
    for (const d of OFFICIAL_DISTRICTS) {
      const rows = await all<{ name: string; grade: string; command_appointment: string }>(db,
        `SELECT u.name, u.grade, u.command_appointment FROM org_units u JOIN org_relationships r ON r.child_id = u.id AND r.effective_to IS NULL JOIN org_units p ON p.id = r.parent_id
          WHERE p.code = ? AND u.unit_type = 'DISTRICT' ORDER BY u.name`, d.division);
      expect(rows.map((r) => r.name).sort()).toEqual(d.districts.map(([n]) => `${n} Police District`).sort());
      for (const [n, g] of d.districts) expect(rows.find((r) => r.name === `${n} Police District`)).toMatchObject({ grade: g, command_appointment: g === "A" ? "Officer Commanding (Assistant Commissioner of Police)" : "Officer Commanding (Senior Superintendent)" });
    }
    expect(await all(db, "SELECT name FROM org_units WHERE name LIKE '%District Command (synthetic)%'")).toEqual([]);
    expect((await one<{ name: string }>(db, "SELECT name FROM org_units WHERE id = 'org_cb_kitwe'"))!.name).toBe("Kitwe Police District");
    expect(await syncOfficialStructure(db)).toEqual({ created: [], renamed: [], graded: [], skippedDivisions: [] });
    expect((await membershipIntegrity(db)).unrootedUnits).toEqual([]);
  }));

  it("ranks: only the existing records, in seniority order, nothing added", () => withDb(async (db) => {
    const cat = await registrationCatalogue(db);
    expect(cat.ranks.map((r) => r.code)).toEqual(["PC", "SGT", "SI", "INSP", "CI", "ASP", "SP", "SSP", "CSP", "ACP", "SACP", "CP"]);
  }));

  it("Division and Station: HQ, Provincial and specialised Divisions; a formation lists only its own units, never a General Duties district", () => withDb(async (db) => {
    const cat = await registrationCatalogue(db);
    expect(cat.divisions.filter((d) => d.kind === "PROVINCIAL")).toHaveLength(10);
    expect(cat.divisions.filter((d) => d.kind === "SPECIALISED").map((d) => d.id)).toEqual(expect.arrayContaining(["org_mu", "org_pmb", "org_pu", "org_ap", "org_taz"]));
    const cb = cat.stations.filter((s) => s.divisionId === "org_cb").map((s) => s.name);
    expect(cb).toEqual(expect.arrayContaining(["Ndola Police District", "Kitwe Police District", "Chililabombwe Police District", "Kitwe Central Police Station (synthetic)"]));
    const mu = cat.stations.filter((s) => s.divisionId === "org_mu");
    expect(mu.some((s) => s.unitType === "DISTRICT")).toBe(false);
    expect(mu.map((s) => s.id)).toEqual(expect.arrayContaining(["org_mu", "org_mu_hq"]));
    for (const d of cat.divisions) { const labels = cat.stations.filter((s) => s.divisionId === d.id).map((s) => s.label); expect(new Set(labels).size).toBe(labels.length); }
  }));

  it("a Station must belong to the chosen Division; nothing typed is created", () => withDb(async (db) => {
    expect(await field(submitRegistration(db, application({ stationId: "org_lsk_central_stn" }), client()))).toBe("stationId");
    expect(await field(submitRegistration(db, application({ divisionId: "org_cb_kitwe" }), client()))).toBe("divisionId");
    expect(await field(submitRegistration(db, application({ divisionId: "org_mu", stationId: "org_cb_kitwe" }), client()))).toBe("stationId");
    const before = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM org_units"))!.c);
    expect(await field(submitRegistration(db, application({ stationId: "New Police Station" }), client()))).toBe("stationId");
    expect(Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM org_units"))!.c)).toBe(before);
  }));
});

describe("authority: only the Superadmin and System Administrators", () => {
  it("command officers — IG, DIG, Division staff, OC District, OIC Station — cannot review, approve, activate or create accounts", () => withDb(async (db) => {
    const s = await submitRegistration(db, application(), client());
    for (const u of ["u_rom", "u_dig", "u_cb_per", "u_kit_cmd", "u_kitc_cmd", "u_mu_cst"]) {
      const a = await actor(db, u);
      expect(hasPermission(a, "account.registration.review")).toBe(false);
      await expect(listRegistrations(db, a)).rejects.toThrow(/not authorised/);
      await expect(approveRegistration(db, a, s.id, { reason: REASON, activate: true })).rejects.toThrow(/not found/i);
      await expect(createOfficerAccount(db, a, assisted())).rejects.toThrow(/not authorised/);
    }
    expect((await reg(db, s.id))!.status).toBe("PENDING_APPROVAL");
  }));

  it("System Administrators act within their technical scope; Superadmin and HQ Tech nationally", () => withDb(async (db) => {
    const nkana = await submitRegistration(db, application({ stationId: "org_cb_kitwe_nkana" }), client());
    expect((await listRegistrations(db, await actor(db, "u_kitc_tech"))).some((r) => r.id === nkana.id)).toBe(false);
    await expect(approveRegistration(db, await actor(db, "u_kitc_tech"), nkana.id, { reason: REASON })).rejects.toThrow(/not found/i);
    await expect(registrationDetail(db, await actor(db, "u_mu_tech"), nkana.id)).rejects.toThrow(/not found/i);
    for (const u of ["u_kit_tech", "u_cb_tech", "u_sec", "u_plat"]) expect((await listRegistrations(db, await actor(db, u))).some((r) => r.id === nkana.id)).toBe(true);
    await expect(createOfficerAccount(db, await actor(db, "u_kitc_tech"), assisted({ rankCode: "PC", stationId: "org_cb_kitwe_nkana", position: "Constable" }))).rejects.toThrow(/outside your system administration scope/);
  }));
});

describe("Method 1: self-registration lifecycle", () => {
  it("Submitted → Pending approval → Approved (no account) → Activated; sign-in with the officer's own password; no role", () => withDb(async (db) => {
    const a = application();
    const s = await submitRegistration(db, a, client());
    expect(s).toMatchObject({ status: "PENDING_APPROVAL", reference: expect.stringMatching(/^REG-\d{4}-\d{6}$/) });
    expect(await authenticate(db, a.serviceNumber, PASSWORD, client())).toEqual({ ok: false, reason: "invalid" });
    const admin = await actor(db, "u_kit_tech");
    const ap = await approveRegistration(db, admin, s.id, { reason: REASON });
    expect(ap.userId).toBeUndefined();
    expect((await reg(db, s.id))!.status).toBe("APPROVED");
    expect(await authenticate(db, a.serviceNumber, PASSWORD, client())).toEqual({ ok: false, reason: "invalid" });
    const { userId, temporaryPassword } = await activateRegistration(db, admin, s.id);
    expect(temporaryPassword).toBeUndefined();
    expect(await reg(db, s.id)).toMatchObject({ status: "ACTIVATED", user_id: userId, password_hash: null });
    expect(await authenticate(db, a.serviceNumber, PASSWORD, client())).toMatchObject({ ok: true, userId, mustChangePassword: false });
    const officer = (await loadActor(db, userId))!;
    expect(officer.assignments).toEqual([]);
    expect(workspaceFor(officer)).toBeNull();
    const prof = (await myServiceProfile(db, officer))!;
    expect(prof.path).toEqual([expect.stringContaining("Service Headquarters"), "Copperbelt Division", "Kitwe Police District", "Kitwe Central Police Station (synthetic)"]);
    const actions = (await all<{ action: string }>(db, "SELECT action FROM audit_events WHERE entity_id = ? ORDER BY seq", s.id)).map((x) => x.action);
    expect(actions).toEqual(["registration.submit", "registration.approve", "registration.activate"]);
  }));

  it("the requested role is restricted, never granted automatically, and granted only through the access workflow (four-eyes)", () => withDb(async (db) => {
    expect(await field(submitRegistration(db, application({ requestedRole: "SUPERADMIN" }), client()))).toBe("requestedRole");
    expect(await field(submitRegistration(db, application({ requestedRole: "OC_DISTRICT" }), client()))).toBe("requestedRole");
    const s = await submitRegistration(db, application({ requestedRole: "STATION_ADMIN_STORES" }), client());
    const { userId } = await approveRegistration(db, await actor(db, "u_plat"), s.id, { reason: REASON, activate: true });
    expect((await loadActor(db, userId!))!.assignments).toEqual([]);
    // The Superadmin who activated it created the account: four-eyes refuses the same person granting operational access.
    await expect(assignRole(db, await actor(db, "u_plat"), { userId: userId!, roleCode: "STATION_ADMIN_STORES", orgUnitId: "org_cb_kitwe_central", justification: "Synthetic grant SYN-REF-1" })).rejects.toThrow(/another administrator/);
    await assignRole(db, await actor(db, "u_org"), { userId: userId!, roleCode: "STATION_ADMIN_STORES", orgUnitId: "org_cb_kitwe_central", justification: "Synthetic grant SYN-REF-1" });
    expect(workspaceFor((await loadActor(db, userId!))!)!.role).toBe("STATION_ADMIN_STORES");
    expect((await registrationDetail(db, await actor(db, "u_org"), s.id)).roleGranted).toBe(true);
  }));

  it("validation: password and confirmation, Zambian phone, email, terms, synthetic names", () => withDb(async (db) => {
    expect(await field(submitRegistration(db, application({ password: "short", confirmPassword: "short" }), client()))).toBe("password");
    expect(await field(submitRegistration(db, application({ confirmPassword: "Different#Pass2026" }), client()))).toBe("confirmPassword");
    expect(await field(submitRegistration(db, application({ phone: "+44 7700 900123" }), client()))).toBe("phone");
    expect(await field(submitRegistration(db, application({ email: "not-an-email" }), client()))).toBe("email");
    expect(await field(submitRegistration(db, application({ acceptTerms: false as unknown as true }), client()))).toBe("acceptTerms");
    expect(await field(submitRegistration(db, application({ fullNames: "Chileshe Banda" }), client()))).toBe("fullNames");
    const s = await submitRegistration(db, application({ phone: "+260 96 123 4567" }), client());
    const row = (await one<{ phone: string; password_hash: string; terms_accepted_at: string | null }>(db, "SELECT phone, password_hash, terms_accepted_at FROM officer_registrations WHERE id = ?", s.id))!;
    expect(row).toMatchObject({ phone: "260961234567", password_hash: expect.stringMatching(/^scrypt\$/), terms_accepted_at: expect.any(String) });
    expect(JSON.stringify(await all(db, "SELECT * FROM officer_registrations WHERE id = ?", s.id))).not.toContain(PASSWORD);
  }));

  it("SMS verification (provider OTP) when available; a pending registration cannot be approved; expiry and limits", () => withDb(async (db) => {
    process.env.ZPS_SMARTFORE_API_KEY = "sk_test_" + "r".repeat(40);
    for (const [k, v] of Object.entries({ "otp.enabled": "1", "otp.brand": "ZPS OMS", "sms.provider": "SMARTFORE", "registration.require_phone_otp": "1" }))
      await run(db, "INSERT INTO app_settings (`key`, value, description) VALUES (?,?,'') ON DUPLICATE KEY UPDATE value = VALUES(value)", k, v);
    let valid = false;
    setSmsFetch((async (url: string | URL | Request) => new URL(String(url)).pathname.endsWith("/otp/send")
      ? new Response(JSON.stringify({ ok: true, request_id: 41, expires_in: 300, credits_used: 1, balance: 10 }), { status: 201 })
      : new Response(JSON.stringify({ ok: true, valid, reason: valid ? null : "wrong_code" }), { status: 200 })) as typeof fetch);
    const s = await submitRegistration(db, application(), client());
    expect(s.status).toBe("PENDING_VERIFICATION");
    await expect(approveRegistration(db, await actor(db, "u_kit_tech"), s.id, { reason: REASON })).rejects.toThrow(/not yet verified/);
    const t0 = Date.now();
    await requestRegistrationOtp(db, s.token);
    await expect(requestRegistrationOtp(db, s.token)).rejects.toThrow(/30 seconds/);
    await expect(verifyRegistrationOtp(db, s.token, "000000")).rejects.toThrow(/not correct/);
    setClock(() => new Date(t0 + 6 * 60_000));
    await expect(verifyRegistrationOtp(db, s.token, "123456")).rejects.toThrow(/expired/i);
    setClock(() => new Date(t0 + 7 * 60_000));
    await requestRegistrationOtp(db, s.token);
    valid = true;
    expect(await verifyRegistrationOtp(db, s.token, "123456")).toEqual({ status: "PENDING_APPROVAL" });
    expect(await registrationStatus(db, s.token)).toMatchObject({ status: "PENDING_APPROVAL", phoneVerified: true });
  }));

  it("rejection with a recorded reason, seen by the applicant; the stored password hash is removed", () => withDb(async (db) => {
    const s = await submitRegistration(db, application(), client());
    await expect(rejectRegistration(db, await actor(db, "u_kit_tech"), s.id, "short")).rejects.toThrow(/at least 10/);
    await rejectRegistration(db, await actor(db, "u_kit_tech"), s.id, "Not a member of this station (synthetic test).");
    expect(await registrationStatus(db, s.token)).toMatchObject({ status: "REJECTED", reason: "Not a member of this station (synthetic test)." });
    expect((await reg(db, s.id))!.password_hash).toBeNull();
  }));
});

describe("Method 2: administrator-assisted registration", () => {
  it("a Superadmin creates a senior officer's account: verification recorded, terms not attributed to the officer, one-time temporary password", () => withDb(async (db) => {
    const input = assisted();
    const r = await createOfficerAccount(db, await actor(db, "u_plat"), input);
    expect(r.temporaryPassword).toMatch(/.{12,}/);
    expect(await reg(db, r.id)).toMatchObject({ status: "ACTIVATED", origin: "ADMIN_ASSISTED", submitted_by: "u_plat", terms_accepted_at: null, admin_acknowledged_at: expect.any(String), password_hash: null });
    expect(await one(db, "SELECT id FROM officer_registrations WHERE id = ? AND verification_method = 'IN_PERSON_DOCUMENTS'", r.id)).toBeTruthy();
    expect(await authenticate(db, input.serviceNumber, r.temporaryPassword, client())).toMatchObject({ ok: true, mustChangePassword: true });
    expect(JSON.stringify(await all(db, "SELECT action, details FROM audit_events WHERE entity_id = ? ORDER BY seq", r.id))).not.toContain(r.temporaryPassword);
    expect((await all<{ action: string }>(db, "SELECT action FROM audit_events WHERE entity_id = ? ORDER BY seq", r.id)).map((x) => x.action)).toEqual(["registration.admin_create", "registration.approve", "registration.activate"]);
    expect(JSON.stringify(await all(db, "SELECT * FROM officer_registrations WHERE id = ?", r.id))).not.toContain(r.temporaryPassword);
    expect((await registrationOverview(db, await actor(db, "u_plat"))).adminCreated).toBeGreaterThanOrEqual(1);
  }));

  it("a station System Administrator registers an officer who cannot use the portal; duplicates and self-registration are refused", () => withDb(async (db) => {
    const input = assisted({ rankCode: "PC", fullNames: "Demo Bwalya Tembo", position: "General Duties Constable", stationId: "org_cb_kitwe_central" });
    const r = await createOfficerAccount(db, await actor(db, "u_kitc_tech"), input);
    expect((await reg(db, r.id))!.status).toBe("ACTIVATED");
    expect(await field(createOfficerAccount(db, await actor(db, "u_plat"), { ...assisted(), serviceNumber: input.serviceNumber }))).toBe("serviceNumber");
    const pending = application();
    await submitRegistration(db, pending, client());
    expect(await field(createOfficerAccount(db, await actor(db, "u_plat"), { ...assisted(), serviceNumber: pending.serviceNumber }))).toBe("serviceNumber");
    expect(await field(createOfficerAccount(db, await actor(db, "u_plat"), { ...assisted(), verificationNote: "short" }))).toBe("verificationNote");
    expect(await field(createOfficerAccount(db, await actor(db, "u_plat"), { ...assisted(), acknowledge: false as unknown as true }))).toBe("acknowledge");
    const me = (await one<{ pid: string }>(db, "SELECT p.id AS pid FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = 'u_kitc_tech'"))!;
    const mine = assisted({ rankCode: "PC", position: "Constable", stationId: "org_cb_kitwe_central" });
    await run(db, "UPDATE personnel_records SET employee_number = ? WHERE id = ?", mine.employeeNumber, me.pid);
    await expect(createOfficerAccount(db, await actor(db, "u_kitc_tech"), mine)).rejects.toThrow(/yourself/);
  }));
});

describe("duplicates, self-approval, transfers and formations", () => {
  it("duplicate Service and Employee Numbers are refused (open request, approved awaiting activation, existing account)", () => withDb(async (db) => {
    const a = application();
    const s = await submitRegistration(db, a, client());
    expect(await field(submitRegistration(db, { ...application(), serviceNumber: a.serviceNumber }, client()))).toBe("serviceNumber");
    expect(await field(submitRegistration(db, { ...application(), employeeNumber: a.employeeNumber }, client()))).toBe("employeeNumber");
    await approveRegistration(db, await actor(db, "u_kit_tech"), s.id, { reason: REASON });
    expect(await field(submitRegistration(db, { ...application(), serviceNumber: a.serviceNumber }, client()))).toBe("serviceNumber");
    const sn = (await one<{ sn: string }>(db, "SELECT p.service_number AS sn FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = 'u_mu_cst'"))!.sn;
    expect(await field(submitRegistration(db, application({ serviceNumber: sn }), client()))).toBe("serviceNumber");
    expect(await field(submitRegistration(db, application({ employeeNumber: "SYN-123456" }), client()))).toBe("employeeNumber");
  }));

  it("nobody decides their own registration", () => withDb(async (db) => {
    const me = (await one<{ pid: string }>(db, "SELECT p.id AS pid FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = 'u_kit_tech'"))!;
    const a = application();
    const s = await submitRegistration(db, a, client());
    await run(db, "UPDATE personnel_records SET employee_number = ? WHERE id = ?", a.employeeNumber, me.pid);
    await expect(approveRegistration(db, await actor(db, "u_kit_tech"), s.id, { reason: REASON })).rejects.toThrow(/own registration/);
    expect(await one(db, "SELECT id FROM audit_events WHERE action = 'registration.approve' AND outcome = 'DENIED' AND entity_id = ?", s.id)).toBeTruthy();
    expect((await registrationDetail(db, await actor(db, "u_kit_tech"), s.id)).canApprove).toBe(false);
  }));

  it("a posting that differs from the register is a transfer with history; differences in rank block approval until corrected", () => withDb(async (db) => {
    const p = (await one<{ id: string; service_number: string; surname: string; first_names: string; rank_code: string }>(db,
      "SELECT p.id, p.service_number, p.surname, p.first_names, p.rank_code FROM personnel_records p LEFT JOIN users u ON u.personnel_id = p.id WHERE u.id IS NULL AND p.employment_status = 'SERVING' AND p.home_unit_id = 'org_cb_kitwe' LIMIT 1"))!;
    const a = application({ serviceNumber: p.service_number, rankCode: p.rank_code === "SGT" ? "PC" : "SGT", fullNames: `${p.first_names} ${p.surname}` });
    const s = await submitRegistration(db, a, client());
    const admin = await actor(db, "u_kit_tech");
    await expect(approveRegistration(db, admin, s.id, { reason: REASON })).rejects.toThrow(/rank differs/);
    await correctRegistration(db, admin, s.id, { rankCode: p.rank_code, fullNames: a.fullNames, position: a.position, employeeNumber: a.employeeNumber, divisionId: "org_cb", stationId: "org_cb_kitwe_central",
      phone: a.phone, email: a.email, requestedRole: "NONE", reason: "Rank confirmed from the personnel file (synthetic)." });
    expect((await registrationDetail(db, admin, s.id)).transfer).toBe(true);
    const r = await approveRegistration(db, admin, s.id, { reason: REASON, activate: true });
    expect(r.personnelId).toBe(p.id);
    const m = await all<{ org_unit_id: string; valid_to: string | null }>(db, "SELECT org_unit_id, valid_to FROM personnel_memberships WHERE personnel_id = ? ORDER BY created_at", p.id);
    expect(m.at(-1)).toEqual({ org_unit_id: "org_cb_kitwe_central", valid_to: null });
    expect(m.filter((x) => x.org_unit_id === "org_cb_kitwe").every((x) => x.valid_to !== null)).toBe(true);
  }));

  it("a specialised formation officer is placed in the formation's own structure, with formation membership and no district", () => withDb(async (db) => {
    const s = await submitRegistration(db, application({ divisionId: "org_mu", stationId: "org_mu_hq", position: "Company clerk" }), client());
    expect(await reg(db, s.id)).toMatchObject({ posting_unit_id: "org_mu_hq", formation_id: "org_mu", district_id: null });
    const { personnelId } = await approveRegistration(db, await actor(db, "u_mu_tech"), s.id, { reason: REASON, activate: true });
    expect(await all(db, "SELECT formation_id FROM personnel_formation_memberships WHERE personnel_id = ? AND valid_to IS NULL", personnelId)).toEqual([{ formation_id: "org_mu" }]);
    expect((await membershipPath(db, "org_mu_hq")).rooted).toBe(true);
  }));
});

describe("technical officers are serving officers with a scoped technical role", () => {
  it("Division, District and Station technical officers: rank kept; support limited to scope; no command, personnel or Superadmin access", () => withDb(async (db) => {
    const make = async (stationId: string, admin: string, role: string) => {
      const s = await submitRegistration(db, application({ rankCode: "SGT", position: "System Administrator (technical appointment)", stationId }), client());
      const { userId, personnelId } = await approveRegistration(db, await actor(db, admin), s.id, { reason: REASON, activate: true });
      await assignRole(db, await actor(db, "u_org"), { userId: userId!, roleCode: role, orgUnitId: stationId, justification: "Synthetic technical appointment SYN-TECH-1" });
      return { userId: userId!, personnelId, a: (await loadActor(db, userId!))! };
    };
    const div = await make("org_cb", "u_cb_tech", "UNIT_TECH_ADMIN");
    const dis = await make("org_cb_kitwe", "u_cb_tech", "DISTRICT_TECH_ADMIN");
    const stn = await make("org_cb_kitwe_central", "u_kit_tech", "STATION_TECH_ADMIN");
    for (const t of [div, dis, stn]) {
      expect((await one<{ rank_code: string }>(db, "SELECT rank_code FROM personnel_records WHERE id = ?", t.personnelId))!.rank_code).toBe("SGT");
      expect(hasPermission(t.a, "platform.configure")).toBe(false);
      expect(hasPermission(t.a, "personnel.view")).toBe(false);
      expect(hasPermission(t.a, "grant.assign")).toBe(false);
      expect(await officesHeld(db, t.a)).toEqual([]);
    }
    expect(can(div.a, "account.registration.review", "org_cb_kitwe_central")).toBe(true);
    expect(can(div.a, "account.registration.review", "org_lsk")).toBe(false);
    expect(can(dis.a, "user.support", "org_cb_kitwe_nkana")).toBe(true);
    expect(can(dis.a, "user.support", "org_cb_mufulira")).toBe(false);
    expect(can(stn.a, "account.create", "org_cb_kitwe_central")).toBe(true);
    expect(can(stn.a, "account.create", "org_cb_kitwe_nkana")).toBe(false);
    await expect(assignRole(db, await actor(db, "u_org"), { userId: stn.userId, roleCode: "OIC_STATION_GD", orgUnitId: "org_cb_kitwe_central", justification: "Synthetic test grant SYN-REF-2" })).rejects.toThrow(/separation of duties/);
  }));
});

describe("profile corrections and audit", () => {
  it("verified details are not self-edited: the officer requests a correction, personnel administration decides", () => withDb(async (db) => {
    const s = await submitRegistration(db, application(), client());
    const { userId } = await approveRegistration(db, await actor(db, "u_kit_tech"), s.id, { reason: REASON, activate: true });
    const officer = await actor(db, userId!);
    const id = await requestProfileCorrection(db, officer, { field: "RANK", requestedValue: "Sergeant", reason: "Promoted on 1 November (synthetic)." });
    await expect(decideCorrection(db, officer, id, "RESOLVED", "Self decision attempt")).rejects.toThrow(/not authorised|own/);
    const admin = await actor(db, "u_kit_per");
    expect((await listCorrections(db, admin)).map((c) => c.id)).toContain(id);
    await decideCorrection(db, admin, id, "RESOLVED", "Rank updated through personnel administration (synthetic).");
  }));

  it("throttling per device is audited", () => withDb(async (db) => {
    const c = client();
    for (let i = 0; i < 10; i++) await submitRegistration(db, application({ phone: "1" }), c).catch(() => null);
    await expect(submitRegistration(db, application(), c)).rejects.toThrow(/Too many registration attempts/);
    expect(await one(db, "SELECT id FROM audit_events WHERE action = 'registration.submit' AND outcome = 'DENIED'")).toBeTruthy();
  }));
});
