"use server";
/**
 * Technical appointments (DEC-094): thin adapters over `domain/technical.ts`, which allows only a national platform
 * administrator (grant.assign at HQ) to record or end an appointment and checks the holder's technical role and scope.
 */
import { revalidatePath } from "next/cache";
import { getDb } from "../db/connection";
import { requireActor } from "../auth/session";
import { appointTechnical, endTechnical } from "../domain/technical";
import { str, toState, type ActionState } from "./result";

export async function appointTechnicalAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try { await appointTechnical(getDb(), actor, { postId: str(fd, "postId"), userId: str(fd, "userId"), authorisingRef: str(fd, "authorisingRef") }); }
  catch (e) { return toState(e); }
  revalidatePath("/app/admin/technical");
  return { ok: true, message: "Technical appointment recorded. Access still comes from the officer's technical role." };
}

export async function endTechnicalAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try { await endTechnical(getDb(), actor, str(fd, "holderId"), str(fd, "reason")); } catch (e) { return toState(e); }
  revalidatePath("/app/admin/technical");
  return { ok: true, message: "Appointment ended and kept as history." };
}
