"use server";
/**
 * Server actions for Daily Incident Reports (DEC-108). Thin adapters: eligibility, routing, office authority, screening,
 * audit and notifications are all enforced in `domain/daily-reports.ts`. Ids from the form are only references to
 * records the domain re-checks (a recipient row is acted on only by a holder of that office).
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "../db/connection";
import { requireActor } from "../auth/session";
import {
  acknowledgeReport, closeReport, commentOnReport, escalateReport, forwardReport, recordExemption, returnReport, revokeExemption, saveDirSettings, saveReport, setReceivingOffice, submitReport,
} from "../domain/daily-reports";
import { str, toState, type ActionState } from "./result";

export async function saveDailyReportAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  let id: string;
  try {
    const r = await saveReport(getDb(), actor, {
      reportingDate: str(fd, "reportingDate") || undefined, outcome: str(fd, "outcome") as "INCIDENTS",
      incidentSummary: str(fd, "incidentSummary"), mattersAttention: str(fd, "mattersAttention"), supervisoryAction: str(fd, "supervisoryAction"), supportingRefs: str(fd, "supportingRefs"),
    });
    id = r.id;
    if (str(fd, "submit") === "1") await submitReport(getDb(), actor, id);
  } catch (e) { return toState(e); }
  revalidatePath("/app/dir");
  redirect(`/app/dir/${id}`);
}

export async function submitDailyReportAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try { await submitReport(getDb(), actor, str(fd, "id")); } catch (e) { return toState(e); }
  revalidatePath(`/app/dir/${str(fd, "id")}`);
  return { ok: true, message: "Report submitted." };
}

/** One action endpoint for every receiving-office step; the domain decides whether this office may take it. */
export async function dailyReportStepAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const db = getDb();
  const rid = str(fd, "recipientId");
  const note = str(fd, "note");
  const step = str(fd, "step");
  try {
    if (step === "ACKNOWLEDGE") await acknowledgeReport(db, actor, rid);
    else if (step === "COMMENT") await commentOnReport(db, actor, rid, note);
    else if (step === "RETURN") await returnReport(db, actor, rid, note);
    else if (step === "FORWARD") await forwardReport(db, actor, rid, note);
    else if (step === "ESCALATE") await escalateReport(db, actor, rid, note, str(fd, "urgent") === "1");
    else if (step === "CLOSE") await closeReport(db, actor, rid, note);
    else return { error: "Unknown action." };
  } catch (e) { return toState(e); }
  revalidatePath(`/app/dir/${str(fd, "reportId")}`);
  revalidatePath("/app/dir/inbox");
  return { ok: true, message: { ACKNOWLEDGE: "Receipt acknowledged.", COMMENT: "Comment recorded.", RETURN: "Returned for correction.", FORWARD: "Forwarded to the superior office.", ESCALATE: "Escalated.", CLOSE: "Decision recorded; reporting cycle completed." }[step] };
}

export async function recordExemptionAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try {
    await recordExemption(getDb(), actor, { positionId: str(fd, "positionId"), personnelId: str(fd, "personnelId"), dateFrom: str(fd, "dateFrom"), dateTo: str(fd, "dateTo"), category: str(fd, "category") as "LEAVE", explanation: str(fd, "explanation") });
  } catch (e) { return toState(e); }
  revalidatePath("/app/dir/coverage");
  return { ok: true, message: "Exemption recorded." };
}

export async function revokeExemptionAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try { await revokeExemption(getDb(), actor, str(fd, "id")); } catch (e) { return toState(e); }
  revalidatePath("/app/dir/coverage");
  return { ok: true, message: "Exemption revoked." };
}

export async function setReceivingOfficeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try { await setReceivingOffice(getDb(), actor, str(fd, "unitId"), str(fd, "positionId") || null, str(fd, "note")); } catch (e) { return toState(e); }
  revalidatePath("/app/dir/settings");
  return { ok: true, message: "Receiving office saved." };
}

export async function saveDirSettingsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try {
    await saveDirSettings(getDb(), actor, { deadline: str(fd, "deadline"), reminderMinutesBefore: Number(str(fd, "reminderMinutesBefore")), supervisorAlertMinutesAfter: Number(str(fd, "supervisorAlertMinutesAfter")),
      ackReminderHours: Number(str(fd, "ackReminderHours")), backdateDays: Number(str(fd, "backdateDays")) });
  } catch (e) { return toState(e); }
  revalidatePath("/app/dir/settings");
  return { ok: true, message: "Reporting settings saved." };
}
