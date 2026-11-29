"use server";
/**
 * Server actions for SMS one-time passcodes (DEC-110). Only signed-in users can request a code, and only to the mobile
 * number on their own officer record: there is no anonymous endpoint that could be abused to spend credits. The code
 * typed by the user goes straight to the provider for checking and is never stored or logged here.
 */
import { revalidatePath } from "next/cache";
import { getDb } from "../db/connection";
import { requireActor } from "../auth/session";
import { requestOtp, verifyOtp } from "../domain/otp";
import { str, toState, type ActionState } from "./result";

export async function requestPhoneCodeAction(): Promise<ActionState> {
  const actor = await requireActor();
  try {
    const r = await requestOtp(getDb(), actor, "PHONE_VERIFICATION");
    revalidatePath("/app/profile");
    return { ok: true, message: `A code was sent to the number ending ${r.phoneHint.replace("…", "")}. It expires at ${r.expiresAt.slice(11, 16)} UTC.` };
  } catch (e) { return toState(e); }
}

export async function verifyPhoneCodeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try {
    await verifyOtp(getDb(), actor, str(fd, "otpId"), str(fd, "code"));
    revalidatePath("/app/profile");
    return { ok: true, message: "Your mobile number is verified." };
  } catch (e) { return toState(e); }
}
