"use server";
/**
 * Server actions for Technical Services support requests and Service Number changes. Thin adapters only: they read the form, call the domain layer (`domain/support.ts`, `domain/service-numbers.ts`), translate errors
 * with `toState` and revalidate pages. Every permission, scope and audit rule is enforced in the domain layer, never
 * here: the browser never supplies an organisation, role, user or tenant id that is trusted without a domain check.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "../db/connection";
import { requireActor } from "../auth/session";
import { escalateSupportRequest, recordSupportAction, requesterDecision, resolveSupportRequest, submitSupportRequest, takeSupportRequest, type SupportCategory } from "../domain/support";
import { changeServiceNumber } from "../domain/service-numbers";
import { str, toState, type ActionState } from "./result";

export async function submitSupportAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  let id: string;
  try {
    id = await submitSupportRequest(getDb(), actor, { category: str(fd, "category") as SupportCategory, summary: str(fd, "summary") });
  } catch (e) {
    return toState(e);
  }
  redirect(`/app/support/${id}`);
}

/** Handler and requester steps. The request id comes from the form; every check is repeated in the domain layer. */
export async function supportStepAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const id = str(fd, "id");
  const note = str(fd, "note");
  const step = str(fd, "step");
  try {
    const db = getDb();
    if (step === "take") await takeSupportRequest(db, actor, id);
    else if (step === "action") await recordSupportAction(db, actor, id, note);
    else if (step === "escalate") await escalateSupportRequest(db, actor, id, note);
    else if (step === "resolve") await resolveSupportRequest(db, actor, id, note);
    else if (step === "close") await requesterDecision(db, actor, id, "CLOSE");
    else if (step === "reopen") await requesterDecision(db, actor, id, "REOPEN");
    else return { error: "Unknown step." };
  } catch (e) {
    return toState(e);
  }
  revalidatePath(`/app/support/${id}`);
  return { ok: true, message: "Recorded." };
}

export async function changeServiceNumberAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const id = str(fd, "personnelId");
  try {
    await changeServiceNumber(getDb(), actor, id, { newNumber: str(fd, "newNumber"), newCategory: str(fd, "newCategory"), effectiveDate: str(fd, "effectiveDate"), authorisingRef: str(fd, "authorisingRef"), reason: str(fd, "reason") });
  } catch (e) {
    return toState(e);
  }
  revalidatePath(`/app/personnel/${id}`);
  return { ok: true, message: "Service Number change recorded." };
}
