"use server";
/**
 * Sign-in, sign-out, password change and context switching.
 *
 * Security notes
 *  - Sign-in is by the officer's Service Number and password (DEC-096); the platform owner signs in with the owner
 *    identifier (DEC-099). Verification, lockout and per-client throttling happen in `domain/auth.ts`.
 *  - The session token is random (32 bytes); only its SHA-256 is stored (`domain/sessions.ts`). The cookie is
 *    httpOnly, SameSite=Strict and Secure in production (ZPS_INSECURE_COOKIE=1 is refused by the production config
 *    check).
 *  - Error messages do not reveal whether an account exists.
 */
import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "../db/connection";
import { authenticate, changePassword, clientKey } from "../domain/auth";
import { createSession, destroySession, SESSION_ABSOLUTE_HOURS, setSessionContext } from "../domain/sessions";
import { requireActor, SESSION_COOKIE } from "../auth/session";
import { str, toState, type ActionState } from "./result";

const MESSAGES = {
  invalid: "The service number or password is not correct.",
  locked: "This account is temporarily locked after repeated failed sign-in attempts. Try again later or contact your security administrator.",
  throttled: "Too many failed sign-in attempts from this device. Wait 15 minutes and try again.",
  inactive: "This account is not active. Contact your access administrator.",
} as const;

/** Service Number + password sign-in (scrypt hashes, lockout and throttling in the domain layer). */
export async function signIn(_: ActionState, fd: FormData): Promise<ActionState> {
  const db = getDb();
  const h = await headers();
  const client = clientKey(`${h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local"}|${h.get("user-agent") ?? ""}`);
  const username = str(fd, "username");
  const password = str(fd, "password");
  if (!username || !password) return { error: "Enter your service number and password." };
  let mustChange = false;
  try {
    const r = await authenticate(db, username, password, client);
    if (!r.ok) return { error: MESSAGES[r.reason] };
    mustChange = r.mustChangePassword;
    const token = await createSession(db, r.userId);
    (await cookies()).set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "strict",
      secure: process.env.NODE_ENV === "production" && process.env.ZPS_INSECURE_COOKIE !== "1",
      path: "/",
      // "Remember me" keeps the cookie across browser restarts (still bounded by the 8-hour server-side session);
      // otherwise it is a browser-session cookie.
      ...(str(fd, "remember") === "1" ? { maxAge: SESSION_ABSOLUTE_HOURS * 3600 } : {}),
    });
  } catch (e) {
    return toState(e);
  }
  redirect(mustChange ? "/app/profile?reason=change-password" : "/app");
}

export async function changePasswordAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  if (str(fd, "next") !== str(fd, "confirm")) return { error: "The new passwords do not match.", fieldErrors: { confirm: "Does not match." } };
  try {
    await changePassword(getDb(), actor, str(fd, "current"), str(fd, "next"));
  } catch (e) {
    return toState(e);
  }
  return { ok: true, message: "Password changed." };
}

export async function signOut() {
  const jar = await cookies();
  await destroySession(getDb(), jar.get(SESSION_COOKIE)?.value);
  jar.delete(SESSION_COOKIE);
  redirect("/login?reason=signedout");
}

/** Switches the organisational context (role assignment) of the current session; validated server-side. */
export async function switchContext(fd: FormData) {
  const jar = await cookies();
  const id = String(fd.get("assignmentId") ?? "").slice(0, 60);
  await setSessionContext(getDb(), jar.get(SESSION_COOKIE)?.value, id);
  // The navigation, account menu and notice live in the shared layout: re-render it in the new context.
  revalidatePath("/app", "layout");
  redirect("/app");
}
