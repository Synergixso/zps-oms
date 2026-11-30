/**
 * Email and SMS template library (DEC-107).
 *
 * Rule for every template: ordinary email and SMS carry NO report content, incident detail, assignment detail, duty
 * area, date of movement or other sensitive matter. They state the type of notice, the reference, the reporting date
 * where relevant, the sender and recipient designations, and direct the recipient to sign in to the authenticated
 * application, where the full record is shown under its normal access controls. SMS texts stay short (one or two
 * segments) and never include links containing identifiers other than the record path.
 *
 * Adding a template: add an entry here (code, subject, email lines, SMS line) and raise it with
 * `notifications.raise(...)`; see docs/development/CONVENTIONS.md.
 */

export interface TemplateData {
  reference?: string;
  reportingDate?: string;
  senderDesignation?: string;
  recipientDesignation?: string;
  note?: string; // a short, non-sensitive administrative phrase (e.g. "the reporting deadline has passed")
}
interface Template { subject: (d: TemplateData) => string; lines: (d: TemplateData) => string[]; sms: (d: TemplateData) => string }

const ref = (d: TemplateData) => d.reference ?? "the record";
const on = (d: TemplateData) => (d.reportingDate ? ` for ${d.reportingDate}` : "");
const from = (d: TemplateData) => (d.senderDesignation ? `From: ${d.senderDesignation}` : "");
const to = (d: TemplateData) => (d.recipientDesignation ? `To: ${d.recipientDesignation}` : "");

