"use server";
/**
 * Server actions for controlled administrative bulk SMS (DEC-110). Authorisation (comms.bulk.send within scope),
 * purpose, screening, the confirmation of the recipient count and audit are enforced in `domain/bulk-sms.ts`.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "../db/connection";
import { requireActor } from "../auth/session";
import { cancelBatch, sendBulk } from "../domain/bulk-sms";
import { str, toState, type ActionState } from "./result";

export async function sendBulkAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  let id: string;
  try {
    const r = await sendBulk(getDb(), actor, { unitId: str(fd, "unitId"), purpose: str(fd, "purpose") as "ADMIN_NOTICE", message: str(fd, "message"), confirmRecipients: Number(str(fd, "confirmRecipients")) });
    id = r.id;
  } catch (e) { return toState(e); }
  revalidatePath("/app/communications/bulk");
  redirect(`/app/communications/bulk?campaign=${id}`);
}

export async function cancelBatchAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try {
    const r = await cancelBatch(getDb(), actor, str(fd, "batchId"));
    revalidatePath("/app/communications/bulk");
    return { ok: true, message: `Batch cancelled; ${r.refunded} credit(s) refunded.` };
  } catch (e) { return toState(e); }
}
