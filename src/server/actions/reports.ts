"use server";
/**
 * Server actions for saved reports and scheduled report deliveries. Thin adapters only: they read the form, call the domain layer (`domain/reports.ts`, `domain/report-schedules.ts`), translate errors
 * with `toState` and revalidate pages. Every permission, scope and audit rule is enforced in the domain layer, never
 * here: the browser never supplies an organisation, role, user or tenant id that is trusted without a domain check.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "../db/connection";
import { requireActor } from "../auth/session";
import { deleteSavedReport, saveReport } from "../domain/reports";
import { cancelSchedule, createSchedule } from "../domain/report-schedules";
import { str, toState, type ActionState } from "./result";

export async function saveReportAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  let id: string;
  const code = str(fd, "code");
  try {
    id = await saveReport(getDb(), actor, { name: str(fd, "name"), code, fields: fd.getAll("fields").map(String), sortField: str(fd, "sortField"), sortDir: str(fd, "sortDir") });
  } catch (e) {
    return toState(e);
  }
  revalidatePath("/app/reports");
  redirect(`/app/reports/${code}?saved=${id}`);
}

export async function deleteSavedReportAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try {
    await deleteSavedReport(getDb(), actor, str(fd, "id"));
  } catch (e) {
    return toState(e);
  }
  revalidatePath("/app/reports");
  return { ok: true, message: "Saved report removed." };
}

export async function scheduleReportAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try {
    await createSchedule(getDb(), actor, { code: str(fd, "code"), frequency: str(fd, "frequency"), savedReportId: str(fd, "savedReportId") || null });
  } catch (e) {
    return toState(e);
  }
  revalidatePath("/app/reports");
  return { ok: true, message: "Scheduled. Each delivery appears under Reports → My deliveries and in your notifications." };
}

export async function cancelScheduleAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try {
    await cancelSchedule(getDb(), actor, str(fd, "id"));
  } catch (e) {
    return toState(e);
  }
  revalidatePath("/app/reports");
  return { ok: true, message: "Schedule cancelled." };
}
