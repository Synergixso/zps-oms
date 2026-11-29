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

const SYSTEM: Record<string, Template> = {
  SYSTEM_TEST: { subject: () => "ZPS-OMS test message", lines: () => ["This is a test message sent from the ZPS-OMS notification configuration page."], sms: () => "ZPS-OMS test message." },
};

export const TEMPLATES: Record<string, Template> = { ...DIR, ...DEPLOYMENT, ...SYSTEM };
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
