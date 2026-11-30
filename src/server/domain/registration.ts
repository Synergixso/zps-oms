/**
 * Officer registration and account management (DEC-112, as revised by DEC-113, owner directives of 30 Nov 2026).
 *
 * Membership. The organisation tree (org_relationships, org_unit_closure, type rules) is the only source of postings:
 *   Service Headquarters → Provincial Division → Police District → Police Station → Police Post, and
 *   Service Headquarters → specialised Division / formation → its own units (never a General Duties district).
 * An officer's PRIMARY membership is the personnel record's home unit (history in personnel_memberships); its path
 * must reach Service Headquarters. Formation membership is a separate association (personnel_formation_memberships).
 * Rank, position (users.position_title), command offices, technical posts and application roles are separate records.
 *
 * Two ways to an account:
 *   SELF            the officer registers at /register (12 fields) → PENDING_VERIFICATION (SMS code, when available)
 *                   → PENDING_APPROVAL → APPROVED (identity verified) → ACTIVATED (account created, own password).
 *   ADMIN_ASSISTED  a System Administrator creates the account for the officer ("Create Officer Account"), recording how
 *                   the identity was verified; the account is activated with a one-time temporary password that the
 *                   officer must change at first sign-in. No self-registration is needed and the officer is NOT
 *                   recorded as having accepted the terms (the administrator's acknowledgement is recorded instead).
 * REJECTED and WITHDRAWN end a request; a SUSPENDED account is users.status, managed as before.
 *
 * Authority (DEC-113). ONLY the Superadmin and System Administrators review, approve, activate and create officer
 * accounts: permission `account.registration.review` / `account.create`, national for Superadmin and HQ Tech, within
 * their technical scope for Division/Unit, District and Station System Administrators. Command and personnel roles
 * have neither, whatever their rank or office. Every operation checks the permission over the posting unit on the
 * server. Nobody decides or creates their own account. Approval grants NO application role: the requested role is
 * only a request, granted through the existing access workflow (grant.assign, separation of duties, four-eyes).
 *
 * Privacy. The applicant's password is kept only as a scrypt hash and removed at activation or rejection; a temporary
 * password is shown once to the creating administrator and stored only as a hash; the status token is stored as
 * SHA-256; the public status page shows only the reference, status and next step.
 */
import crypto from "node:crypto";
import { z, ZodError } from "zod";
import type { DB } from "../db/connection";
import { all, one, run, tx } from "../db/connection";
import { audit } from "./audit";
import { conflict, forbidden, invalid, newId, nextReference, notFound, notify, now, nowIso } from "./core";
import { type Actor, can, hasPermission, requirePermission, scopeFor } from "./policy";
import { hashPassword, passwordProblem, temporaryPassword } from "./auth";
import { nameKey } from "./personnel";
import { externalNotice, usersHoldingPermissionAt } from "./notifications";
import { otpAvailability, phoneHash } from "./otp";
import { createTaskOnce } from "./tasks";
import { screen } from "./command";
import { assignMissingUserRefs } from "./iam";
import { ROLES, ROLE_BY_CODE, type RoleCode } from "./catalogue";
import { identifierField } from "../lib/identifiers";
import { isProduction } from "../lib/environment";
import { ChannelError } from "../integrations/email";
import { normalisePhone, OTP_REASONS, smartforeOtpSend, smartforeOtpVerify } from "../integrations/sms";

/** Cookie holding the applicant's status token (httpOnly, SameSite=Strict, path /register). */
export const REGISTRATION_COOKIE = "zps_registration";
export const REVIEW = "account.registration.review" as const;
export const CREATE = "account.create" as const;

