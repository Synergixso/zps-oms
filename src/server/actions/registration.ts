"use server";
/**
 * Server actions for officer registration and account management (DEC-112, DEC-113). Thin adapters: validation,
 * uniqueness, organisational checks, verification, authority (Superadmin and System Administrators only) and audit
 * are enforced in `domain/registration.ts`.
 *
 * The public actions run without a session. The applicant's status page is reached with a random token held in an
 * httpOnly, SameSite=Strict cookie scoped to /register (only its SHA-256 is stored). Form values are never logged; the
 * password and its confirmation are passed to the domain once and not kept. A temporary password for an
 * administrator-created account is returned once in the action result and never stored in plain text.
 */
import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "../db/connection";
import { requireActor } from "../auth/session";
import { clientKey } from "../domain/auth";
import { assignRole } from "../domain/iam";
import {
  REGISTRATION_COOKIE as REG_COOKIE, activateRegistration, approveRegistration, correctRegistration, createOfficerAccount, decideCorrection, registrationDetail, rejectRegistration,
  requestProfileCorrection, requestRegistrationOtp, submitRegistration, verifyRegistrationOtp, type AdminCreateInput,
} from "../domain/registration";
import { str, toState, type ActionState } from "./result";

const officer = (fd: FormData) => ({
  serviceNumber: str(fd, "serviceNumber"), rankCode: str(fd, "rankCode"), fullNames: str(fd, "fullNames"), employeeNumber: str(fd, "employeeNumber"), position: str(fd, "position"),
  divisionId: str(fd, "divisionId"), phone: str(fd, "phone"), stationId: str(fd, "stationId"), email: str(fd, "email"), requestedRole: str(fd, "requestedRole"),
});

export async function submitRegistrationAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const h = await headers();
  const client = clientKey(`${h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local"}|${h.get("user-agent") ?? ""}|registration`);
  let token: string;
  try {
    const r = await submitRegistration(getDb(), { ...officer(fd), password: str(fd, "password"), confirmPassword: str(fd, "confirmPassword"), acceptTerms: (str(fd, "acceptTerms") === "1") as true }, client);
    token = r.token;
  } catch (e) { return toState(e); }
  (await cookies()).set(REG_COOKIE, token, {
    httpOnly: true, sameSite: "strict", path: "/register", maxAge: 30 * 86400,
    secure: process.env.NODE_ENV === "production" && process.env.ZPS_INSECURE_COOKIE !== "1",
  });
  redirect("/register/status");
}

async function token() { return (await cookies()).get(REG_COOKIE)?.value ?? ""; }

export async function requestRegistrationCodeAction(): Promise<ActionState> {
  try { const r = await requestRegistrationOtp(getDb(), await token()); revalidatePath("/register/status"); return { ok: true, message: `A code was sent to ${r.phoneHint}. It expires in a few minutes.` }; }
  catch (e) { return toState(e); }
}
export async function verifyRegistrationCodeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try { await verifyRegistrationOtp(getDb(), await token(), str(fd, "code")); } catch (e) { return toState(e); }
  revalidatePath("/register/status");
  return { ok: true, message: "Your number is verified. Your registration is now with the System Administrators." };
}

// ── System Administrators ─────────────────────────────────────────────────────────────────────────────────────────

export async function decideRegistrationAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const id = str(fd, "id");
  const decision = str(fd, "decision");
  let message = "";
  try {
    if (decision === "APPROVE" || decision === "APPROVE_ACTIVATE") {
      await approveRegistration(getDb(), actor, id, { reason: str(fd, "reason"), expectedVersion: Number(str(fd, "version")) || undefined, activate: decision === "APPROVE_ACTIVATE" });
      message = decision === "APPROVE" ? "Approved. Activate the account when ready." : "Approved and activated. The officer signs in with the Service Number and the password chosen at registration.";
    } else if (decision === "ACTIVATE") {
      const r = await activateRegistration(getDb(), actor, id);
      message = r.temporaryPassword ? `Activated. Temporary password (shown once — give it to the officer through the approved channel): ${r.temporaryPassword}` : "Activated. The officer signs in with the Service Number and the password chosen at registration.";
    } else if (decision === "REJECT") {
      await rejectRegistration(getDb(), actor, id, str(fd, "reason"));
      message = "Rejected. The applicant sees the reason on the status page.";
    } else return { error: "Choose an action." };
  } catch (e) { return toState(e); }
  revalidatePath("/app/admin/registrations");
  revalidatePath(`/app/admin/registrations/${id}`);
  return { ok: true, message };
}

export async function correctRegistrationAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const id = str(fd, "id");
  try {
    const o = officer(fd);
    await correctRegistration(getDb(), actor, id, { rankCode: o.rankCode, fullNames: o.fullNames, position: o.position, employeeNumber: o.employeeNumber, divisionId: o.divisionId, stationId: o.stationId,
      phone: o.phone, email: o.email, requestedRole: o.requestedRole, reason: str(fd, "reason") });
  } catch (e) { return toState(e); }
  revalidatePath(`/app/admin/registrations/${id}`);
  return { ok: true, message: "Correction recorded." };
}

/** Grants the role the officer requested, through the standard access workflow (grant.assign, four-eyes, separation of duties). */
export async function grantRequestedRoleAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const id = str(fd, "id");
  try {
    const d = await registrationDetail(getDb(), actor, id);
    const r = d.registration;
    if (!r.user_id || !r.requested_role) return { error: "There is no requested role to grant." };
    await assignRole(getDb(), actor, { userId: r.user_id, roleCode: r.requested_role, orgUnitId: r.posting_unit_id, justification: `Requested at officer registration ${r.reference}; ${str(fd, "justification")}`.slice(0, 500) });
  } catch (e) { return toState(e); }
  revalidatePath(`/app/admin/registrations/${id}`);
  return { ok: true, message: "Role granted." };
}

export async function createOfficerAccountAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try {
    const r = await createOfficerAccount(getDb(), actor, {
      ...officer(fd), verificationMethod: str(fd, "verificationMethod") as AdminCreateInput["verificationMethod"], verificationNote: str(fd, "verificationNote"),
      acknowledge: (str(fd, "acknowledge") === "1") as true,
    });
    revalidatePath("/app/admin/registrations");
    return { ok: true, message: `Account created and activated (${r.reference}). Temporary password (shown once — give it to the officer through the approved channel; it must be changed at first sign-in): ${r.temporaryPassword}` };
  } catch (e) { return toState(e); }
}

// ── Officer profile corrections ───────────────────────────────────────────────────────────────────────────────────

export async function requestProfileCorrectionAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try { await requestProfileCorrection(getDb(), actor, { field: str(fd, "field") as "RANK", requestedValue: str(fd, "requestedValue"), reason: str(fd, "reason") }); }
  catch (e) { return toState(e); }
  revalidatePath("/app/profile");
  return { ok: true, message: "Correction request sent to personnel administration." };
}
export async function decideCorrectionAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try { await decideCorrection(getDb(), actor, str(fd, "id"), str(fd, "decision") === "DECLINED" ? "DECLINED" : "RESOLVED", str(fd, "note")); }
  catch (e) { return toState(e); }
  revalidatePath("/app/personnel/corrections");
  return { ok: true, message: "Decision recorded." };
}
