/**
 * Officer self-registration and Service Headquarters–rooted organisational membership (DEC-112, owner directive of
 * 30 Nov 2026).
 *
 * Membership. The geographical chain is the real organisation tree (org_relationships, org_unit_closure, type rules):
 *   Service Headquarters → Division → District Command → Police Station.
 * An officer's PRIMARY membership is the personnel record's home unit (history in personnel_memberships); its path must
 * reach Service Headquarters. Formation membership is a SEPARATE association (personnel_formation_memberships), never
 * a parent of a district or station. Rank, position (users.position_title), command offices, technical posts and
 * application roles remain separate records. Effective scope comes from role assignments, never from the root.
 *
 * Registration lifecycle (an account exists only after approval):
 *   PENDING_VERIFICATION — mobile number to be confirmed by SMS code (when OTP is available and required);
 *   PENDING_APPROVAL     — awaiting an authorised reviewer;
 *   APPROVED             — the reviewer confirmed the identity and posting; the account was created (ACTIVE, no role);
 *   REJECTED / WITHDRAWN.
 * Accounts are then ACTIVE or SUSPENDED as before (users.status). Sign-in stays Service Number + password (DEC-096).
 *
 * Authorisation. Reviewers hold `personnel.verify` covering the posting unit; creating a new personnel record also
 * needs `personnel.register` there; a posting that differs from the registry needs `personnel.edit` over both units
 * (recorded as a transfer with history). Nobody decides their own registration. Approval grants NO application role:
 * roles are granted separately through the existing access workflow (grant.assign, separation of duties, four-eyes),
 * never derived from the rank or position an applicant typed.
 *
 * Privacy. The applicant's password is kept only as a scrypt hash and removed when the request is decided; the status
 * token is stored as SHA-256; the public status page shows only the reference, status and next step.
 */
import crypto from "node:crypto";
import { z, ZodError } from "zod";
import type { DB } from "../db/connection";
import { all, one, run, tx } from "../db/connection";
import { audit } from "./audit";
import { conflict, forbidden, invalid, newId, nextReference, notFound, notify, now, nowIso } from "./core";
import { type Actor, can, hasPermission, requirePermission, scopeFor } from "./policy";
import { hashPassword, passwordProblem } from "./auth";
import { nameKey } from "./personnel";
import { externalNotice, usersHoldingPermissionAt } from "./notifications";
import { otpAvailability, phoneHash } from "./otp";
import { createTaskOnce } from "./tasks";
import { screen } from "./command";
import { assignMissingUserRefs } from "./iam";
import { identifierField } from "../lib/identifiers";
import { isProduction } from "../lib/environment";
import { ChannelError } from "../integrations/email";
import { normalisePhone, OTP_REASONS, smartforeOtpSend, smartforeOtpVerify } from "../integrations/sms";

/** Cookie holding the applicant's status token (httpOnly, SameSite=Strict, path /register). */
export const REGISTRATION_COOKIE = "zps_registration";

export const POSTING_LEVELS = { SERVICE_HQ: "Service Headquarters", DIVISION: "Division Headquarters", DISTRICT: "Police District Command", STATION: "Police Station" } as const;
export type PostingLevel = keyof typeof POSTING_LEVELS;
export const REGISTRATION_STATUS: Record<string, string> = {
  PENDING_VERIFICATION: "Awaiting mobile number verification", PENDING_APPROVAL: "Awaiting review by an authorised officer",
  APPROVED: "Approved: account active", REJECTED: "Not approved", WITHDRAWN: "Withdrawn",
};
const OPEN = ["PENDING_VERIFICATION", "PENDING_APPROVAL"];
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

