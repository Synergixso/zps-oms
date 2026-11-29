"use server";
/**
 * Server actions for the email/SMS notification configuration page (DEC-107, DEC-110). Thin adapters: the domain layer
 * (`domain/notifications.ts`) requires `platform.configure`, validates and audits. The only secret accepted from a form
 * is the Smartfore API key (`saveSmsKeyAction`): it is stored encrypted and never returned, logged or audited (only a
 * 4-character hint). Other credentials are environment variables.
 */
import { revalidatePath } from "next/cache";
import { getDb } from "../db/connection";
import { requireActor } from "../auth/session";
import { requeueDelivery, saveNotificationConfig, saveSmsApiKey, saveTemplateOverride, sendTestMessage, testEmailConnection, testSmsConnection } from "../domain/notifications";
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
      smsFallbackProvider: str(fd, "smsFallbackProvider") as "", smartforeBaseUrl: str(fd, "smartforeBaseUrl"), smsDailyLimit: Number(str(fd, "smsDailyLimit")), smsRatePerMinute: Number(str(fd, "smsRatePerMinute")),
      smsStatusPollMinutes: Number(str(fd, "smsStatusPollMinutes")), smsLowCreditThreshold: Number(str(fd, "smsLowCreditThreshold")),
      otpEnabled: str(fd, "otpEnabled") === "1", otpBrand: str(fd, "otpBrand"), otpLength: Number(str(fd, "otpLength")), otpExpiresMinutes: Number(str(fd, "otpExpiresMinutes")),
      activationProviderVerified: str(fd, "activationProviderVerified") === "1", activationSenderApproved: str(fd, "activationSenderApproved") === "1", activationInstitutionalApproval: str(fd, "activationInstitutionalApproval") === "1",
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

export async function saveSmsKeyAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try {
    await saveSmsApiKey(getDb(), actor, str(fd, "apiKey"));
    revalidatePath(PAGE);
    return { ok: true, message: str(fd, "apiKey") ? "API key saved (encrypted). It will not be shown again." : "Stored API key removed." };
  } catch (e) { return toState(e); }
}

export async function testSmsAction(): Promise<ActionState> {
  const actor = await requireActor();
  try {
    const r = await testSmsConnection(getDb(), actor);
    revalidatePath(PAGE);
    return r.ok ? { ok: true, message: `Connected. Balance: ${r.balance} credits. Approved sender names: ${r.senderIds.join(", ") || "none"}.` } : { error: `Connection test failed: ${r.error}` };
  } catch (e) { return toState(e); }
}

export async function saveTemplateAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  try {
    await saveTemplateOverride(getDb(), actor, str(fd, "code"), str(fd, "subject"), str(fd, "smsText"));
    revalidatePath(PAGE);
    return { ok: true, message: str(fd, "subject") || str(fd, "smsText") ? "Template saved." : "Template reset to the default." };
  } catch (e) { return toState(e); }
}
