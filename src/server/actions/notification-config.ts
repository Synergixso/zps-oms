"use server";
/**
 * Server actions for the email/SMS notification configuration page (DEC-107). Thin adapters: the domain layer
 * (`domain/notifications.ts`) requires `platform.configure`, validates, audits and never handles secret values — the
 * form has no field for a password or API key (those are environment variables).
 */
import { revalidatePath } from "next/cache";
import { getDb } from "../db/connection";
import { requireActor } from "../auth/session";
import { requeueDelivery, saveNotificationConfig, sendTestMessage, testEmailConnection } from "../domain/notifications";
import { str, toState, type ActionState } from "./result";

const PAGE = "/app/platform/notifications";

export async function saveNotificationConfigAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try {
    await saveNotificationConfig(getDb(), actor, {
      emailEnabled: str(fd, "emailEnabled") === "1", smsEnabled: str(fd, "smsEnabled") === "1", appBaseUrl: str(fd, "appBaseUrl"), maxAttempts: Number(str(fd, "maxAttempts")),
      smtpHost: str(fd, "smtpHost"), smtpPort: Number(str(fd, "smtpPort")), smtpSecurity: str(fd, "smtpSecurity") as "STARTTLS", smtpFromAddress: str(fd, "smtpFromAddress"),
      smtpFromName: str(fd, "smtpFromName"), smtpReplyTo: str(fd, "smtpReplyTo"), smtpTimeoutMs: Number(str(fd, "smtpTimeoutMs")),
      smsProvider: str(fd, "smsProvider") as "", smsSenderId: str(fd, "smsSenderId"), smsCountryCode: str(fd, "smsCountryCode"), smsTimeoutMs: Number(str(fd, "smsTimeoutMs")), smsAtUsername: str(fd, "smsAtUsername"),
    });
    revalidatePath(PAGE);
    return { ok: true, message: "Notification configuration saved." };
  } catch (e) { return toState(e); }
}

export async function testSmtpAction(): Promise<ActionState> {
  const actor = await requireActor();
  try {
    const r = await testEmailConnection(getDb(), actor);
    return r.ok ? { ok: true, message: "Connected and authenticated to the SMTP server." } : { error: `SMTP test failed: ${r.error}` };
  } catch (e) { return toState(e); }
}

export async function sendTestAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try {
    const channel = str(fd, "channel") === "SMS" ? "SMS" : "EMAIL";
    const r = await sendTestMessage(getDb(), actor, channel, str(fd, "address"));
    return r.ok ? { ok: true, message: `Test ${channel === "SMS" ? "SMS" : "email"} accepted by the provider.` } : { error: `Test failed: ${r.error}` };
  } catch (e) { return toState(e); }
}

export async function requeueDeliveryAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try {
    await requeueDelivery(getDb(), actor, str(fd, "id"));
    revalidatePath(PAGE);
    return { ok: true, message: "Delivery requeued." };
  } catch (e) { return toState(e); }
}