export interface RegistrationCatalogue {
  hq: { id: string; name: string }; ranks: Array<{ code: string; name: string }>;
  divisions: Array<{ id: string; name: string }>; districts: Array<{ id: string; name: string; divisionId: string }>;
  stations: Array<{ id: string; name: string; districtId: string }>; formations: Array<{ id: string; name: string }>;
}
/** The approved choices for the registration form: ranks and the active organisation tree (never free text). */
export async function registrationCatalogue(db: DB): Promise<RegistrationCatalogue> {
  const hq = await serviceHq(db);
  const child = (type: string, parentType: string) => all<{ id: string; name: string; parent_id: string }>(db,
    `SELECT u.id, u.name, r.parent_id FROM org_units u JOIN org_relationships r ON r.child_id = u.id AND r.effective_to IS NULL AND r.relationship = 'REPORTS_TO'
       JOIN org_units p ON p.id = r.parent_id AND p.unit_type = ? AND p.status = 'ACTIVE' WHERE u.unit_type = ? AND u.status = 'ACTIVE' ORDER BY u.name`, parentType, type);
  const formations = await all<{ id: string; name: string }>(db, `SELECT u.id, u.name FROM org_units u WHERE u.unit_type = 'FORMATION' AND u.status = 'ACTIVE'
      AND NOT EXISTS (SELECT 1 FROM org_relationships r JOIN org_units p ON p.id = r.parent_id WHERE r.child_id = u.id AND r.effective_to IS NULL AND p.unit_type = 'FORMATION') ORDER BY u.name`);
  return {
    hq: { id: hq.id, name: hq.name },
    ranks: await all<{ code: string; name: string }>(db, "SELECT code, name FROM ranks ORDER BY seniority"),
    divisions: (await child("PROVINCIAL_DIVISION", "SERVICE_HQ")).map((d) => ({ id: d.id, name: d.name })),
    districts: (await child("DISTRICT", "PROVINCIAL_DIVISION")).map((d) => ({ id: d.id, name: d.name, divisionId: d.parent_id })),
    stations: (await child("STATION", "DISTRICT")).map((d) => ({ id: d.id, name: d.name, districtId: d.parent_id })),
    formations,
  };
}

/**
 * Resolves a posting to its unit, checking every link of the chain against the organisation tree: a district must
 * belong to the chosen division, a station to the chosen district, and every division to Service Headquarters.
 */
