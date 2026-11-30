"use server";
/**
 * Server actions for officer self-registration (DEC-112). Thin adapters: validation, uniqueness, organisational
 * checks, verification, scope and audit are enforced in `domain/registration.ts`.
 *
 * The public actions run without a session. The applicant's status page is reached with a random token held in an
 * httpOnly, SameSite=Strict cookie scoped to /register (only its SHA-256 is stored). Form values are never logged; the
 * password and its confirmation are passed to the domain once and not kept.
 */
import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "../db/connection";
import { requireActor } from "../auth/session";
import { clientKey } from "../domain/auth";
import {
  REGISTRATION_COOKIE as REG_COOKIE, approveRegistration, correctRegistration, decideCorrection, rejectRegistration, requestProfileCorrection, requestRegistrationOtp, submitRegistration, verifyRegistrationOtp,
  type PostingLevel,
} from "../domain/registration";
import { str, toState, type ActionState } from "./result";

export async function submitRegistrationAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const h = await headers();
  const client = clientKey(`${h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local"}|${h.get("user-agent") ?? ""}|registration`);
  let token: string;
  try {
    const r = await submitRegistration(getDb(), {
      serviceNumber: str(fd, "serviceNumber"), rankCode: str(fd, "rankCode"), fullNames: str(fd, "fullNames"), position: str(fd, "position"),
      postingLevel: str(fd, "postingLevel") as PostingLevel, divisionId: str(fd, "divisionId"), districtId: str(fd, "districtId"), stationId: str(fd, "stationId"),
      formationId: str(fd, "formationId"), phone: str(fd, "phone"), employeeNumber: str(fd, "employeeNumber"),
      password: str(fd, "password"), confirmPassword: str(fd, "confirmPassword"), acceptTerms: (str(fd, "acceptTerms") === "1") as true,
    }, client);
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
  return { ok: true, message: "Your number is verified. Your registration is now with the reviewing officer." };
}

// ── Reviewers ─────────────────────────────────────────────────────────────────────────────────────────────────────

export async function decideRegistrationAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const id = str(fd, "id");
  const decision = str(fd, "decision");
  try {
    if (decision === "APPROVE") await approveRegistration(getDb(), actor, id, { reason: str(fd, "reason"), expectedVersion: Number(str(fd, "version")) || undefined });
    else if (decision === "REJECT") await rejectRegistration(getDb(), actor, id, str(fd, "reason"));
    else return { error: "Choose approve or reject." };
  } catch (e) { return toState(e); }
  revalidatePath("/app/personnel/registrations");
  revalidatePath(`/app/personnel/registrations/${id}`);
  return { ok: true, message: decision === "APPROVE" ? "Approved. The officer's account is active; application roles are granted separately." : "Rejected. The applicant sees the reason on the status page." };
}

export async function correctRegistrationAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const id = str(fd, "id");
  try {
    await correctRegistration(getDb(), actor, id, {
      rankCode: str(fd, "rankCode"), fullNames: str(fd, "fullNames"), position: str(fd, "position"), employeeNumber: str(fd, "employeeNumber"), postingLevel: str(fd, "postingLevel") as PostingLevel,
      divisionId: str(fd, "divisionId"), districtId: str(fd, "districtId"), stationId: str(fd, "stationId"), formationId: str(fd, "formationId"), reason: str(fd, "reason"),
    });
  } catch (e) { return toState(e); }
  revalidatePath(`/app/personnel/registrations/${id}`);
  return { ok: true, message: "Correction recorded." };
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
  revalidatePath("/app/personnel/registrations");
  return { ok: true, message: "Decision recorded." };
}