/** Daily Incident Report (DIR) templates. */
const DIR: Record<string, Template> = {
  DIR_SUBMITTED: {
    subject: (d) => `Daily Incident Report ${ref(d)} received`,
    lines: (d) => [`A Daily Incident Report${on(d)} has been submitted to your office for review.`, `Reference: ${ref(d)}`, from(d), to(d)],
    sms: (d) => `ZPS-OMS: Daily Incident Report ${ref(d)}${on(d)} awaits your review. Sign in to ZPS-OMS to view it.`,
  },
  DIR_SUBMISSION_CONFIRMED: {
    subject: (d) => `Daily Incident Report ${ref(d)} submitted`,
    lines: (d) => [`Your Daily Incident Report${on(d)} has been submitted to your immediate supervisory office.`, `Reference: ${ref(d)}`, to(d)],
    sms: (d) => `ZPS-OMS: your Daily Incident Report ${ref(d)} was submitted to ${d.recipientDesignation ?? "your supervisor"}.`,
  },
  DIR_ACKNOWLEDGED: {
    subject: (d) => `Daily Incident Report ${ref(d)} acknowledged`,
    lines: (d) => [`Your Daily Incident Report${on(d)} has been acknowledged.`, `Reference: ${ref(d)}`, from(d)],
    sms: (d) => `ZPS-OMS: your Daily Incident Report ${ref(d)} was acknowledged by ${d.senderDesignation ?? "your supervisor"}.`,
  },
  DIR_REVIEW_PENDING: {
    subject: (d) => `Reminder: Daily Incident Report ${ref(d)} awaits acknowledgement`,
    lines: (d) => [`A Daily Incident Report${on(d)} submitted to your office has not yet been acknowledged.`, `Reference: ${ref(d)}`, to(d)],
    sms: (d) => `ZPS-OMS reminder: Daily Incident Report ${ref(d)} awaits acknowledgement. Sign in to review it.`,
  },
  DIR_RETURNED: {
    subject: (d) => `Daily Incident Report ${ref(d)} returned for correction`,
    lines: (d) => [`Your Daily Incident Report${on(d)} has been returned for correction. The reason is shown in the application.`, `Reference: ${ref(d)}`, from(d)],
    sms: (d) => `ZPS-OMS: Daily Incident Report ${ref(d)} was returned for correction. Sign in to see what to correct.`,
  },
  DIR_RESUBMITTED: {
    subject: (d) => `Daily Incident Report ${ref(d)} resubmitted`,
    lines: (d) => [`A corrected Daily Incident Report${on(d)} has been resubmitted to your office.`, `Reference: ${ref(d)}`, from(d)],
    sms: (d) => `ZPS-OMS: corrected Daily Incident Report ${ref(d)} resubmitted for your review.`,
  },
  DIR_FORWARDED: {
    subject: (d) => `Daily Incident Report ${ref(d)} forwarded to your office`,
    lines: (d) => [`A Daily Incident Report${on(d)} has been forwarded to your office.`, `Reference: ${ref(d)}`, from(d), to(d)],
    sms: (d) => `ZPS-OMS: Daily Incident Report ${ref(d)} forwarded to you by ${d.senderDesignation ?? "a subordinate office"}. Sign in to review.`,
  },
  DIR_ESCALATED: {
    subject: (d) => `Escalated: Daily Incident Report ${ref(d)}`,
    lines: (d) => [`A Daily Incident Report${on(d)} has been escalated to your office for attention.`, `Reference: ${ref(d)}`, from(d), to(d)],
    sms: (d) => `ZPS-OMS: Daily Incident Report ${ref(d)} escalated to you for attention. Sign in to review.`,
  },
  DIR_URGENT: {
    subject: (d) => `Urgent attention: Daily Incident Report ${ref(d)}`,
    lines: (d) => [`A Daily Incident Report${on(d)} has been marked for urgent attention.`, `Reference: ${ref(d)}`, from(d), to(d)],
    sms: (d) => `ZPS-OMS URGENT: Daily Incident Report ${ref(d)} needs your attention. Sign in to review.`,
  },
  DIR_DUE: {
    subject: (d) => `Daily Incident Report${on(d)} due`,
    lines: (d) => [`Your Daily Incident Report${on(d)} is due${d.note ? ` (${d.note})` : ""}.`],
    sms: (d) => `ZPS-OMS reminder: your Daily Incident Report${on(d)} is due${d.note ? ` (${d.note})` : ""}.`,
  },
  DIR_OVERDUE: {
    subject: (d) => `Daily Incident Reports${on(d)} outstanding`,
    lines: (d) => [`Daily Incident Reports${on(d)} remain outstanding in your area of supervision${d.note ? ` (${d.note})` : ""}. Details, and any recorded exemptions, are shown in the application.`],
    sms: (d) => `ZPS-OMS: Daily Incident Reports${on(d)} are outstanding${d.note ? ` (${d.note})` : ""}. Sign in to view reporting coverage.`,
  },
  DIR_RECEIVED_HQ: {
    subject: (d) => `Daily Incident Report ${ref(d)} received at Headquarters`,
    lines: (d) => [`Your Daily Incident Report${on(d)} has reached Police Headquarters.`, `Reference: ${ref(d)}`],
    sms: (d) => `ZPS-OMS: your Daily Incident Report ${ref(d)} has reached Police Headquarters.`,
  },
  DIR_RECEIVED_IG: {
    subject: (d) => `Daily Incident Report ${ref(d)} received by the Inspector General's office`,
    lines: (d) => [`Your Daily Incident Report${on(d)} has reached the office of the Inspector General of Police, its final reporting destination.`, `Reference: ${ref(d)}`],
    sms: (d) => `ZPS-OMS: your Daily Incident Report ${ref(d)} has reached the office of the Inspector General.`,
  },
  DIR_COMPLETED: {
    subject: (d) => `Daily Incident Report ${ref(d)}: reporting cycle completed`,
    lines: (d) => [`The reporting cycle for your Daily Incident Report${on(d)} is complete.`, `Reference: ${ref(d)}`, from(d)],
    sms: (d) => `ZPS-OMS: reporting cycle for Daily Incident Report ${ref(d)} is complete.`,
  },
};