export async function resolvePosting(db: DB, p: { level: PostingLevel; divisionId?: string | null; districtId?: string | null; stationId?: string | null }) {
  const hq = await serviceHq(db);
  const need = async (field: string, id: string | null | undefined, type: string, parent: string, label: string) => {
    if (!id) throw fieldError(field, `Select the ${label}.`);
    const u = await unit(db, id);
    if (!u || u.status !== "ACTIVE" || u.unit_type !== type) throw fieldError(field, `Select a valid ${label}.`);
    if ((await parentOf(db, id)) !== parent) throw fieldError(field, `This ${label} does not belong to the ${type === "PROVINCIAL_DIVISION" ? "Service Headquarters" : type === "DISTRICT" ? "selected Division" : "selected District Command"}.`);
    return u;
  };
  if (p.level === "SERVICE_HQ") return { postingUnitId: hq.id, divisionId: null, districtId: null, stationId: null };
  const division = await need("divisionId", p.divisionId, "PROVINCIAL_DIVISION", hq.id, "Division");
  if (p.level === "DIVISION") return { postingUnitId: division.id, divisionId: division.id, districtId: null, stationId: null };
  const district = await need("districtId", p.districtId, "DISTRICT", division.id, "Police District Command");
  if (p.level === "DISTRICT") return { postingUnitId: district.id, divisionId: division.id, districtId: district.id, stationId: null };
  const station = await need("stationId", p.stationId, "STATION", district.id, "Police Station");
  return { postingUnitId: station.id, divisionId: division.id, districtId: district.id, stationId: station.id };
}
/** A recognised formation: an active FORMATION unit that is not itself part of another formation. */
export async function checkFormation(db: DB, id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  const f = (await registrationCatalogue(db)).formations.find((x) => x.id === id);
  if (!f) throw fieldError("formationId", "Select a recognised formation from the list, or none.");
  return f.id;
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

// ── Submission (public) ───────────────────────────────────────────────────────────────────────────────────────────

const NAME = /^[A-Za-z][A-Za-z' .-]+$/;
export const registrationSchema = z.object({
  serviceNumber: identifierField("serviceNumber", { upper: true }),
  rankCode: z.string().min(1, "Select your rank."),
  fullNames: z.string().trim().min(5, "Enter your full names.").max(140).refine((v) => v.split(/\s+/).length >= 2, "Enter at least your first name and surname.").refine((v) => NAME.test(v), "Use letters, spaces, apostrophes, dots and hyphens only.")
    .refine((v) => isProduction() || /\b(demo|synthetic)\b/i.test(v), "Development registrations must use clearly synthetic names (include 'Demo' or 'Synthetic')."),
  position: z.string().trim().min(3, "Enter your position or appointment.").max(120),
  postingLevel: z.enum(Object.keys(POSTING_LEVELS) as [PostingLevel, ...PostingLevel[]], { message: "Select where you work." }),
  divisionId: z.string().optional(), districtId: z.string().optional(), stationId: z.string().optional(),
  formationId: z.string().optional(),
  phone: z.string().trim().min(1, "Enter your cellphone number."),
  employeeNumber: identifierField("employeeNumber", { upper: true }),
  password: z.string().min(1, "Enter a password."),
  confirmPassword: z.string().min(1, "Confirm the password."),
  acceptTerms: z.literal(true, { message: "Accept the privacy and acceptable-use terms." }),
});
export type RegistrationInput = z.input<typeof registrationSchema>;

const ATTEMPT_LIMIT = 10;
async function attempt(db: DB, client: string, outcome: string) {
  await run(db, "INSERT INTO registration_attempts (client_key, outcome, created_at) VALUES (?,?,?)", client, outcome, nowIso());
}

/** Personnel-register comparison (for reviewers only; the applicant is never told what the registry holds). */
async function compareWithRegistry(db: DB, r: { service_number: string; employee_number: string; rank_code: string; full_names: string; posting_unit_id: string }) {
  const p = await one<{ id: string; rank_code: string; name_key: string; home_unit_id: string; employee_number: string | null; employment_status: string }>(db,
    "SELECT id, rank_code, name_key, home_unit_id, employee_number, employment_status FROM personnel_records WHERE UPPER(service_number) = UPPER(?)", r.service_number);
  if (!p) return { match: "NOT_FOUND" as const, notes: "No personnel record has this Service Number: manual verification of the officer's identity is required.", personnelId: null, blocking: [] as string[], transfer: false };
  const n = splitNames(r.full_names);
  const blocking: string[] = [];
  const notes: string[] = [];
  if (p.employment_status !== "SERVING") blocking.push(`The registry record is not SERVING (${p.employment_status}).`);
  if (p.rank_code !== r.rank_code) blocking.push("The rank differs from the registry.");
  if (p.name_key !== nameKey(n.surname, n.firstNames)) blocking.push("The names differ from the registry.");
  if (p.employee_number && p.employee_number !== r.employee_number) blocking.push("The Employee Number differs from the registry.");
  const transfer = p.home_unit_id !== r.posting_unit_id;
  if (transfer) notes.push("The posting differs from the registry home unit: approval records a transfer (personnel administration over both units).");
  return { match: blocking.length || transfer ? "DIFFERENCES" as const : "MATCHED" as const, notes: [...blocking, ...notes].join(" ") || null, personnelId: p.id, blocking, transfer };
}

async function uniqueness(db: DB, serviceNumber: string, employeeNumber: string, exceptId?: string) {
  if (serviceNumber === employeeNumber) throw fieldError("employeeNumber", "The Employee Number must be different from the Service Number.");
  if (await one(db, "SELECT u.id FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE UPPER(p.service_number) = UPPER(?) AND u.status <> 'REMOVED'", serviceNumber))
    throw fieldError("serviceNumber", "An account already exists for this Service Number. One officer, one account: sign in, or contact your personnel office if you did not create it.");
  if (await one(db, "SELECT id FROM personnel_records WHERE employee_number = ? AND UPPER(service_number) <> UPPER(?)", employeeNumber, serviceNumber))
    throw fieldError("employeeNumber", "This Employee Number is recorded for another officer. Contact your personnel office.");
  const open = await one<{ id: string; service_number: string }>(db, `SELECT id, service_number FROM officer_registrations WHERE status IN ('PENDING_VERIFICATION','PENDING_APPROVAL')
      AND (UPPER(service_number) = UPPER(?) OR employee_number = ?) ${exceptId ? "AND id <> ?" : ""} LIMIT 1`, serviceNumber, employeeNumber, ...(exceptId ? [exceptId] : []));
  if (open) throw fieldError(open.service_number.toUpperCase() === serviceNumber.toUpperCase() ? "serviceNumber" : "employeeNumber", "A registration with this number is already awaiting review.");
}

/** Officers who may review a registration for a posting unit (personnel verification covering it). */
async function reviewersFor(db: DB, postingUnitId: string) { return usersHoldingPermissionAt(db, "personnel.verify", postingUnitId); }
async function taskReviewers(db: DB, reg: { id: string; reference: string; posting_unit_id: string }) {
  for (const u of await reviewersFor(db, reg.posting_unit_id)) {
    await createTaskOnce(db, { userId: u, title: `Officer registration ${reg.reference} awaiting review`, body: "Confirm the officer's identity, rank, posting and position, then approve or reject.",
      link: `/app/personnel/registrations/${reg.id}`, category: "ACCOUNT", sourceKey: `registration:${reg.id}:${u}` });
  }
}
async function event(db: DB, registrationId: string, action: string, actorId: string | null, note?: string | null) {
  await run(db, "INSERT INTO officer_registration_events (id, registration_id, action, actor_user_id, note, at) VALUES (?,?,?,?,?,?)", newId("rge"), registrationId, action, actorId, note?.slice(0, 500) ?? null, nowIso());
}

/**
 * Receives a registration from the public form. Validates every field (server side), checks uniqueness, resolves the
 * posting through the organisation tree and compares the details with the personnel register. Creates NO account.
 * Returns the reference and the status token for the applicant's status page (only its hash is stored).
 */
export async function submitRegistration(db: DB, input: RegistrationInput, client: string): Promise<{ id: string; reference: string; token: string; status: string }> {
  if ((await setting(db, "registration.enabled")) !== "1") throw forbidden("Officer registration is not open. Contact your personnel office.");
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
  const phone = zambianMobile(d.phone);
  if (!phone) throw fieldError("phone", "Enter a valid Zambian cellphone number, for example 0971 234 567.");
  if (!(await one(db, "SELECT code FROM ranks WHERE code = ?", d.rankCode))) throw fieldError("rankCode", "Select a rank from the list.");
  screen(d.position);
  const posting = await resolvePosting(db, { level: d.postingLevel, divisionId: d.divisionId, districtId: d.districtId, stationId: d.stationId });
  const formationId = await checkFormation(db, d.formationId);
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
      reference = await nextReference(c, "REG", "officer_registrations");
      await run(c, `INSERT INTO officer_registrations (id, reference, service_number, employee_number, rank_code, full_names, position_title, posting_level, posting_unit_id, division_id, district_id, station_id,
                       formation_id, phone, password_hash, status_token_hash, client_key, status, personnel_match, match_notes, personnel_id, terms_accepted_at, created_at, updated_at)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, reference, d.serviceNumber, d.employeeNumber, d.rankCode, d.fullNames.replace(/\s+/g, " "), d.position, d.postingLevel, posting.postingUnitId, posting.divisionId, posting.districtId, posting.stationId,
        formationId, phone, hash, sha(token), client, status, cmp.match, cmp.notes, cmp.personnelId, t, t, t);
      await event(c, id, "SUBMITTED", null, otpNeeded ? "Mobile number verification by SMS code required." : "Mobile number not verified by SMS code (verification not available).");
      await audit(c, { actorId: null, action: "registration.submit", category: "IAM", entityType: "officer_registration", entityId: id, orgUnitId: posting.postingUnitId,
        details: { reference, postingLevel: d.postingLevel, personnelMatch: cmp.match, status } });
      if (status === "PENDING_APPROVAL") await taskReviewers(c, { id, reference, posting_unit_id: posting.postingUnitId });
    });
  } catch (e) {
    // The unique open-request columns close the race between two simultaneous submissions.
    if (e && typeof e === "object" && "code" in e && (e as { code: string }).code === "ER_DUP_ENTRY") throw fieldError("serviceNumber", "A registration with this number is already awaiting review.");
    throw e;
  }
  await attempt(db, client, "SUBMITTED");
  return { id, reference, token, status };
}

async function byToken(db: DB, token: string) {
  if (!token || token.length < 20) return null;
  return one<{ id: string; reference: string; status: string; phone: string; phone_verified_at: string | null; posting_level: string; created_at: string; decided_at: string | null; decision_reason: string | null }>(db,
    "SELECT id, reference, status, phone, phone_verified_at, posting_level, created_at, decided_at, decision_reason FROM officer_registrations WHERE status_token_hash = ?", sha(token));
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
    await event(c, r.id, "PHONE_VERIFIED", null, `Mobile number ${`…${r.phone.slice(-4)}`} verified by SMS code.`);
    await audit(c, { actorId: null, action: "registration.otp.verify", category: "SECURITY", entityType: "officer_registration", entityId: r.id });
    await taskReviewers(c, reg);
  });
  return { status: "PENDING_APPROVAL" };
}

// ── Review (authorised officers) ──────────────────────────────────────────────────────────────────────────────────

export interface RegistrationRow {
  id: string; reference: string; service_number: string; employee_number: string; full_names: string; rank_name: string; position_title: string; posting_level: PostingLevel;
  posting_name: string; formation_name: string | null; phone: string; phone_verified_at: string | null; status: string; personnel_match: string; created_at: string; decided_at: string | null;
}
const ROW_SQL = `SELECT r.id, r.reference, r.service_number, r.employee_number, r.full_names, k.name AS rank_name, r.position_title, r.posting_level, o.name AS posting_name, f.name AS formation_name,
    r.phone, r.phone_verified_at, r.status, r.personnel_match, r.created_at, r.decided_at, r.posting_unit_id
  FROM officer_registrations r JOIN ranks k ON k.code = r.rank_code JOIN org_units o ON o.id = r.posting_unit_id LEFT JOIN org_units f ON f.id = r.formation_id`;

/** Registrations whose posting lies within the reviewer's personnel-verification scope. */
export async function listRegistrations(db: DB, actor: Actor, f: { status?: string; q?: string } = {}): Promise<RegistrationRow[]> {
  await requirePermission(db, actor, "personnel.verify", undefined, { type: "officer_registration" });
  const s = scopeFor(actor, "personnel.verify");
  const where: string[] = []; const p: unknown[] = [];
  if (f.status === "OPEN" || !f.status) where.push("r.status IN ('PENDING_VERIFICATION','PENDING_APPROVAL')");
  else if (f.status !== "ALL" && f.status in REGISTRATION_STATUS) { where.push("r.status = ?"); p.push(f.status); }
  const q = f.q?.trim().toUpperCase();
  if (q) { where.push("(UPPER(r.service_number) LIKE ? OR UPPER(r.employee_number) LIKE ? OR r.reference LIKE ?)"); p.push(`${q}%`, `${q}%`, `${q}%`); }
  if (!s.national) {
    if (!s.units.length) return [];
    where.push(`r.posting_unit_id IN (${s.units.map(() => "?").join(",")})`); p.push(...s.units);
  }
  return all<RegistrationRow>(db, `${ROW_SQL} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY r.created_at DESC LIMIT 300`, ...p);
}

async function loadInScope(db: DB, actor: Actor, id: string) {
  const r = await one<RegistrationRow & { posting_unit_id: string; rank_code: string; division_id: string | null; district_id: string | null; station_id: string | null; formation_id: string | null;
    match_notes: string | null; personnel_id: string | null; user_id: string | null; decided_by: string | null; decision_reason: string | null; version: number }>(db,
    `${ROW_SQL.replace("r.posting_unit_id", "r.posting_unit_id, r.rank_code, r.division_id, r.district_id, r.station_id, r.formation_id, r.match_notes, r.personnel_id, r.user_id, r.decided_by, r.decision_reason, r.version")} WHERE r.id = ?`, id);
  if (!r || !can(actor, "personnel.verify", r.posting_unit_id)) {
    await audit(db, { actorId: actor.userId, action: "registration.view", outcome: "DENIED", category: "SECURITY", entityType: "officer_registration", entityId: id });
    throw notFound();
  }
  return r;
}

/** Whether the actor is the applicant (by Service Number or Employee Number on the actor's own record). */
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
  const cmp = OPEN.includes(r.status) ? await compareWithRegistry(db, r) : null;
  const self = await isApplicant(db, actor, r);
  return {
    registration: r, path: path.path.map((u) => u.name), events, registry, recordedAs: splitNames(r.full_names), self,
    blocking: cmp?.blocking ?? [], transfer: cmp?.transfer ?? false,
    canDecide: !self && r.status === "PENDING_APPROVAL",
    needsRegister: !r.personnel_id && !can(actor, "personnel.register", r.posting_unit_id),
  };
}

export const correctionSchema = z.object({
  rankCode: z.string().min(1), fullNames: registrationSchema.shape.fullNames, position: registrationSchema.shape.position, employeeNumber: identifierField("employeeNumber", { upper: true }),
  postingLevel: registrationSchema.shape.postingLevel, divisionId: z.string().optional(), districtId: z.string().optional(), stationId: z.string().optional(), formationId: z.string().optional(),
  reason: z.string().trim().min(10, "Record why the application is corrected (at least 10 characters)."),
});

/**
 * Authorised correction of an open application (for example, to the rank or names the registry holds after the
 * officer's identity was confirmed). Every change is recorded with its reason. The Service Number is not corrected:
 * a wrong Service Number is a different officer, so the request is rejected instead.
 */
export async function correctRegistration(db: DB, actor: Actor, id: string, input: z.input<typeof correctionSchema>) {
  const r = await loadInScope(db, actor, id);
  if (!OPEN.includes(r.status)) throw conflict("Only an open registration can be corrected.");
  if (await isApplicant(db, actor, r)) throw forbidden("You cannot correct your own registration.");
  const d = correctionSchema.parse(input);
  if (!(await one(db, "SELECT code FROM ranks WHERE code = ?", d.rankCode))) throw fieldError("rankCode", "Select a rank from the list.");
  screen(d.position);
  const posting = await resolvePosting(db, { level: d.postingLevel, divisionId: d.divisionId, districtId: d.districtId, stationId: d.stationId });
  if (!can(actor, "personnel.verify", posting.postingUnitId)) throw forbidden("The corrected posting is outside your authorised scope.");
  const formationId = await checkFormation(db, d.formationId);
  await uniqueness(db, r.service_number, d.employeeNumber, id).catch((e) => { if (e instanceof ZodError && e.issues[0]?.path[0] === "serviceNumber" && /awaiting/.test(e.issues[0].message)) return; throw e; });
  const cmp = await compareWithRegistry(db, { service_number: r.service_number, employee_number: d.employeeNumber, rank_code: d.rankCode, full_names: d.fullNames, posting_unit_id: posting.postingUnitId });
  const changes = ([["rank", r.rank_code, d.rankCode], ["fullNames", r.full_names, d.fullNames], ["position", r.position_title, d.position], ["employeeNumber", r.employee_number, d.employeeNumber],
    ["posting", r.posting_unit_id, posting.postingUnitId], ["formation", r.formation_id, formationId]] as Array<[string, string | null, string | null]>).filter(([, a, b]) => (a ?? "") !== (b ?? ""));
  if (!changes.length) throw invalid("No changes to record.");
  const t = nowIso();
  await tx(db, async (c) => {
    const done = await run(c, `UPDATE officer_registrations SET rank_code = ?, full_names = ?, position_title = ?, employee_number = ?, posting_level = ?, posting_unit_id = ?, division_id = ?, district_id = ?, station_id = ?,
        formation_id = ?, personnel_match = ?, match_notes = ?, personnel_id = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?`,
      d.rankCode, d.fullNames, d.position, d.employeeNumber, d.postingLevel, posting.postingUnitId, posting.divisionId, posting.districtId, posting.stationId, formationId, cmp.match, cmp.notes, cmp.personnelId, t, id, r.version);
    if (!done.changes) throw conflict("The registration was changed by someone else. Reload and try again.");
    await event(c, id, "CORRECTED", actor.userId, `${changes.map(([f]) => f).join(", ")}: ${d.reason}`);
    await audit(c, { actorId: actor.userId, action: "registration.correct", category: "IAM", entityType: "officer_registration", entityId: id, orgUnitId: posting.postingUnitId,
      details: { changes: changes.map(([field, from, to]) => ({ field, from, to })), reason: d.reason } });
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
 * Approves a registration: confirms the officer's identity in the personnel register (creating the record, or
 * recording the Employee Number, posting as a transfer with history, and formation), then creates the ACTIVE account
 * with the officer's own password and NO application role. The decision, reviewer and reason are recorded.
 */
export async function approveRegistration(db: DB, actor: Actor, id: string, input: { reason: string; expectedVersion?: number }) {
  const r = await loadInScope(db, actor, id);
  if (await isApplicant(db, actor, r)) {
    await audit(db, { actorId: actor.userId, action: "registration.approve", outcome: "DENIED", category: "SECURITY", entityType: "officer_registration", entityId: id, details: { reason: "self_approval" } });
    throw forbidden("You cannot decide your own registration. Another authorised officer must review it.");
  }
  if (r.status === "PENDING_VERIFICATION") throw conflict("The applicant has not yet verified the mobile number.");
  if (r.status !== "PENDING_APPROVAL") throw conflict("This registration has already been decided.");
  if (input.expectedVersion !== undefined && input.expectedVersion !== r.version) throw conflict("The registration was changed by someone else. Reload and try again.");
  const reason = input.reason?.trim() ?? "";
  if (reason.length < 10) throw invalid("Record how the officer's identity and posting were confirmed (at least 10 characters).");
  screen(reason);
  const posting = await resolvePosting(db, { level: r.posting_level, divisionId: r.division_id, districtId: r.district_id, stationId: r.station_id });
  if (posting.postingUnitId !== r.posting_unit_id) throw conflict("The organisation structure changed since the registration: correct the posting first.");
  if (!(await membershipPath(db, r.posting_unit_id)).rooted) throw conflict("The posting unit does not resolve to Service Headquarters. The organisation structure must be corrected first.");
  await checkFormation(db, r.formation_id);
  await uniqueness(db, r.service_number, r.employee_number, id);
  const cmp = await compareWithRegistry(db, r);
  if (cmp.blocking.length) throw conflict(`The application differs from the personnel register: ${cmp.blocking.join(" ")} Correct the application (or the register, through personnel administration) first.`);
  if (!cmp.personnelId) await requirePermission(db, actor, "personnel.register", r.posting_unit_id, { type: "officer_registration", id });
  const reg = cmp.personnelId ? await one<{ home_unit_id: string; tenant_id: string }>(db, "SELECT home_unit_id, tenant_id FROM personnel_records WHERE id = ?", cmp.personnelId) : null;
  if (cmp.transfer && reg && !(can(actor, "personnel.edit", reg.home_unit_id) && can(actor, "personnel.edit", r.posting_unit_id)))
    throw forbidden("The posting differs from the personnel register. A personnel administrator covering both units must approve it, so the transfer is recorded.");
  const pwHash = (await one<{ password_hash: string | null }>(db, "SELECT password_hash FROM officer_registrations WHERE id = ?", id))?.password_hash;
  if (!pwHash) throw conflict("The registration's credential is no longer available. Ask the officer to register again.");
  const unitRow = (await one<{ tenant_id: string }>(db, "SELECT tenant_id FROM org_units WHERE id = ?", r.posting_unit_id))!;
  const t = nowIso();
  const userId = newId("usr");
  let personnelId = cmp.personnelId;
  await tx(db, async (c) => {
    const why = `Officer registration ${r.reference}`;
    if (!personnelId) {
      personnelId = newId("per");
      const n = splitNames(r.full_names);
      const ref = `PER-${String(Number((await one<{ m: string | null }>(c, "SELECT MAX(personnel_ref) AS m FROM personnel_records"))?.m?.slice(4) ?? 0) + 1).padStart(6, "0")}`;
      await run(c, `INSERT INTO personnel_records (id, tenant_id, personnel_ref, service_number, employee_number, surname, first_names, name_key, rank_code, home_unit_id, employment_status, disposition_status,
                      verification_status, verified_by, verified_at, phone, synthetic, created_by, created_at, updated_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?, 'SERVING', 'AVAILABLE_HOME', 'VERIFIED', ?, ?, ?, ?, ?, ?, ?)`,
        personnelId, unitRow.tenant_id, ref, r.service_number, r.employee_number, n.surname, n.firstNames, nameKey(n.surname, n.firstNames), r.rank_code, r.posting_unit_id,
        actor.userId, t, r.phone, isProduction() ? 0 : 1, actor.userId, t, t);
      await run(c, "INSERT INTO personnel_memberships (id, personnel_id, org_unit_id, valid_from, reason, recorded_by, created_at) VALUES (?,?,?,?,?,?,?)", newId("pmb"), personnelId, r.posting_unit_id, today(), why, actor.userId, t);
      await run(c, "INSERT INTO personnel_history (personnel_id, field, new_value, reason, actor_id, created_at) VALUES (?,?,?,?,?,?)", personnelId, "record", ref, `${why}: identity confirmed`, actor.userId, t);
      await run(c, "INSERT INTO disposition_history (personnel_id, previous_status, new_status, reason, authorised_by, effective_date, created_at) VALUES (?,NULL,'AVAILABLE_HOME',?,?,?,?)", personnelId, why, actor.userId, today(), t);
    } else {
      await run(c, "UPDATE personnel_records SET employee_number = COALESCE(employee_number, ?), phone = COALESCE(phone, ?), verification_status = 'VERIFIED', verified_by = ?, verified_at = ?, updated_at = ?, version = version + 1 WHERE id = ?",
        r.employee_number, r.phone, actor.userId, t, t, personnelId);
      await run(c, "INSERT INTO personnel_history (personnel_id, field, new_value, reason, actor_id, created_at) VALUES (?,?,?,?,?,?)", personnelId, "verification", "VERIFIED", `${why}: identity confirmed`, actor.userId, t);
      if (cmp.transfer && reg) {
        // A posting change never overwrites: the previous membership is closed and the new one opened (history kept).
        await run(c, "UPDATE personnel_memberships SET valid_to = ? WHERE personnel_id = ? AND valid_to IS NULL", today(), personnelId);
        await run(c, "INSERT INTO personnel_memberships (id, personnel_id, org_unit_id, valid_from, reason, recorded_by, created_at) VALUES (?,?,?,?,?,?,?)", newId("pmb"), personnelId, r.posting_unit_id, today(), `${why}: posting confirmed`, actor.userId, t);
        await run(c, "UPDATE personnel_records SET home_unit_id = ?, tenant_id = ?, updated_at = ?, version = version + 1 WHERE id = ?", r.posting_unit_id, unitRow.tenant_id, t, personnelId);
        await run(c, "INSERT INTO personnel_history (personnel_id, field, old_value, new_value, reason, actor_id, created_at) VALUES (?,?,?,?,?,?,?)", personnelId, "home_unit", reg.home_unit_id, r.posting_unit_id, `${why}: posting confirmed`, actor.userId, t);
      }
    }
    await setFormationMembership(c, actor.userId, personnelId!, r.formation_id, why);
    await run(c, `INSERT INTO users (id, username, personnel_id, display_name, position_title, status, password_hash, password_changed_at, synthetic, provisioned_by, created_at)
                  VALUES (?,?,?,?,?, 'ACTIVE', ?, ?, ?, ?, ?)`, userId, await accountLabel(c, r.service_number), personnelId, r.full_names.slice(0, 120), r.position_title.slice(0, 120), pwHash, t, isProduction() ? 0 : 1, actor.userId, t);
    await assignMissingUserRefs(c);
    const done = await run(c, "UPDATE officer_registrations SET status = 'APPROVED', user_id = ?, personnel_id = ?, decided_by = ?, decided_at = ?, decision_reason = ?, password_hash = NULL, updated_at = ?, version = version + 1 WHERE id = ? AND status = 'PENDING_APPROVAL' AND version = ?",
      userId, personnelId, actor.userId, t, reason, t, id, r.version);
    if (!done.changes) throw conflict("The registration was changed by someone else. Reload and try again.");
    await event(c, id, "APPROVED", actor.userId, reason);
    await run(c, "UPDATE administrative_tasks SET status = 'DONE', completed_at = ? WHERE source_key LIKE ? AND status = 'OPEN'", t, `registration:${id}:%`);
    await audit(c, { actorId: actor.userId, action: "registration.approve", category: "IAM", entityType: "officer_registration", entityId: id, orgUnitId: r.posting_unit_id,
      details: { reference: r.reference, userId, personnelId, newPersonnelRecord: !cmp.personnelId, transfer: cmp.transfer, formation: r.formation_id, roleGranted: null } });
    await notify(c, userId, "Your ZPS-OMS account is active", `Registration ${r.reference} was approved. Sign in with your Service Number and the password you chose. Access to modules is granted separately by your access administrator.`, "/app/profile", { category: "ACCOUNT" });
    await externalNotice(c, userId, "AUTH_ACCOUNT_APPROVED", { reference: r.reference }, `registration:approved:${id}`, "/app/profile", "ACCOUNT");
  });
  return { userId, personnelId: personnelId! };
}

export async function rejectRegistration(db: DB, actor: Actor, id: string, reason: string) {
  const r = await loadInScope(db, actor, id);
  if (await isApplicant(db, actor, r)) throw forbidden("You cannot decide your own registration. Another authorised officer must review it.");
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

// ── The officer's verified profile and correction requests ────────────────────────────────────────────────────────

export const CORRECTION_FIELDS = { NAMES: "Full names", RANK: "Rank", SERVICE_NUMBER: "Service Number", EMPLOYEE_NUMBER: "Employee Number", POSITION: "Position", POSTING: "Posting", FORMATION: "Formation", PHONE: "Cellphone number" } as const;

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
        link: "/app/personnel/registrations?view=corrections", category: "ACCOUNT", sourceKey: `profile-correction:${id}:${u}` });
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
 * Checks the rules of the directive across the database: every active organisational unit and every active officer
 * account's primary membership must resolve to Service Headquarters (no orphan, no cycle). Read-only.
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

export const canReviewRegistrations = (actor: Actor) => hasPermission(actor, "personnel.verify");
