"use server";
/**
 * Superadmin Command Centre actions: thin adapters over `domain/command-centre.ts`, which checks platform.operate
 * (alerts, audit verification) or the actor's own account (dashboard layout) and audits every change.
 */
import { revalidatePath } from "next/cache";
import { getDb } from "../db/connection";
import { requireActor } from "../auth/session";
import { actOnAlert, refreshAlertsNow, resetDashboardPrefs, runAuditVerification, saveDashboardPrefs, WIDGETS } from "../domain/command-centre";
import { str, toState, type ActionState } from "./result";

const done = (message: string): ActionState => { revalidatePath("/app"); revalidatePath("/app/platform/alerts"); return { ok: true, message }; };

export async function alertAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const op = str(fd, "op") as "acknowledge" | "assign" | "investigate" | "resolve" | "close" | "reopen";
  try { await actOnAlert(getDb(), actor, { id: str(fd, "id"), op, assignee: str(fd, "assignee") || undefined, note: str(fd, "note") || undefined }); }
  catch (e) { return toState(e); }
  return done(op === "acknowledge" ? "Alert acknowledged. The underlying condition is still being monitored." : "Alert updated.");
}

export async function refreshAlertsAction(): Promise<ActionState> {
  const actor = await requireActor();
  try { const r = await refreshAlertsNow(getDb(), actor); return done(`Alerts refreshed: ${r.opened} new, ${r.reopened} reopened, ${r.cleared} cleared.`); }
  catch (e) { return toState(e); }
}

export async function verifyAuditChainAction(): Promise<ActionState> {
  const actor = await requireActor();
  try {
    const r = await runAuditVerification(getDb(), actor);
    revalidatePath("/app");
    return r.ok ? { ok: true, message: `Audit chain verified: ${r.checked.toLocaleString()} events, no break (${r.ms} ms).` } : { error: `Audit chain broken at event ${r.brokenAt}. Preserve the database and report the incident.` };
  } catch (e) { return toState(e); }
}

export async function saveDashboardPrefsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  // Each widget has a numbered position field; the order is rebuilt here (ties keep the catalogue order).
  const order = WIDGETS.map((w, i) => ({ k: w.key, p: Number(str(fd, `pos_${w.key}`)) || 100 + i })).sort((a, b) => a.p - b.p).map((x) => x.k);
  try {
    await saveDashboardPrefs(getDb(), actor, { order, hidden: fd.getAll("hidden").map(String), quick: fd.getAll("quick").map(String), density: str(fd, "density") || "comfortable" });
  } catch (e) { return toState(e); }
  revalidatePath("/app"); revalidatePath("/app/platform/studio");
  return { ok: true, message: "Your dashboard layout was saved. It applies to your account only." };
}

export async function resetDashboardPrefsAction(): Promise<ActionState> {
  const actor = await requireActor();
  try { await resetDashboardPrefs(getDb(), actor); } catch (e) { return toState(e); }
  revalidatePath("/app"); revalidatePath("/app/platform/studio");
  return { ok: true, message: "Your dashboard layout was reset to the default." };
}