export const POSTING_LEVELS = {
  SERVICE_HQ: "Service Headquarters", DIVISION: "Division Headquarters", DISTRICT: "Police District", STATION: "Police Station", POST: "Police Post", FORMATION: "Specialised Division / formation", UNIT: "Unit or section",
} as const;
export type PostingLevel = keyof typeof POSTING_LEVELS;
export const REGISTRATION_STATUS: Record<string, string> = {
  PENDING_VERIFICATION: "Pending verification (mobile number)", PENDING_APPROVAL: "Pending approval by a System Administrator",
  APPROVED: "Approved: awaiting account activation", ACTIVATED: "Activated: account active", REJECTED: "Rejected", WITHDRAWN: "Withdrawn",
};
export const VERIFICATION_METHODS = {
  IN_PERSON_DOCUMENTS: "In person, with service identity documents", PERSONNEL_FILE: "Checked against the personnel file", COMMAND_CONFIRMATION: "Confirmed in writing by the officer's command",
  PERSONNEL_REGISTER: "Matched in the ZPS-OMS personnel register", OTHER: "Other (described in the note)",
} as const;
const OPEN = ["PENDING_VERIFICATION", "PENDING_APPROVAL", "APPROVED"];
/** Roles never offered on the registration form (granted only by deliberate administrative decision). */
const NOT_REQUESTABLE: RoleCode[] = ["SUPERADMIN", "HQ_TECH_ADMIN", "NATIONAL_INTEL_OFFICER", "DIVISION_INTEL_OFFICER", "DISTRICT_INTEL_OFFICER", "INTEL_OFFICER"];
const fieldError = (field: string, message: string) => new ZodError([{ code: "custom", path: [field], message, input: undefined }]);
const today = () => nowIso().slice(0, 10);
const sha = (v: string) => crypto.createHash("sha256").update(v).digest("hex");
async function setting(db: DB, key: string) { return (await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = ?", key))?.value ?? ""; }

// ── Organisation tree ─────────────────────────────────────────────────────────────────────────────────────────────

interface Unit { id: string; name: string; unit_type: string; status: string }
const unit = (db: DB, id: string) => one<Unit>(db, "SELECT id, name, unit_type, status FROM org_units WHERE id = ?", id);
/** The unit's current parent: its reporting line, else (formations) the unit that administers it. */
export async function parentOf(db: DB, id: string): Promise<string | null> {
  const r = await one<{ parent_id: string }>(db, `SELECT parent_id FROM org_relationships WHERE child_id = ? AND effective_to IS NULL
      ORDER BY relationship = 'REPORTS_TO' DESC, effective_from DESC LIMIT 1`, id);
  return r?.parent_id ?? null;
}
export async function serviceHq(db: DB): Promise<Unit> {
  const hq = await one<Unit>(db, "SELECT id, name, unit_type, status FROM org_units WHERE unit_type = 'SERVICE_HQ' AND status = 'ACTIVE' LIMIT 1");
  if (!hq) throw conflict("Service Headquarters is not defined in the organisation structure.");
  return hq;
}
/** Root-first path of a unit. `rooted` is true only when the path ends at Service Headquarters (no orphan, no cycle). */
export async function membershipPath(db: DB, unitId: string): Promise<{ path: Unit[]; rooted: boolean }> {
  const path: Unit[] = [];
  const seen = new Set<string>();
  let cur: string | null = unitId;
  while (cur) {
    if (seen.has(cur) || path.length > 15) return { path: path.reverse(), rooted: false };
    seen.add(cur);
    const u = await unit(db, cur);
    if (!u) return { path: path.reverse(), rooted: false };
    path.push(u);
    if (u.unit_type === "SERVICE_HQ") return { path: path.reverse(), rooted: true };
    cur = await parentOf(db, cur);
  }
  return { path: path.reverse(), rooted: false };
}

export interface DivisionChoice { id: string; name: string; kind: "HQ" | "PROVINCIAL" | "SPECIALISED" }
export interface StationChoice { id: string; name: string; label: string; divisionId: string; unitType: string; depth: number }
export interface RegistrationCatalogue {
  hq: { id: string; name: string }; ranks: Array<{ code: string; name: string }>;
  divisions: DivisionChoice[]; stations: StationChoice[]; roles: Array<{ code: string; name: string; unitTypes: string[] }>;
}
const TYPE_LABEL: Record<string, string> = { DISTRICT: "Police District", STATION: "Police Station", POST: "Police Post", HQ_OFFICE: "Headquarters office", FORMATION: "Formation", COMPANY: "Company", DETACHMENT: "Detachment", PLATOON: "Platoon", SECTION: "Section", DEPARTMENT: "Department" };

/**
 * The approved choices for registration: ranks (existing records only), the Divisions an officer can belong to —
 * Service Headquarters, the ten Provincial Divisions and the specialised Divisions / formations administered by
 * Service Headquarters — and, for each, its own units in tree order. A specialised formation lists only its own
 * units: it is never given a General Duties district.
 */
export async function registrationCatalogue(db: DB): Promise<RegistrationCatalogue> {
  const hq = await serviceHq(db);
  const units = await all<{ id: string; name: string; unit_type: string; grade: string | null; parent_id: string | null }>(db,
    `SELECT u.id, u.name, u.unit_type, u.grade, (SELECT r.parent_id FROM org_relationships r WHERE r.child_id = u.id AND r.effective_to IS NULL ORDER BY r.relationship = 'REPORTS_TO' DESC LIMIT 1) AS parent_id
       FROM org_units u WHERE u.status = 'ACTIVE'`);
  const byId = new Map(units.map((u) => [u.id, u]));
  const divisions: DivisionChoice[] = [{ id: hq.id, name: "Service Headquarters", kind: "HQ" }];
  for (const u of units.filter((x) => x.unit_type === "PROVINCIAL_DIVISION" && x.parent_id === hq.id).sort((a, b) => a.name.localeCompare(b.name))) divisions.push({ id: u.id, name: u.name, kind: "PROVINCIAL" });
  for (const u of units.filter((x) => x.unit_type === "FORMATION" && x.parent_id === hq.id).sort((a, b) => a.name.localeCompare(b.name))) divisions.push({ id: u.id, name: u.name, kind: "SPECIALISED" });
  const divisionIds = new Set(divisions.map((d) => d.id));
  const children = new Map<string, typeof units>();
  for (const u of units) if (u.parent_id && !divisionIds.has(u.id)) { const l = children.get(u.parent_id) ?? []; l.push(u); children.set(u.parent_id, l); }
  const stations: StationChoice[] = [];
  for (const d of divisions) {
    const self = byId.get(d.id)!;
    stations.push({ id: d.id, name: d.name, label: d.kind === "HQ" ? "Service Headquarters (headquarters staff)" : `${d.name} — Divisional Headquarters`, divisionId: d.id, unitType: self.unit_type, depth: 0 });
    const walk = (parent: string, depth: number) => {
      for (const c of (children.get(parent) ?? []).sort((a, b) => a.name.localeCompare(b.name))) {
        const kind = TYPE_LABEL[c.unit_type] ?? c.unit_type.replace(/_/g, " ").toLowerCase();
        stations.push({ id: c.id, name: c.name, label: `${"— ".repeat(depth)}${c.name}${c.name.includes(kind) ? "" : ` (${kind})`}${c.grade ? ` · Grade ${c.grade}` : ""}`, divisionId: d.id, unitType: c.unit_type, depth });
        walk(c.id, depth + 1);
      }
    };
    walk(d.id, 1);
  }
  // The searchable list submits by label: make each label unique within its Division (add the parent's name).
  for (const d of divisions) {
    const list = stations.filter((s) => s.divisionId === d.id);
    const seen = new Map<string, number>();
    for (const s of list) seen.set(s.label, (seen.get(s.label) ?? 0) + 1);
    for (const s of list) if ((seen.get(s.label) ?? 0) > 1) s.label = `${s.label} · ${byId.get(byId.get(s.id)?.parent_id ?? "")?.name ?? s.id}`;
  }
  const roles = ROLES.filter((r) => !NOT_REQUESTABLE.includes(r.code)).map((r) => ({ code: r.code, name: r.name, unitTypes: [...r.assignableTo] as string[] }));
  return { hq: { id: hq.id, name: hq.name }, ranks: await all<{ code: string; name: string }>(db, "SELECT code, name FROM ranks ORDER BY seniority"), divisions, stations, roles };
}

const LEVEL_OF: Record<string, PostingLevel> = { SERVICE_HQ: "SERVICE_HQ", HQ_OFFICE: "SERVICE_HQ", PROVINCIAL_DIVISION: "DIVISION", DISTRICT: "DISTRICT", STATION: "STATION", POST: "POST", FORMATION: "FORMATION" };

/**
 * Resolves Division + Station to the posting unit, checking that the Station belongs to that Division in the tree
 * (a Station of another Division, or a unit typed by hand, is refused), and derives the District and formation.
 */
export async function resolvePosting(db: DB, p: { divisionId?: string | null; stationId?: string | null }, cat?: RegistrationCatalogue) {
  const c = cat ?? await registrationCatalogue(db);
  const division = c.divisions.find((d) => d.id === p.divisionId);
  if (!division) throw fieldError("divisionId", "Select your Division from the list.");
  if (!p.stationId) throw fieldError("stationId", "Select your Station, unit or headquarters.");
  const station = c.stations.find((s) => s.id === p.stationId);
  if (!station) throw fieldError("stationId", "Select a Station from the list.");
  if (station.divisionId !== division.id) throw fieldError("stationId", "This Station does not belong to the selected Division.");
  const district = await one<{ id: string }>(db, `SELECT a.id FROM org_unit_closure cl JOIN org_units a ON a.id = cl.ancestor_id WHERE cl.descendant_id = ? AND a.unit_type = 'DISTRICT' ORDER BY cl.depth LIMIT 1`, station.id);
  return {
    postingUnitId: station.id, unitType: station.unitType, level: LEVEL_OF[station.unitType] ?? "UNIT",
    divisionId: division.id, districtId: district?.id ?? null, stationId: station.id === division.id ? null : station.id,
    formationId: division.kind === "SPECIALISED" ? division.id : null,
  };
}

/** A requested role: "NONE", or a requestable role that can be assigned at the posting's unit type. */
function checkRequestedRole(code: string, unitType: string): RoleCode | null {
  if (!code || code === "NONE") return null;
  const r = ROLE_BY_CODE[code as RoleCode];
  if (!r || NOT_REQUESTABLE.includes(r.code)) throw fieldError("requestedRole", "Select a role from the list.");
  if (!(r.assignableTo as readonly string[]).includes(unitType)) throw fieldError("requestedRole", "This role does not exist at the selected Station or unit.");
  return r.code;
}

/** Zambian mobile numbers: 260 followed by 9 digits beginning 7 or 9 (accepts 09…, +260…, 00260…). */
export function zambianMobile(raw: string): string | null {
  const n = normalisePhone(raw, "260");
  return n && /^260[79]\d{8}$/.test(n) ? n : null;
}
/** Full names → registry surname (last name) and first names. */
export function splitNames(full: string) {
  const parts = full.trim().split(/\s+/);
  return { surname: parts[parts.length - 1], firstNames: parts.slice(0, -1).join(" ") };
}

// ── The 12 fields ─────────────────────────────────────────────────────────────────────────────────────────────────

const NAME = /^[A-Za-z][A-Za-z' .-]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const officerFields = {
  serviceNumber: identifierField("serviceNumber", { upper: true }),
  rankCode: z.string().min(1, "Select your rank."),
  fullNames: z.string().trim().min(5, "Enter the full names.").max(140).refine((v) => v.split(/\s+/).length >= 2, "Enter at least the first name and surname.").refine((v) => NAME.test(v), "Use letters, spaces, apostrophes, dots and hyphens only.")
    .refine((v) => isProduction() || /\b(demo|synthetic)\b/i.test(v), "Development registrations must use clearly synthetic names (include 'Demo' or 'Synthetic')."),
  employeeNumber: identifierField("employeeNumber", { upper: true }),
  position: z.string().trim().min(3, "Enter the position or appointment.").max(120),
  divisionId: z.string().min(1, "Select the Division."),
  phone: z.string().trim().min(1, "Enter the phone number."),
  stationId: z.string().min(1, "Select the Station."),
  email: z.string().trim().max(120).refine((v) => EMAIL.test(v) && !v.endsWith(".invalid"), "Enter a valid email address."),
  requestedRole: z.string().min(1, "Select the role requested, or the option for no additional role."),
};
export const registrationSchema = z.object({
  ...officerFields,
  password: z.string().min(1, "Create a password."),
  confirmPassword: z.string().min(1, "Confirm the password."),
  acceptTerms: z.literal(true, { message: "Confirm the information and accept the Terms of Use and Data Policy." }),
});
export type RegistrationInput = z.input<typeof registrationSchema>;
export const adminCreateSchema = z.object({
  ...officerFields,
  verificationMethod: z.enum(Object.keys(VERIFICATION_METHODS) as [keyof typeof VERIFICATION_METHODS, ...Array<keyof typeof VERIFICATION_METHODS>], { message: "Record how the officer's identity was verified." }),
  verificationNote: z.string().trim().min(10, "Describe the verification (document seen, file reference or confirming command), at least 10 characters.").max(300),
  acknowledge: z.literal(true, { message: "Confirm that you verified the officer's identity and are registering on the officer's behalf." }),
});
export type AdminCreateInput = z.input<typeof adminCreateSchema>;

const ATTEMPT_LIMIT = 10;
async function attempt(db: DB, client: string, outcome: string) {
  await run(db, "INSERT INTO registration_attempts (client_key, outcome, created_at) VALUES (?,?,?)", client, outcome, nowIso());
}

/** Personnel-register comparison (for administrators only; the applicant is never told what the registry holds). */
async function compareWithRegistry(db: DB, r: { service_number: string; employee_number: string; rank_code: string; full_names: string; posting_unit_id: string }) {
  const p = await one<{ id: string; rank_code: string; name_key: string; home_unit_id: string; employee_number: string | null; employment_status: string }>(db,
    "SELECT id, rank_code, name_key, home_unit_id, employee_number, employment_status FROM personnel_records WHERE UPPER(service_number) = UPPER(?)", r.service_number);
  if (!p) return { match: "NOT_FOUND" as const, notes: "No personnel record has this Service Number: the administrator verifies the officer's identity manually.", personnelId: null, homeUnitId: null as string | null, blocking: [] as string[], transfer: false };
  const n = splitNames(r.full_names);
  const blocking: string[] = [];
  const notes: string[] = [];
  if (p.employment_status !== "SERVING") blocking.push(`The registry record is not SERVING (${p.employment_status}).`);
  if (p.rank_code !== r.rank_code) blocking.push("The rank differs from the registry.");
  if (p.name_key !== nameKey(n.surname, n.firstNames)) blocking.push("The names differ from the registry.");
  if (p.employee_number && p.employee_number !== r.employee_number) blocking.push("The Employee Number differs from the registry.");
  const transfer = p.home_unit_id !== r.posting_unit_id;
  if (transfer) notes.push("The posting differs from the registry: approval records a transfer, keeping the posting history.");
  return { match: blocking.length || transfer ? "DIFFERENCES" as const : "MATCHED" as const, notes: [...blocking, ...notes].join(" ") || null, personnelId: p.id, homeUnitId: p.home_unit_id, blocking, transfer };
}

async function uniqueness(db: DB, serviceNumber: string, employeeNumber: string, exceptId?: string) {
  if (serviceNumber === employeeNumber) throw fieldError("employeeNumber", "The Employee Number must be different from the Service Number.");
  if (await one(db, "SELECT u.id FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE UPPER(p.service_number) = UPPER(?) AND u.status <> 'REMOVED'", serviceNumber))
    throw fieldError("serviceNumber", "An account already exists for this Service Number. One officer, one account: sign in, or contact your System Administrator.");
  if (await one(db, "SELECT id FROM personnel_records WHERE employee_number = ? AND UPPER(service_number) <> UPPER(?)", employeeNumber, serviceNumber))
    throw fieldError("employeeNumber", "This Employee Number is recorded for another officer. Contact your System Administrator.");
  const open = await one<{ id: string; service_number: string }>(db, `SELECT id, service_number FROM officer_registrations WHERE status IN ('PENDING_VERIFICATION','PENDING_APPROVAL','APPROVED')
      AND (UPPER(service_number) = UPPER(?) OR employee_number = ?) ${exceptId ? "AND id <> ?" : ""} LIMIT 1`, serviceNumber, employeeNumber, ...(exceptId ? [exceptId] : []));
  if (open) throw fieldError(open.service_number.toUpperCase() === serviceNumber.toUpperCase() ? "serviceNumber" : "employeeNumber", "A registration with this number is already being processed.");
}

/** Administrators who handle a registration for a posting (Superadmin, HQ Tech, and System Administrators in scope). */
async function taskAdministrators(db: DB, reg: { id: string; reference: string; posting_unit_id: string }) {
  for (const u of await usersHoldingPermissionAt(db, REVIEW, reg.posting_unit_id)) {
    await createTaskOnce(db, { userId: u, title: `Officer registration ${reg.reference} awaiting review`, body: "Verify the officer's identity, rank, posting and position, then approve and activate, or reject.",
      link: `/app/admin/registrations/${reg.id}`, category: "ACCOUNT", sourceKey: `registration:${reg.id}:${u}` });
  }
}
async function event(db: DB, registrationId: string, action: string, actorId: string | null, note?: string | null) {
  await run(db, "INSERT INTO officer_registration_events (id, registration_id, action, actor_user_id, note, at) VALUES (?,?,?,?,?,?)", newId("rge"), registrationId, action, actorId, note?.slice(0, 500) ?? null, nowIso());
}

/** Common validation of the officer fields (both methods). */
async function validateOfficer(db: DB, d: { serviceNumber: string; employeeNumber: string; rankCode: string; position: string; divisionId: string; stationId: string; phone: string; requestedRole: string }) {
  const phone = zambianMobile(d.phone);
  if (!phone) throw fieldError("phone", "Enter a valid Zambian phone number, for example 0971 234 567.");
  if (!(await one(db, "SELECT code FROM ranks WHERE code = ?", d.rankCode))) throw fieldError("rankCode", "Select a rank from the list.");
  screen(d.position);
  const posting = await resolvePosting(db, { divisionId: d.divisionId, stationId: d.stationId });
  const requestedRole = checkRequestedRole(d.requestedRole, posting.unitType);
  return { phone, posting, requestedRole };
}

// ── Method 1: officer self-registration (public) ──────────────────────────────────────────────────────────────────

/**
 * Receives a registration from the public form. Validates every field (server side), checks uniqueness, resolves the
 * posting through the organisation tree and compares the details with the personnel register. Creates NO account.
 */
export async function submitRegistration(db: DB, input: RegistrationInput, client: string): Promise<{ id: string; reference: string; token: string; status: string }> {
  if ((await setting(db, "registration.enabled")) !== "1") throw forbidden("Officer registration is not open. Contact your System Administrator.");
  const recent = Number((await one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM registration_attempts WHERE client_key = ? AND created_at > ?", client, new Date(now().getTime() - 3600_000).toISOString()))?.c ?? 0);
  if (recent >= ATTEMPT_LIMIT) {
    await audit(db, { actorId: null, action: "registration.submit", outcome: "DENIED", category: "SECURITY", details: { reason: "client_throttled" } });
    throw conflict("Too many registration attempts from this device. Try again in an hour.");
  }
  await attempt(db, client, "ATTEMPT");
  const d = registrationSchema.parse(input);
  if (d.password !== d.confirmPassword) throw fieldError("confirmPassword", "The passwords do not match.");
  const pw = passwordProblem(d.password, d.serviceNumber);
  if (pw) throw fieldError("password", pw);
  const { phone, posting, requestedRole } = await validateOfficer(db, d);
  await uniqueness(db, d.serviceNumber, d.employeeNumber);
  const cmp = await compareWithRegistry(db, { service_number: d.serviceNumber, employee_number: d.employeeNumber, rank_code: d.rankCode, full_names: d.fullNames, posting_unit_id: posting.postingUnitId });
  const otpNeeded = (await setting(db, "registration.require_phone_otp")) === "1" && (await otpAvailability(db)).ok;
  const status = otpNeeded ? "PENDING_VERIFICATION" : "PENDING_APPROVAL";
  const token = crypto.randomBytes(32).toString("base64url");
  const hash = await hashPassword(d.password);
  const id = newId("reg");
  const t = nowIso();
  let reference = "";
  try {
    await tx(db, async (c) => {
      reference = await insertRegistration(c, { id, origin: "SELF", d, phone, posting, requestedRole, cmp, passwordHash: hash, tokenHash: sha(token), client, status, termsAcceptedAt: t, submittedBy: null });
      await event(c, id, "SUBMITTED", null, otpNeeded ? "Mobile number verification by SMS code required." : "Mobile number not verified by SMS code (verification not available).");
      await audit(c, { actorId: null, action: "registration.submit", category: "IAM", entityType: "officer_registration", entityId: id, orgUnitId: posting.postingUnitId,
        details: { reference, origin: "SELF", level: posting.level, personnelMatch: cmp.match, requestedRole, status } });
      if (status === "PENDING_APPROVAL") await taskAdministrators(c, { id, reference, posting_unit_id: posting.postingUnitId });
    });
  } catch (e) {
    // The unique open-request columns close the race between two simultaneous submissions.
    if (e && typeof e === "object" && "code" in e && (e as { code: string }).code === "ER_DUP_ENTRY") throw fieldError("serviceNumber", "A registration with this number is already being processed.");
    throw e;
  }
  await attempt(db, client, "SUBMITTED");
  return { id, reference, token, status };
}

async function insertRegistration(c: DB, x: {
  id: string; origin: "SELF" | "ADMIN_ASSISTED"; d: z.infer<z.ZodObject<typeof officerFields>>; phone: string; posting: Awaited<ReturnType<typeof resolvePosting>>; requestedRole: string | null;
  cmp: Awaited<ReturnType<typeof compareWithRegistry>>; passwordHash: string | null; tokenHash: string; client: string; status: string; termsAcceptedAt: string | null; submittedBy: string | null;
  verificationMethod?: string; verificationNote?: string;
}) {
  const t = nowIso();
  const reference = await nextReference(c, "REG", "officer_registrations");
  await run(c, `INSERT INTO officer_registrations (id, reference, origin, service_number, employee_number, rank_code, full_names, position_title, posting_level, posting_unit_id, division_id, district_id, station_id,
                   formation_id, phone, email, requested_role, password_hash, status_token_hash, client_key, status, personnel_match, match_notes, personnel_id, terms_accepted_at, admin_acknowledged_at,
                   submitted_by, verification_method, verification_note, created_at, updated_at)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    x.id, reference, x.origin, x.d.serviceNumber, x.d.employeeNumber, x.d.rankCode, x.d.fullNames.replace(/\s+/g, " "), x.d.position, x.posting.level, x.posting.postingUnitId, x.posting.divisionId,
    x.posting.districtId, x.posting.stationId, x.posting.formationId, x.phone, x.d.email.toLowerCase(), x.requestedRole, x.passwordHash, x.tokenHash, x.client, x.status, x.cmp.match, x.cmp.notes,
    x.cmp.personnelId, x.termsAcceptedAt, x.origin === "ADMIN_ASSISTED" ? t : null, x.submittedBy, x.verificationMethod ?? null, x.verificationNote ?? null, t, t);
  return reference;
}

async function byToken(db: DB, token: string) {
  if (!token || token.length < 20) return null;
  return one<{ id: string; reference: string; status: string; phone: string; phone_verified_at: string | null; created_at: string; decided_at: string | null; decision_reason: string | null }>(db,
    "SELECT id, reference, status, phone, phone_verified_at, created_at, decided_at, decision_reason FROM officer_registrations WHERE status_token_hash = ? AND origin = 'SELF'", sha(token));
}
/** The applicant's own view: reference, status and next step. Nothing from the personnel register. */
export async function registrationStatus(db: DB, token: string) {
  const r = await byToken(db, token);
  if (!r) return null;
  return { reference: r.reference, status: r.status, label: REGISTRATION_STATUS[r.status], phoneHint: `…${r.phone.slice(-4)}`, phoneVerified: Boolean(r.phone_verified_at),
    submittedAt: r.created_at, decidedAt: r.decided_at, reason: r.status === "REJECTED" ? r.decision_reason : null, otp: (await otpAvailability(db)).ok };
}

// ── Mobile number verification (provider-managed OTP, DEC-110) ────────────────────────────────────────────────────

/** Sends a code to the registration's number. Same limits as signed-in OTP: 30 s, 3 per 10 minutes, daily cap. */
export async function requestRegistrationOtp(db: DB, token: string): Promise<{ expiresAt: string; phoneHint: string }> {
  const r = await byToken(db, token);
  if (!r) throw notFound();
  if (r.status !== "PENDING_VERIFICATION") throw conflict("This registration does not need a verification code.");
  const avail = await otpAvailability(db);
  if (!avail.ok) throw invalid(avail.reason);
  const h = phoneHash(r.phone);
  const t = now().getTime();
  const iso = (ms: number) => new Date(ms).toISOString();
  const count = async (where: string, ...p: unknown[]) => Number((await one<{ c: number }>(db, `SELECT COUNT(*) AS c FROM otp_requests WHERE ${where}`, ...p))?.c ?? 0);
  if (await count("(registration_id = ? OR phone_hash = ?) AND created_at > ?", r.id, h, iso(t - 30_000))) throw conflict("Wait 30 seconds before requesting another code.");
  if (await count("(registration_id = ? OR phone_hash = ?) AND created_at > ?", r.id, h, iso(t - 10 * 60_000)) >= 3) throw conflict("At most 3 codes can be requested in 10 minutes. Try again later.");
  if (await count("registration_id = ? AND created_at > ?", r.id, iso(t - 86400_000)) >= Math.max(1, Number(await setting(db, "otp.daily_per_user")) || 10)) throw conflict("The daily limit of verification codes has been reached.");
  const length = Math.min(8, Math.max(4, Number(await setting(db, "otp.length")) || 6));
  const minutes = Math.min(10, Math.max(1, Number(await setting(db, "otp.expires_minutes")) || 5));
  const id = newId("otp");
  const hint = `…${r.phone.slice(-4)}`;
  let sent: { requestId: string; expiresInSeconds: number };
  try {
    sent = await smartforeOtpSend(db, { to: r.phone, brand: await setting(db, "otp.brand"), length, expiresIn: minutes, reference: id });
  } catch (e) {
    await run(db, "INSERT INTO otp_requests (id, registration_id, purpose, phone_hash, phone_hint, provider, status, last_reason, expires_at, created_at) VALUES (?,?, 'REGISTRATION', ?, ?, 'SMARTFORE', 'FAILED', ?, ?, ?)",
      id, r.id, h, hint, (e instanceof ChannelError ? e.code ?? "error" : "error").slice(0, 30), iso(t), iso(t));
    throw invalid(e instanceof ChannelError ? e.message : "The code could not be sent.");
  }
  const expiresAt = iso(t + sent.expiresInSeconds * 1000);
  await tx(db, async (c) => {
    await run(c, "UPDATE otp_requests SET status = 'SUPERSEDED' WHERE registration_id = ? AND status = 'SENT'", r.id);
    await run(c, "INSERT INTO otp_requests (id, registration_id, purpose, phone_hash, phone_hint, provider, provider_request_id, status, expires_at, created_at) VALUES (?,?, 'REGISTRATION', ?, ?, 'SMARTFORE', ?, 'SENT', ?, ?)",
      id, r.id, h, hint, sent.requestId, expiresAt, iso(t));
    await audit(c, { actorId: null, action: "registration.otp.request", category: "SECURITY", entityType: "officer_registration", entityId: r.id, details: { phone: hint } });
  });
  return { expiresAt, phoneHint: hint };
}

/** Checks the typed code with the provider (never stored or logged). Success moves the request to review. */
export async function verifyRegistrationOtp(db: DB, token: string, code: string): Promise<{ status: string }> {
  const r = await byToken(db, token);
  if (!r) throw notFound();
  if (r.status !== "PENDING_VERIFICATION") throw conflict("This registration does not need a verification code.");
  if (!/^\d{4,8}$/.test(code.trim())) throw invalid("Enter the code you received (digits only).");
  const o = await one<{ id: string; provider_request_id: string | null; attempts: number; expires_at: string; phone_hash: string }>(db,
    "SELECT id, provider_request_id, attempts, expires_at, phone_hash FROM otp_requests WHERE registration_id = ? AND status = 'SENT' ORDER BY created_at DESC LIMIT 1", r.id);
  if (!o) throw conflict("Request a code first.");
  if (Date.parse(o.expires_at) < now().getTime()) {
    await run(db, "UPDATE otp_requests SET status = 'EXPIRED', last_reason = 'expired' WHERE id = ?", o.id);
    throw conflict(OTP_REASONS.expired);
  }
  if (o.phone_hash !== phoneHash(r.phone)) throw conflict("The number changed after the code was sent: request a new code.");
  let res: { valid: boolean; reason: string | null };
  try { res = await smartforeOtpVerify(db, { to: r.phone, code: code.trim(), requestId: o.provider_request_id ?? "" }); }
  catch (e) { throw invalid(e instanceof ChannelError ? e.message : "The code could not be checked. Try again."); }
  if (!res.valid) {
    const attempts = o.attempts + 1;
    const reason = res.reason ?? "wrong_code";
    const locked = reason === "too_many_attempts" || attempts >= 5;
    await run(db, "UPDATE otp_requests SET attempts = ?, status = ?, last_reason = ? WHERE id = ?", attempts, locked ? "LOCKED" : reason === "expired" || reason === "not_found" ? "EXPIRED" : "SENT", reason.slice(0, 30), o.id);
    await audit(db, { actorId: null, action: "registration.otp.verify", outcome: "DENIED", category: "SECURITY", entityType: "officer_registration", entityId: r.id, details: { reason, attempts } });
    throw invalid(locked ? OTP_REASONS.too_many_attempts : OTP_REASONS[reason] ?? "The code is not correct.");
  }
  const t = nowIso();
  const reg = (await one<{ id: string; reference: string; posting_unit_id: string }>(db, "SELECT id, reference, posting_unit_id FROM officer_registrations WHERE id = ?", r.id))!;
  await tx(db, async (c) => {
    await run(c, "UPDATE otp_requests SET status = 'VERIFIED', verified_at = ? WHERE id = ? AND status = 'SENT'", t, o.id);
    await run(c, "UPDATE officer_registrations SET status = 'PENDING_APPROVAL', phone_verified_at = ?, updated_at = ?, version = version + 1 WHERE id = ? AND status = 'PENDING_VERIFICATION'", t, t, r.id);
    await event(c, r.id, "PHONE_VERIFIED", null, `Mobile number …${r.phone.slice(-4)} verified by SMS code.`);
    await audit(c, { actorId: null, action: "registration.otp.verify", category: "SECURITY", entityType: "officer_registration", entityId: r.id });
    await taskAdministrators(c, reg);
  });
  return { status: "PENDING_APPROVAL" };
}

// ── Review queue (Superadmin and System Administrators) ───────────────────────────────────────────────────────────

export interface RegistrationRow {
  id: string; reference: string; origin: string; service_number: string; employee_number: string; full_names: string; rank_name: string; position_title: string; posting_level: PostingLevel;
  posting_name: string; division_name: string | null; formation_name: string | null; phone: string; email: string | null; phone_verified_at: string | null; status: string; personnel_match: string;
  requested_role: string | null; created_at: string; decided_at: string | null; posting_unit_id: string;
}
const ROW_SQL = `SELECT r.id, r.reference, r.origin, r.service_number, r.employee_number, r.full_names, k.name AS rank_name, r.position_title, r.posting_level, o.name AS posting_name, dv.name AS division_name,
    f.name AS formation_name, r.phone, r.email, r.phone_verified_at, r.status, r.personnel_match, r.requested_role, r.created_at, r.decided_at, r.posting_unit_id
  FROM officer_registrations r JOIN ranks k ON k.code = r.rank_code JOIN org_units o ON o.id = r.posting_unit_id LEFT JOIN org_units dv ON dv.id = r.division_id LEFT JOIN org_units f ON f.id = r.formation_id`;

function scopeWhere(actor: Actor): { sql: string; params: string[] } | null {
  const s = scopeFor(actor, REVIEW);
  if (s.national) return { sql: "", params: [] };
  if (!s.units.length) return null;
  return { sql: `r.posting_unit_id IN (${s.units.map(() => "?").join(",")})`, params: s.units };
}

/** Registrations whose posting lies within the administrator's scope. */
export async function listRegistrations(db: DB, actor: Actor, f: { status?: string; q?: string; origin?: string } = {}): Promise<RegistrationRow[]> {
  await requirePermission(db, actor, REVIEW, undefined, { type: "officer_registration" });
  const scope = scopeWhere(actor);
  if (!scope) return [];
  const where: string[] = []; const p: unknown[] = [];
  if (f.status === "OPEN" || !f.status) where.push("r.status IN ('PENDING_VERIFICATION','PENDING_APPROVAL','APPROVED')");
  else if (f.status !== "ALL" && f.status in REGISTRATION_STATUS) { where.push("r.status = ?"); p.push(f.status); }
  if (f.origin === "SELF" || f.origin === "ADMIN_ASSISTED") { where.push("r.origin = ?"); p.push(f.origin); }
  const q = f.q?.trim().toUpperCase();
  if (q) { where.push("(UPPER(r.service_number) LIKE ? OR UPPER(r.employee_number) LIKE ? OR r.reference LIKE ? OR UPPER(r.full_names) LIKE ?)"); p.push(`${q}%`, `${q}%`, `${q}%`, `%${q}%`); }
  if (scope.sql) { where.push(scope.sql); p.push(...scope.params); }
  return all<RegistrationRow>(db, `${ROW_SQL} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY r.created_at DESC LIMIT 300`, ...p);
}

/** Headline figures for the account-management dashboard, within scope. */
export async function registrationOverview(db: DB, actor: Actor) {
  await requirePermission(db, actor, REVIEW, undefined, { type: "officer_registration" });
  const scope = scopeWhere(actor);
  const empty = { total: 0, PENDING_VERIFICATION: 0, PENDING_APPROVAL: 0, APPROVED: 0, ACTIVATED: 0, REJECTED: 0, suspended: 0, adminCreated: 0 };
  if (!scope) return empty;
  const w = scope.sql ? `WHERE ${scope.sql}` : "";
  const rows = await all<{ status: string; origin: string; c: number }>(db, `SELECT r.status, r.origin, COUNT(*) AS c FROM officer_registrations r ${w} GROUP BY r.status, r.origin`, ...scope.params);
  const out = { ...empty };
  for (const r of rows) { out.total += Number(r.c); if (r.status in out) (out as Record<string, number>)[r.status] += Number(r.c); if (r.origin === "ADMIN_ASSISTED") out.adminCreated += Number(r.c); }
  out.suspended = Number((await one<{ c: number }>(db, `SELECT COUNT(*) AS c FROM officer_registrations r JOIN users u ON u.id = r.user_id ${w ? `${w} AND` : "WHERE"} u.status = 'SUSPENDED'`, ...scope.params))?.c ?? 0);
  return out;
}

type FullRow = RegistrationRow & { rank_code: string; division_id: string | null; district_id: string | null; station_id: string | null; formation_id: string | null; match_notes: string | null;
  personnel_id: string | null; user_id: string | null; decided_by: string | null; decision_reason: string | null; version: number; submitted_by: string | null; verification_method: string | null;
  verification_note: string | null; terms_accepted_at: string | null; admin_acknowledged_at: string | null; approved_at: string | null; activated_at: string | null };
async function loadInScope(db: DB, actor: Actor, id: string): Promise<FullRow> {
  const r = await one<FullRow>(db, `${ROW_SQL.replace("r.posting_unit_id\n", "r.posting_unit_id, r.rank_code, r.division_id, r.district_id, r.station_id, r.formation_id, r.match_notes, r.personnel_id, r.user_id, r.decided_by, r.decision_reason, r.version, r.submitted_by, r.verification_method, r.verification_note, r.terms_accepted_at, r.admin_acknowledged_at, r.approved_at, r.activated_at\n")} WHERE r.id = ?`, id);
  if (!r || !can(actor, REVIEW, r.posting_unit_id)) {
    await audit(db, { actorId: actor.userId, action: "registration.view", outcome: "DENIED", category: "SECURITY", entityType: "officer_registration", entityId: id });
    throw notFound();
  }
  return r;
}

/** Whether the actor is the officer concerned (by Service Number or Employee Number on the actor's own record). */
async function isApplicant(db: DB, actor: Actor, r: { service_number: string; employee_number: string }) {
  const me = await one<{ service_number: string | null; employee_number: string | null }>(db, "SELECT p.service_number, p.employee_number FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = ?", actor.userId);
  return Boolean(me && ((me.service_number ?? "").toUpperCase() === r.service_number.toUpperCase() || (me.employee_number && me.employee_number === r.employee_number)));
}

export async function registrationDetail(db: DB, actor: Actor, id: string) {
  const r = await loadInScope(db, actor, id);
  const path = await membershipPath(db, r.posting_unit_id);
  const events = await all<{ action: string; note: string | null; at: string; actor_name: string | null }>(db,
    "SELECT e.action, e.note, e.at, u.display_name AS actor_name FROM officer_registration_events e LEFT JOIN users u ON u.id = e.actor_user_id WHERE e.registration_id = ? ORDER BY e.at", id);
  const registry = r.personnel_id ? await one<{ personnel_ref: string; rank_name: string; surname: string; first_names: string; home_unit: string; employment_status: string; employee_number: string | null }>(db,
    `SELECT p.personnel_ref, k.name AS rank_name, p.surname, p.first_names, o.name AS home_unit, p.employment_status, p.employee_number FROM personnel_records p JOIN ranks k ON k.code = p.rank_code
       JOIN org_units o ON o.id = p.home_unit_id WHERE p.id = ?`, r.personnel_id) : null;
  const cmp = ["PENDING_VERIFICATION", "PENDING_APPROVAL"].includes(r.status) ? await compareWithRegistry(db, r) : null;
  const self = await isApplicant(db, actor, r);
  const submittedBy = r.submitted_by ? (await one<{ n: string }>(db, "SELECT display_name AS n FROM users WHERE id = ?", r.submitted_by))?.n ?? null : null;
  const account = r.user_id ? await one<{ status: string; must_change_password: number; last_login_at: string | null }>(db, "SELECT status, must_change_password, last_login_at FROM users WHERE id = ?", r.user_id) : null;
  const roleGranted = r.user_id && r.requested_role ? Boolean(await one(db, "SELECT id FROM role_assignments WHERE user_id = ? AND role_code = ? AND revoked_at IS NULL", r.user_id, r.requested_role)) : false;
  return {
    registration: r, path: path.path.map((u) => u.name), events, registry, recordedAs: splitNames(r.full_names), self, submittedBy, account,
    requestedRoleName: r.requested_role ? ROLE_BY_CODE[r.requested_role as RoleCode]?.name ?? r.requested_role : null, roleGranted,
    blocking: cmp?.blocking ?? [], transfer: cmp?.transfer ?? false,
    canApprove: !self && r.status === "PENDING_APPROVAL", canActivate: !self && r.status === "APPROVED", canReject: !self && OPEN.includes(r.status),
    canGrantRole: Boolean(r.user_id && r.requested_role && !roleGranted && hasPermission(actor, "grant.assign")),
  };
}

export const correctionSchema = z.object({
  rankCode: z.string().min(1), fullNames: officerFields.fullNames, position: officerFields.position, employeeNumber: identifierField("employeeNumber", { upper: true }),
  divisionId: z.string().min(1), stationId: z.string().min(1), phone: officerFields.phone, email: officerFields.email, requestedRole: officerFields.requestedRole,
  reason: z.string().trim().min(10, "Record why the application is corrected (at least 10 characters)."),
});

/**
 * Authorised correction of an open application, with the reason recorded (the "request corrections" step: the
 * administrator corrects to what Service records show). A wrong Service Number is a different officer: reject instead.
 */
export async function correctRegistration(db: DB, actor: Actor, id: string, input: z.input<typeof correctionSchema>) {
  const r = await loadInScope(db, actor, id);
  if (!["PENDING_VERIFICATION", "PENDING_APPROVAL"].includes(r.status)) throw conflict("Only an application awaiting approval can be corrected.");
  if (await isApplicant(db, actor, r)) throw forbidden("You cannot correct your own registration.");
  const d = correctionSchema.parse(input);
  const v = await validateOfficer(db, { ...d, serviceNumber: r.service_number });
  if (!can(actor, REVIEW, v.posting.postingUnitId)) throw forbidden("The corrected posting is outside your authorised scope.");
  await uniqueness(db, r.service_number, d.employeeNumber, id);
  const cmp = await compareWithRegistry(db, { service_number: r.service_number, employee_number: d.employeeNumber, rank_code: d.rankCode, full_names: d.fullNames, posting_unit_id: v.posting.postingUnitId });
  const changes = ([["rank", r.rank_code, d.rankCode], ["fullNames", r.full_names, d.fullNames], ["position", r.position_title, d.position], ["employeeNumber", r.employee_number, d.employeeNumber],
    ["posting", r.posting_unit_id, v.posting.postingUnitId], ["phone", r.phone, v.phone], ["email", r.email, d.email.toLowerCase()], ["requestedRole", r.requested_role, v.requestedRole]] as Array<[string, string | null, string | null]>)
    .filter(([, a, b]) => (a ?? "") !== (b ?? ""));
  if (!changes.length) throw invalid("No changes to record.");
  const t = nowIso();
  await tx(db, async (c) => {
    const done = await run(c, `UPDATE officer_registrations SET rank_code = ?, full_names = ?, position_title = ?, employee_number = ?, posting_level = ?, posting_unit_id = ?, division_id = ?, district_id = ?, station_id = ?,
        formation_id = ?, phone = ?, email = ?, requested_role = ?, personnel_match = ?, match_notes = ?, personnel_id = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?`,
      d.rankCode, d.fullNames, d.position, d.employeeNumber, v.posting.level, v.posting.postingUnitId, v.posting.divisionId, v.posting.districtId, v.posting.stationId, v.posting.formationId,
      v.phone, d.email.toLowerCase(), v.requestedRole, cmp.match, cmp.notes, cmp.personnelId, t, id, r.version);
    if (!done.changes) throw conflict("The registration was changed by someone else. Reload and try again.");
    await event(c, id, "CORRECTED", actor.userId, `${changes.map(([f]) => f).join(", ")}: ${d.reason}`);
    await audit(c, { actorId: actor.userId, action: "registration.correct", category: "IAM", entityType: "officer_registration", entityId: id, orgUnitId: v.posting.postingUnitId,
      details: { changes: changes.map(([field, from, to]) => ({ field, from: field === "phone" ? null : from, to: field === "phone" ? null : to })), reason: d.reason } });
  });
}

/** A unique internal account label (sign-in is by Service Number; the label is never shown as an identifier). */
async function accountLabel(db: DB, serviceNumber: string) {
  const base = `${isProduction() ? "officer" : "demo.officer"}.${serviceNumber.toLowerCase().replace(/[^a-z0-9]/g, "")}`.slice(0, 70);
  let name = base; let i = 1;
  while (await one(db, "SELECT id FROM users WHERE username = ?", name)) name = `${base}.${++i}`;
  return name;
}

/** Closes the officer's current formation membership and opens a new one (or none), keeping the history. */
export async function setFormationMembership(db: DB, actorId: string | null, personnelId: string, formationId: string | null, reason: string) {
  const cur = await one<{ id: string; formation_id: string }>(db, "SELECT id, formation_id FROM personnel_formation_memberships WHERE personnel_id = ? AND valid_to IS NULL", personnelId);
  if ((cur?.formation_id ?? null) === formationId) return false;
  if (cur) await run(db, "UPDATE personnel_formation_memberships SET valid_to = ? WHERE id = ?", today(), cur.id);
  if (formationId) await run(db, "INSERT INTO personnel_formation_memberships (id, personnel_id, formation_id, valid_from, reason, recorded_by, created_at) VALUES (?,?,?,?,?,?,?)",
    newId("pfm"), personnelId, formationId, today(), reason.slice(0, 200), actorId, nowIso());
  return true;
}

/**
 * Approval: the administrator confirms the officer's identity and posting. The personnel register is updated
 * (record created, or Employee Number, contact details, posting as a transfer with history, and formation) and the
 * request becomes APPROVED. With `activate`, the account is activated in the same step.
 */
export async function approveRegistration(db: DB, actor: Actor, id: string, input: { reason: string; expectedVersion?: number; activate?: boolean }): Promise<{ personnelId: string; userId?: string; temporaryPassword?: string }> {
  const r = await loadInScope(db, actor, id);
  if (await isApplicant(db, actor, r)) {
    await audit(db, { actorId: actor.userId, action: "registration.approve", outcome: "DENIED", category: "SECURITY", entityType: "officer_registration", entityId: id, details: { reason: "self_approval" } });
    throw forbidden("You cannot decide your own registration. Another System Administrator must review it.");
  }
  if (r.status === "PENDING_VERIFICATION") throw conflict("The applicant has not yet verified the mobile number.");
  if (r.status !== "PENDING_APPROVAL") throw conflict("This registration is not awaiting approval.");
  if (input.expectedVersion !== undefined && input.expectedVersion !== r.version) throw conflict("The registration was changed by someone else. Reload and try again.");
  const reason = input.reason?.trim() ?? "";
  if (reason.length < 10) throw invalid("Record how the officer's identity and posting were verified (at least 10 characters).");
  screen(reason);
  const posting = await resolvePosting(db, { divisionId: r.division_id, stationId: r.posting_unit_id });
  if (!(await membershipPath(db, posting.postingUnitId)).rooted) throw conflict("The posting does not resolve to Service Headquarters. The organisation structure must be corrected first.");
  await uniqueness(db, r.service_number, r.employee_number, id);
  const cmp = await compareWithRegistry(db, r);
  if (cmp.blocking.length) throw conflict(`The application differs from the personnel register: ${cmp.blocking.join(" ")} Correct the application first.`);
  if (cmp.transfer && cmp.homeUnitId && !can(actor, REVIEW, cmp.homeUnitId))
    throw forbidden("The posting differs from the personnel register and the officer's current unit is outside your scope. A System Administrator covering both units must approve it.");
  const unitRow = (await one<{ tenant_id: string }>(db, "SELECT tenant_id FROM org_units WHERE id = ?", r.posting_unit_id))!;
  const t = nowIso();
  let personnelId = cmp.personnelId;
  let out: { personnelId: string; userId?: string; temporaryPassword?: string } = { personnelId: "" };
  await tx(db, async (c) => {
    const why = `Officer registration ${r.reference}`;
    if (!personnelId) {
      personnelId = newId("per");
      const n = splitNames(r.full_names);
      const ref = `PER-${String(Number((await one<{ m: string | null }>(c, "SELECT MAX(personnel_ref) AS m FROM personnel_records"))?.m?.slice(4) ?? 0) + 1).padStart(6, "0")}`;
      await run(c, `INSERT INTO personnel_records (id, tenant_id, personnel_ref, service_number, employee_number, surname, first_names, name_key, rank_code, home_unit_id, employment_status, disposition_status,
                      verification_status, verified_by, verified_at, phone, email, synthetic, created_by, created_at, updated_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?, 'SERVING', 'AVAILABLE_HOME', 'VERIFIED', ?, ?, ?, ?, ?, ?, ?, ?)`,
        personnelId, unitRow.tenant_id, ref, r.service_number, r.employee_number, n.surname, n.firstNames, nameKey(n.surname, n.firstNames), r.rank_code, r.posting_unit_id,
        actor.userId, t, r.phone, r.email, isProduction() ? 0 : 1, actor.userId, t, t);
      await run(c, "INSERT INTO personnel_memberships (id, personnel_id, org_unit_id, valid_from, reason, recorded_by, created_at) VALUES (?,?,?,?,?,?,?)", newId("pmb"), personnelId, r.posting_unit_id, today(), why, actor.userId, t);
      await run(c, "INSERT INTO personnel_history (personnel_id, field, new_value, reason, actor_id, created_at) VALUES (?,?,?,?,?,?)", personnelId, "record", ref, `${why}: identity verified`, actor.userId, t);
      await run(c, "INSERT INTO disposition_history (personnel_id, previous_status, new_status, reason, authorised_by, effective_date, created_at) VALUES (?,NULL,'AVAILABLE_HOME',?,?,?,?)", personnelId, why, actor.userId, today(), t);
    } else {
      await run(c, "UPDATE personnel_records SET employee_number = COALESCE(employee_number, ?), phone = COALESCE(phone, ?), email = COALESCE(email, ?), verification_status = 'VERIFIED', verified_by = ?, verified_at = ?, updated_at = ?, version = version + 1 WHERE id = ?",
        r.employee_number, r.phone, r.email, actor.userId, t, t, personnelId);
      await run(c, "INSERT INTO personnel_history (personnel_id, field, new_value, reason, actor_id, created_at) VALUES (?,?,?,?,?,?)", personnelId, "verification", "VERIFIED", `${why}: identity verified`, actor.userId, t);
      if (cmp.transfer && cmp.homeUnitId) {
        // A posting change never overwrites: the previous membership is closed and the new one opened (history kept).
        await run(c, "UPDATE personnel_memberships SET valid_to = ? WHERE personnel_id = ? AND valid_to IS NULL", today(), personnelId);
        await run(c, "INSERT INTO personnel_memberships (id, personnel_id, org_unit_id, valid_from, reason, recorded_by, created_at) VALUES (?,?,?,?,?,?,?)", newId("pmb"), personnelId, r.posting_unit_id, today(), `${why}: posting verified`, actor.userId, t);
        await run(c, "UPDATE personnel_records SET home_unit_id = ?, tenant_id = ?, updated_at = ?, version = version + 1 WHERE id = ?", r.posting_unit_id, unitRow.tenant_id, t, personnelId);
        await run(c, "INSERT INTO personnel_history (personnel_id, field, old_value, new_value, reason, actor_id, created_at) VALUES (?,?,?,?,?,?,?)", personnelId, "home_unit", cmp.homeUnitId, r.posting_unit_id, `${why}: posting verified`, actor.userId, t);
      }
    }
    await setFormationMembership(c, actor.userId, personnelId!, r.formation_id, why);
    const done = await run(c, "UPDATE officer_registrations SET status = 'APPROVED', personnel_id = ?, approved_by = ?, approved_at = ?, decided_by = ?, decided_at = ?, decision_reason = ?, updated_at = ?, version = version + 1 WHERE id = ? AND status = 'PENDING_APPROVAL' AND version = ?",
      personnelId, actor.userId, t, actor.userId, t, reason, t, id, r.version);
    if (!done.changes) throw conflict("The registration was changed by someone else. Reload and try again.");
    await event(c, id, "APPROVED", actor.userId, reason);
    await audit(c, { actorId: actor.userId, action: "registration.approve", category: "IAM", entityType: "officer_registration", entityId: id, orgUnitId: r.posting_unit_id,
      details: { reference: r.reference, origin: r.origin, personnelId, newPersonnelRecord: !cmp.personnelId, transfer: cmp.transfer, formation: r.formation_id } });
    out = { personnelId: personnelId! };
    if (input.activate) out = { ...out, ...(await activateInTx(c, actor, { ...r, personnel_id: personnelId!, status: "APPROVED" })) };
  });
  return out;
}

/** Activation: creates the ACTIVE account (no role). Self-registered: the officer's own password. Assisted: a one-time temporary password. */
export async function activateRegistration(db: DB, actor: Actor, id: string): Promise<{ userId: string; temporaryPassword?: string }> {
  const r = await loadInScope(db, actor, id);
  if (await isApplicant(db, actor, r)) throw forbidden("You cannot activate your own account. Another System Administrator must do it.");
  if (r.status !== "APPROVED") throw conflict("Only an approved registration can be activated.");
  let out: { userId: string; temporaryPassword?: string } = { userId: "" };
  await tx(db, async (c) => { out = await activateInTx(c, actor, r); });
  return out;
}

async function activateInTx(c: DB, actor: Actor, r: FullRow & { personnel_id: string | null }): Promise<{ userId: string; temporaryPassword?: string }> {
  if (!r.personnel_id) throw conflict("The registration has no verified personnel record.");
  if (await one(c, "SELECT id FROM users WHERE personnel_id = ? AND status <> 'REMOVED'", r.personnel_id)) throw conflict("This officer already has an account. One officer, one account.");
  const t = nowIso();
  const assisted = r.origin === "ADMIN_ASSISTED";
  const stored = (await one<{ password_hash: string | null }>(c, "SELECT password_hash FROM officer_registrations WHERE id = ?", r.id))?.password_hash ?? null;
  const temp = assisted ? temporaryPassword() : undefined;
  const hash = assisted ? await hashPassword(temp!) : stored;
  if (!hash) throw conflict("The registration's credential is no longer available. Ask the officer to register again.");
  const userId = newId("usr");
  await run(c, `INSERT INTO users (id, username, personnel_id, display_name, position_title, status, password_hash, password_changed_at, must_change_password, password_issued_by, synthetic, provisioned_by, created_at)
                VALUES (?,?,?,?,?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?)`, userId, await accountLabel(c, r.service_number), r.personnel_id, r.full_names.slice(0, 120), r.position_title.slice(0, 120),
    hash, t, assisted ? 1 : 0, assisted ? actor.userId : null, isProduction() ? 0 : 1, actor.userId, t);
  await assignMissingUserRefs(c);
  const done = await run(c, "UPDATE officer_registrations SET status = 'ACTIVATED', user_id = ?, activated_by = ?, activated_at = ?, password_hash = NULL, updated_at = ?, version = version + 1 WHERE id = ? AND status = 'APPROVED'",
    userId, actor.userId, t, t, r.id);
  if (!done.changes) throw conflict("The registration was changed by someone else. Reload and try again.");
  await event(c, r.id, "ACTIVATED", actor.userId, assisted ? "Account activated with a one-time temporary password, to be changed at first sign-in." : "Account activated with the officer's own password.");
  await run(c, "UPDATE administrative_tasks SET status = 'DONE', completed_at = ? WHERE source_key LIKE ? AND status = 'OPEN'", t, `registration:${r.id}:%`);
  await audit(c, { actorId: actor.userId, action: "registration.activate", category: "IAM", entityType: "officer_registration", entityId: r.id, orgUnitId: r.posting_unit_id,
    details: { reference: r.reference, origin: r.origin, userId, temporaryPasswordIssued: assisted, roleGranted: null, requestedRole: r.requested_role } });
  await notify(c, userId, "Your ZPS-OMS account is active", `Registration ${r.reference} was approved and your account activated. Sign in with your Service Number${assisted ? " and the temporary password given to you; you will be asked to change it" : " and the password you chose"}. Access to modules is granted separately.`, "/app/profile", { category: "ACCOUNT" });
  await externalNotice(c, userId, "AUTH_ACCOUNT_APPROVED", { reference: r.reference }, `registration:activated:${r.id}`, "/app/profile", "ACCOUNT");
  return { userId, temporaryPassword: temp };
}

export async function rejectRegistration(db: DB, actor: Actor, id: string, reason: string) {
  const r = await loadInScope(db, actor, id);
  if (await isApplicant(db, actor, r)) throw forbidden("You cannot decide your own registration. Another System Administrator must review it.");
  if (!OPEN.includes(r.status)) throw conflict("This registration has already been decided.");
  const why = reason?.trim() ?? "";
  if (why.length < 10) throw invalid("Record the reason (at least 10 characters). The applicant sees it on the status page.");
  screen(why);
  const t = nowIso();
  await tx(db, async (c) => {
    await run(c, "UPDATE officer_registrations SET status = 'REJECTED', decided_by = ?, decided_at = ?, decision_reason = ?, password_hash = NULL, updated_at = ?, version = version + 1 WHERE id = ?", actor.userId, t, why, t, id);
    await event(c, id, "REJECTED", actor.userId, why);
    await run(c, "UPDATE administrative_tasks SET status = 'DONE', completed_at = ? WHERE source_key LIKE ? AND status = 'OPEN'", t, `registration:${id}:%`);
    await audit(c, { actorId: actor.userId, action: "registration.reject", category: "IAM", entityType: "officer_registration", entityId: id, orgUnitId: r.posting_unit_id, details: { reference: r.reference, reason: why } });
  });
}

// ── Method 2: administrator-assisted registration ("Create Officer Account") ──────────────────────────────────────

/**
 * A System Administrator creates the account on the officer's behalf (senior officers, officers who cannot use the
 * portal or need help). Same validation and duplicate checks as self-registration; the administrator records how the
 * identity was verified; the registration is approved and activated in one step, with a one-time temporary password
 * returned once (stored only as a hash). The officer is not recorded as having accepted the terms.
 */
export async function createOfficerAccount(db: DB, actor: Actor, input: AdminCreateInput) {
  await requirePermission(db, actor, CREATE, undefined, { type: "officer_registration" });
  const d = adminCreateSchema.parse(input);
  const { phone, posting, requestedRole } = await validateOfficer(db, d);
  if (!can(actor, CREATE, posting.postingUnitId) || !can(actor, REVIEW, posting.postingUnitId)) {
    await audit(db, { actorId: actor.userId, action: "registration.admin_create", outcome: "DENIED", category: "SECURITY", details: { reason: "out_of_scope", posting: posting.postingUnitId } });
    throw forbidden("The officer's posting is outside your system administration scope.");
  }
  if (await isApplicant(db, actor, { service_number: d.serviceNumber, employee_number: d.employeeNumber })) throw forbidden("You cannot create an account for yourself.");
  await uniqueness(db, d.serviceNumber, d.employeeNumber);
  const cmp = await compareWithRegistry(db, { service_number: d.serviceNumber, employee_number: d.employeeNumber, rank_code: d.rankCode, full_names: d.fullNames, posting_unit_id: posting.postingUnitId });
  if (cmp.blocking.length) throw conflict(`The details differ from the personnel register: ${cmp.blocking.join(" ")} Enter the details as the register holds them, or correct the register first.`);
  const id = newId("reg");
  let reference = "";
  await tx(db, async (c) => {
    reference = await insertRegistration(c, { id, origin: "ADMIN_ASSISTED", d, phone, posting, requestedRole, cmp, passwordHash: null, tokenHash: sha(crypto.randomBytes(32).toString("base64url")),
      client: "admin", status: "PENDING_APPROVAL", termsAcceptedAt: null, submittedBy: actor.userId, verificationMethod: d.verificationMethod, verificationNote: d.verificationNote });
    await event(c, id, "CREATED_BY_ADMINISTRATOR", actor.userId, `${VERIFICATION_METHODS[d.verificationMethod]}: ${d.verificationNote}`);
    await audit(c, { actorId: actor.userId, action: "registration.admin_create", category: "IAM", entityType: "officer_registration", entityId: id, orgUnitId: posting.postingUnitId,
      details: { reference, verificationMethod: d.verificationMethod, personnelMatch: cmp.match, requestedRole } });
  });
  const res = await approveRegistration(db, actor, id, { reason: `Administrator-assisted registration. ${VERIFICATION_METHODS[d.verificationMethod]}: ${d.verificationNote}`, activate: true });
  return { id, reference, userId: res.userId!, temporaryPassword: res.temporaryPassword! };
}

// ── The officer's verified profile and correction requests ────────────────────────────────────────────────────────

export const CORRECTION_FIELDS = { NAMES: "Full names", RANK: "Rank", SERVICE_NUMBER: "Service Number", EMPLOYEE_NUMBER: "Employee Number", POSITION: "Position", POSTING: "Posting", FORMATION: "Formation", PHONE: "Phone number" } as const;

/** What the signed-in officer may see about their own verified service identity. */
export async function myServiceProfile(db: DB, actor: Actor) {
  const p = await one<{ id: string; service_number: string; employee_number: string | null; surname: string; first_names: string; rank_name: string; home_unit_id: string; verification_status: string; position_title: string }>(db,
    `SELECT p.id, p.service_number, p.employee_number, p.surname, p.first_names, k.name AS rank_name, p.home_unit_id, p.verification_status, u.position_title
       FROM users u JOIN personnel_records p ON p.id = u.personnel_id JOIN ranks k ON k.code = p.rank_code WHERE u.id = ?`, actor.userId);
  if (!p) return null;
  const path = await membershipPath(db, p.home_unit_id);
  const formations = await all<{ name: string; valid_from: string }>(db, "SELECT o.name, m.valid_from FROM personnel_formation_memberships m JOIN org_units o ON o.id = m.formation_id WHERE m.personnel_id = ? AND m.valid_to IS NULL", p.id);
  const history = await all<{ unit: string; valid_from: string; valid_to: string | null; reason: string | null }>(db,
    "SELECT o.name AS unit, m.valid_from, m.valid_to, m.reason FROM personnel_memberships m JOIN org_units o ON o.id = m.org_unit_id WHERE m.personnel_id = ? ORDER BY m.valid_from DESC, m.created_at DESC", p.id);
  const t = nowIso();
  const technical = await all<{ title: string; unit: string; valid_from: string }>(db,
    `SELECT tp.title, o.name AS unit, h.valid_from FROM technical_post_holders h JOIN technical_posts tp ON tp.id = h.post_id JOIN org_units o ON o.id = tp.org_unit_id
      WHERE h.user_id = ? AND h.ended_at IS NULL AND (h.valid_to IS NULL OR h.valid_to > ?)`, actor.userId, t);
  const offices = await all<{ title: string; valid_from: string }>(db, "SELECT p.title, a.valid_from FROM position_appointments a JOIN command_positions p ON p.id = a.position_id WHERE a.user_id = ? AND a.ended_at IS NULL", actor.userId);
  const corrections = await all<{ id: string; field: string; requested_value: string; status: string; created_at: string; decision_note: string | null }>(db,
    "SELECT id, field, requested_value, status, created_at, decision_note FROM profile_correction_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 20", actor.userId);
  return { ...p, path: path.path.map((u) => u.name), rooted: path.rooted, formations, history, technical, offices, corrections };
}

export const profileCorrectionSchema = z.object({
  field: z.enum(Object.keys(CORRECTION_FIELDS) as [keyof typeof CORRECTION_FIELDS, ...Array<keyof typeof CORRECTION_FIELDS>]),
  requestedValue: z.string().trim().min(1, "Enter the correct value.").max(200),
  reason: z.string().trim().min(10, "Explain the correction (at least 10 characters).").max(500),
});
/** An officer asks for a verified detail to be corrected; personnel administration of the home unit decides. */
export async function requestProfileCorrection(db: DB, actor: Actor, input: z.input<typeof profileCorrectionSchema>) {
  const d = profileCorrectionSchema.parse(input);
  screen(d.requestedValue, d.reason);
  const p = await one<{ id: string; home_unit_id: string }>(db, "SELECT p.id, p.home_unit_id FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.id = ?", actor.userId);
  if (!p) throw forbidden("Your account is not linked to an officer record.");
  if (await one(db, "SELECT id FROM profile_correction_requests WHERE user_id = ? AND field = ? AND status = 'OPEN'", actor.userId, d.field)) throw conflict("A correction request for this detail is already open.");
  const id = newId("pcr");
  await tx(db, async (c) => {
    await run(c, "INSERT INTO profile_correction_requests (id, user_id, personnel_id, field, requested_value, reason, created_at) VALUES (?,?,?,?,?,?,?)", id, actor.userId, p.id, d.field, d.requestedValue, d.reason, nowIso());
    await audit(c, { actorId: actor.userId, action: "profile.correction.request", category: "BUSINESS", entityType: "profile_correction", entityId: id, orgUnitId: p.home_unit_id, details: { field: d.field } });
    for (const u of await usersHoldingPermissionAt(c, "personnel.edit", p.home_unit_id)) {
      if (u === actor.userId) continue;
      await createTaskOnce(c, { userId: u, title: `Profile correction requested: ${CORRECTION_FIELDS[d.field]}`, body: "An officer in your scope asked for a verified detail to be corrected.",
        link: "/app/personnel/corrections", category: "ACCOUNT", sourceKey: `profile-correction:${id}:${u}` });
    }
  });
  return id;
}

/** Open correction requests for officers whose home unit is within the actor's personnel-edit scope. */
export async function listCorrections(db: DB, actor: Actor) {
  await requirePermission(db, actor, "personnel.edit", undefined, { type: "profile_correction" });
  const rows = await all<{ id: string; field: string; requested_value: string; reason: string; created_at: string; officer: string; service_number: string; home_unit_id: string; personnel_id: string }>(db,
    `SELECT c.id, c.field, c.requested_value, c.reason, c.created_at, u.display_name AS officer, p.service_number, p.home_unit_id, p.id AS personnel_id
       FROM profile_correction_requests c JOIN users u ON u.id = c.user_id JOIN personnel_records p ON p.id = c.personnel_id WHERE c.status = 'OPEN' ORDER BY c.created_at`);
  return rows.filter((r) => can(actor, "personnel.edit", r.home_unit_id));
}
/** Records the decision. The correction itself is made through personnel administration (with its own history). */
export async function decideCorrection(db: DB, actor: Actor, id: string, decision: "RESOLVED" | "DECLINED", note: string) {
  const c = await one<{ user_id: string; home_unit_id: string; status: string; field: string }>(db,
    "SELECT c.user_id, p.home_unit_id, c.status, c.field FROM profile_correction_requests c JOIN personnel_records p ON p.id = c.personnel_id WHERE c.id = ?", id);
  if (!c) throw notFound();
  await requirePermission(db, actor, "personnel.edit", c.home_unit_id, { type: "profile_correction", id });
  if (c.user_id === actor.userId) throw forbidden("You cannot decide your own correction request.");
  if (c.status !== "OPEN") throw conflict("This request has already been decided.");
  if (!note || note.trim().length < 5) throw invalid("Record what was done (at least 5 characters).");
  await tx(db, async (x) => {
    await run(x, "UPDATE profile_correction_requests SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ? AND status = 'OPEN'", decision, actor.userId, nowIso(), note.trim().slice(0, 500), id);
    await run(x, "UPDATE administrative_tasks SET status = 'DONE', completed_at = ? WHERE source_key LIKE ? AND status = 'OPEN'", nowIso(), `profile-correction:${id}:%`);
    await audit(x, { actorId: actor.userId, action: "profile.correction.decide", category: "BUSINESS", entityType: "profile_correction", entityId: id, details: { decision, field: c.field } });
    await notify(x, c.user_id, `Profile correction ${decision === "RESOLVED" ? "completed" : "declined"}`, note.trim().slice(0, 300), "/app/profile", { category: "ACCOUNT" });
  });
}

// ── Structural integrity ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * Checks across the database that every active organisational unit and every active officer account's primary
 * membership resolves to Service Headquarters (no orphan, no cycle). Read-only.
 */
export async function membershipIntegrity(db: DB) {
  const units = await all<{ id: string; name: string }>(db, "SELECT id, name FROM org_units WHERE status = 'ACTIVE'");
  const unrooted: string[] = [];
  for (const u of units) if (!(await membershipPath(db, u.id)).rooted) unrooted.push(u.name);
  const accounts = await all<{ id: string; home_unit_id: string | null }>(db,
    "SELECT u.id, p.home_unit_id FROM users u LEFT JOIN personnel_records p ON p.id = u.personnel_id WHERE u.status = 'ACTIVE' AND u.is_platform_owner = 0");
  const badAccounts: string[] = [];
  for (const a of accounts) if (!a.home_unit_id || !(await membershipPath(db, a.home_unit_id)).rooted) badAccounts.push(a.id);
  return { unitsChecked: units.length, unrootedUnits: unrooted, accountsChecked: accounts.length, accountsWithoutRootedMembership: badAccounts };
}

export const canManageRegistrations = (actor: Actor) => hasPermission(actor, REVIEW);