/** Operational deployment (duty-area assignment) templates. No duty area, date or task appears in email or SMS. */
const DEPLOYMENT: Record<string, Template> = {
  DEPLOY_CREATED: { subject: (d) => `Assignment ${ref(d)} proposed`, lines: (d) => [`An assignment concerning you has been proposed and awaits approval.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: an assignment (${ref(d)}) concerning you has been proposed. Sign in for details.` },
  DEPLOY_APPROVED: { subject: (d) => `Assignment ${ref(d)} approved`, lines: (d) => [`You have been selected for an authorised assignment. Its details are available in the application.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: you have an authorised assignment notification (${ref(d)}). Sign in to view it.` },
  DEPLOY_REMINDER: { subject: (d) => `Reminder: assignment ${ref(d)}`, lines: (d) => [`Your assignment commences soon${d.note ? ` (${d.note})` : ""}. Details are in the application.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS reminder: assignment ${ref(d)} commences soon${d.note ? ` (${d.note})` : ""}. Sign in for details.` },
  DEPLOY_COMMENCED: { subject: (d) => `Assignment ${ref(d)} now active`, lines: (d) => [`Your assignment is now active.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: assignment ${ref(d)} is now active.` },
  DEPLOY_COMPLETION_DUE: { subject: (d) => `Assignment ${ref(d)}: expected completion approaching`, lines: (d) => [`The expected completion date of the assignment is approaching${d.note ? ` (${d.note})` : ""}. Completion, extension or recall is decided by an authorised officer.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: assignment ${ref(d)} approaches its expected completion. Sign in for details.` },
  DEPLOY_EXTENDED: { subject: (d) => `Assignment ${ref(d)} extended`, lines: (d) => [`Your assignment has been extended. The revised dates are in the application.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: assignment ${ref(d)} has been extended. Sign in for details.` },
  DEPLOY_REVISED: { subject: (d) => `Assignment ${ref(d)}: dates revised`, lines: (d) => [`The dates of your assignment have been revised by an authorised officer. The revised dates are in the application.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: the dates of assignment ${ref(d)} have been revised. Sign in for details.` },
  DEPLOY_RELEASED: { subject: (d) => `Assignment ${ref(d)}: released`, lines: (d) => [`You have been released from your assignment. Details are in the application.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: release from assignment ${ref(d)} recorded. Sign in for details.` },
  DEPLOY_COMPLETED: { subject: (d) => `Assignment ${ref(d)} completed`, lines: (d) => [`Your assignment has been recorded as completed.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: assignment ${ref(d)} recorded as completed.` },
  DEPLOY_RECALLED: { subject: (d) => `Assignment ${ref(d)}: recall`, lines: (d) => [`You have been recalled from your assignment. Details are in the application.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: recall notification for assignment ${ref(d)}. Sign in for details.` },
  DEPLOY_REDEPLOYED: { subject: (d) => `New assignment ${ref(d)}`, lines: (d) => [`You have been redeployed. The new assignment is available in the application; your previous assignment history is kept.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: redeployment notification (${ref(d)}). Sign in for details.` },
  DEPLOY_CANCELLED: { subject: (d) => `Assignment ${ref(d)} cancelled`, lines: (d) => [`An assignment concerning you has been cancelled.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: assignment ${ref(d)} has been cancelled.` },
};

/** Authentication and account security (DEC-110). No code, password or credential ever appears in a message. */
const AUTH: Record<string, Template> = {
  AUTH_OTP_REQUESTED: { subject: () => "ZPS-OMS verification code requested", lines: () => ["A verification code was requested for your account. If this was not you, inform your security administrator."], sms: () => "ZPS-OMS: a verification code was requested for your account. If this was not you, inform your security administrator." },
  AUTH_ACCOUNT_APPROVED: { subject: (d) => `ZPS-OMS account approved${d.reference ? ` (${d.reference})` : ""}`, lines: (d) => [`Your officer registration${d.reference ? ` ${d.reference}` : ""} was approved and your ZPS-OMS account is active. Sign in with your Service Number and the password you chose. Access to modules is granted separately.`], sms: (d) => `ZPS-OMS: your registration${d.reference ? ` ${d.reference}` : ""} was approved. Sign in with your Service Number and your password.` },
  AUTH_PHONE_VERIFIED: { subject: () => "ZPS-OMS: phone number verified", lines: () => ["Your mobile number has been verified for ZPS-OMS notifications."], sms: () => "ZPS-OMS: your mobile number has been verified." },
  AUTH_SECURITY_NOTICE: { subject: () => "ZPS-OMS account security notice", lines: (d) => [`A security-relevant change was made to your account${d.note ? ` (${d.note})` : ""}. Sign in to review your account activity.`], sms: (d) => `ZPS-OMS security notice${d.note ? `: ${d.note}` : ""}. Sign in to review your account activity.` },
  AUTH_PASSWORD_RESET: { subject: () => "ZPS-OMS password reset", lines: () => ["A temporary password was issued for your account by authorised account support. You must change it when you next sign in. If you did not ask for this, inform your security administrator."], sms: () => "ZPS-OMS: a temporary password was issued for your account by account support. If you did not ask for this, inform your security administrator." },
  AUTH_ACCESS_GRANTED: { subject: () => "ZPS-OMS access granted", lines: (d) => [`New access was granted to your account${d.note ? `: ${d.note}` : ""}.`], sms: () => "ZPS-OMS: new access was granted to your account. Sign in to review it." },
  AUTH_ACCESS_REVOKED: { subject: () => "ZPS-OMS access revoked", lines: (d) => [`Access was revoked from your account${d.note ? `: ${d.note}` : ""}.`], sms: () => "ZPS-OMS: access was revoked from your account." },
  AUTH_ACCOUNT_SUSPENDED: { subject: () => "ZPS-OMS account suspended", lines: () => ["Your ZPS-OMS account has been suspended by an authorised administrator. Contact your access administrator."], sms: () => "ZPS-OMS: your account has been suspended. Contact your access administrator." },
};

/** Administrative notifications (DEC-110). Recipients come from the relevant workflow only. */
const ADMIN: Record<string, Template> = {
  ADMIN_REQUEST_RECEIVED: { subject: (d) => `Administrative request ${ref(d)} received`, lines: (d) => [`An administrative request has been received.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: administrative request ${ref(d)} received. Sign in to view it.` },
  ADMIN_APPROVAL_PENDING: { subject: (d) => `Approval needed: ${ref(d)}`, lines: (d) => [`A matter awaits your decision.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: ${ref(d)} awaits your decision. Sign in to review it.` },
  ADMIN_APPROVAL_GRANTED: { subject: (d) => `${ref(d)} approved`, lines: (d) => [`Your matter has been approved.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: ${ref(d)} has been approved.` },
  ADMIN_APPROVAL_DECLINED: { subject: (d) => `${ref(d)} declined`, lines: (d) => [`Your matter has been declined. The reason is shown in the application.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: ${ref(d)} has been declined. Sign in to see the reason.` },
  ADMIN_TRANSFER: { subject: (d) => `Transfer notification ${ref(d)}`, lines: (d) => [`A transfer concerning you has been recorded. Details are in the application.`, `Reference: ${ref(d)}`], sms: (d) => `ZPS-OMS: a transfer notification (${ref(d)}) is available. Sign in for details.` },
  ADMIN_APPOINTMENT: { subject: () => "ZPS-OMS appointment notification", lines: (d) => [`You have been appointed to an office${d.note ? `: ${d.note}` : ""}.`], sms: () => "ZPS-OMS: an appointment notification is available in your account." },
  ADMIN_ACTING_EXPIRY: { subject: () => "Acting appointment ending", lines: (d) => [`An acting appointment ends soon${d.note ? ` (${d.note})` : ""}.`], sms: (d) => `ZPS-OMS: an acting appointment ends soon${d.note ? ` (${d.note})` : ""}. Sign in for details.` },
  ADMIN_TRAINING: { subject: (d) => `Training notification ${ref(d)}`, lines: (d) => [`A training administration decision concerning you is available.`, `Reference: ${ref(d)}`], sms: () => "ZPS-OMS: a training notification is available in your account." },
  ADMIN_MEETING_REMINDER: { subject: () => "Scheduled event reminder", lines: (d) => [`A scheduled administrative event is coming up${d.note ? ` (${d.note})` : ""}.`], sms: (d) => `ZPS-OMS reminder: a scheduled administrative event is coming up${d.note ? ` (${d.note})` : ""}.` },
  ADMIN_STORES_FLEET_REMINDER: { subject: () => "Stores or fleet reminder", lines: (d) => [`A stores or fleet matter needs attention${d.note ? ` (${d.note})` : ""}.`], sms: () => "ZPS-OMS: a stores or fleet matter needs your attention. Sign in for details." },
  ADMIN_BULK_NOTICE: { subject: () => "ZPS-OMS administrative notice", lines: (d) => [d.note ?? "An administrative notice is available."], sms: (d) => d.note ?? "ZPS-OMS administrative notice." },
};

const SYSTEM: Record<string, Template> = {
  SYSTEM_TEST: { subject: () => "ZPS-OMS test message", lines: () => ["This is a test message sent from the ZPS-OMS notification configuration page."], sms: () => "ZPS-OMS test message." },
};

export const TEMPLATES: Record<string, Template> = { ...DIR, ...DEPLOYMENT, ...AUTH, ...ADMIN, ...SYSTEM };
export type TemplateCode = keyof typeof TEMPLATES;

/** Renders a template. `link` is the application path; `baseUrl` (setting) makes it absolute in email. */
export function render(code: string, d: TemplateData, link: string | null, baseUrl: string) {
  const t = TEMPLATES[code];
  if (!t) throw new Error(`Unknown notification template ${code}`);
  const url = link ? `${baseUrl.replace(/\/+$/, "")}${link}` : null;
  const email = [
    ...t.lines(d).filter(Boolean),
    "",
    url ? `Sign in to ZPS-OMS to view it: ${url}` : "Sign in to ZPS-OMS to view it.",
    "",
    "This message does not contain the content of the record. Do not reply with operational information.",
    "Zambia Police Service — Operations Management System",
  ].join("\n");
  return { subject: t.subject(d).slice(0, 200), email, sms: t.sms(d).slice(0, 480) };
}

/** Placeholders an override may use. Anything else in braces is refused. */
export const OVERRIDE_PLACEHOLDERS = ["reference", "date", "sender", "recipient", "note"] as const;
const PLACEHOLDER_VALUE: Record<(typeof OVERRIDE_PLACEHOLDERS)[number], (d: TemplateData) => string> = {
  reference: (d) => d.reference ?? "", date: (d) => d.reportingDate ?? "", sender: (d) => d.senderDesignation ?? "", recipient: (d) => d.recipientDesignation ?? "", note: (d) => d.note ?? "",
};
export function renderOverride(text: string, d: TemplateData): string {
  return text.replace(/\{(reference|date|sender|recipient|note)\}/g, (_, k: (typeof OVERRIDE_PLACEHOLDERS)[number]) => PLACEHOLDER_VALUE[k](d)).replace(/\s+/g, " ").trim();
}
/** Words that indicate restricted content and must not appear in a configurable message. */
const RESTRICTED = /\b(password|passcode|otp code|pin|route|position|convoy|schedule of|vvip|informant|intelligence|tactical|firearm|weapon|ammunition|investigation)\b/i;
export function validateOverride(subject: string, sms: string) {
  if (subject.trim().length < 3 || subject.trim().length > 200) throw new Error("Subject: 3 to 200 characters.");
  if (sms.trim().length < 10 || sms.trim().length > 320) throw new Error("SMS text: 10 to 320 characters (at most two SMS).");
  for (const t of [subject, sms]) {
    const bad = [...t.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]).filter((k) => !(OVERRIDE_PLACEHOLDERS as readonly string[]).includes(k));
    if (bad.length) throw new Error(`Unknown placeholder {${bad[0]}}. Allowed: ${OVERRIDE_PLACEHOLDERS.map((p) => `{${p}}`).join(", ")}.`);
    if (RESTRICTED.test(t)) throw new Error("The text contains a word that indicates restricted content; SMS and email point to the application only.");
  }
}
