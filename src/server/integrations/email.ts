/**
 * SMTP email integration (DEC-107).
 *
 * Configuration: non-secret settings live in `app_settings` (host, port, security, sender, reply-to, timeout) and are
 * edited by the platform owner; the SMTP username and password are read ONLY from the environment
 * (ZPS_SMTP_USERNAME, ZPS_SMTP_PASSWORD) and are never stored, logged, returned to a page or written to the audit trail.
 *
 * Security modes: STARTTLS (upgrade required — the connection is refused if the server cannot upgrade), SSL (implicit
 * TLS, usually port 465) and NONE (plain text; accepted only for a local test server and refused in production).
 * Certificates are always verified.
 *
 * The transport is injectable (`setEmailTransportFactory`) so tests use a mock and never open a network connection.
 */
import nodemailer from "nodemailer";
import type { DB } from "../db/connection";
import { all } from "../db/connection";
import { isProduction } from "../lib/environment";

export type SmtpSecurity = "STARTTLS" | "SSL" | "NONE";
export interface SmtpConfig {
  host: string; port: number; security: SmtpSecurity; fromAddress: string; fromName: string; replyTo: string; timeoutMs: number;
  username: string | null; passwordSet: boolean;
}
export interface EmailMessage { to: string; subject: string; text: string }
export interface EmailResult { accepted: boolean; messageId: string | null; response: string }
export interface EmailTransport { verify(): Promise<void>; send(m: EmailMessage): Promise<EmailResult> }

/**
 * Classified channel failure.
 *  - `permanent`: will not succeed on retry (bad credentials, rejected recipient, unapproved sender) — no retry storm.
 *  - `accountLevel`: the provider account or service is the problem (key, credits, suspension, outage), not the
 *    message — the gateway may switch to the fallback provider and technical administrators are alerted.
 *  - `code`: the provider's error code, when it gives one (never contains secrets).
 */
export class ChannelError extends Error {
  constructor(message: string, readonly permanent: boolean, readonly providerResponse?: string, readonly accountLevel = false, readonly code?: string) { super(message); }
}

const SETTINGS = ["smtp.host", "smtp.port", "smtp.security", "smtp.from_address", "smtp.from_name", "smtp.reply_to", "smtp.timeout_ms"];

export async function smtpConfig(db: DB): Promise<SmtpConfig> {
  const rows = await all<{ key: string; value: string }>(db, `SELECT \`key\`, value FROM app_settings WHERE \`key\` IN (${SETTINGS.map(() => "?").join(",")})`, ...SETTINGS);
  const v = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const security = (["STARTTLS", "SSL", "NONE"].includes(v["smtp.security"]) ? v["smtp.security"] : "STARTTLS") as SmtpSecurity;
  return {
    host: (v["smtp.host"] ?? "").trim(), port: Number(v["smtp.port"]) || 587, security,
    fromAddress: (v["smtp.from_address"] ?? "").trim(), fromName: (v["smtp.from_name"] ?? "ZPS-OMS").trim() || "ZPS-OMS",
    replyTo: (v["smtp.reply_to"] ?? "").trim(), timeoutMs: Number(v["smtp.timeout_ms"]) || 15000,
    username: process.env.ZPS_SMTP_USERNAME?.trim() || null, passwordSet: Boolean(process.env.ZPS_SMTP_PASSWORD),
  };
}

/** Problems that make the configuration unusable (empty list: ready). Never includes secret values. */
export function smtpProblems(c: SmtpConfig): string[] {
  const p: string[] = [];
  if (!c.host) p.push("SMTP host is not set.");
  if (!c.fromAddress || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.fromAddress)) p.push("Sender address is not a valid email address.");
  if (c.replyTo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.replyTo)) p.push("Reply-to address is not a valid email address.");
  if (c.port < 1 || c.port > 65535) p.push("SMTP port is out of range.");
  if (c.security === "NONE" && isProduction()) p.push("Unencrypted SMTP is refused in production.");
  if (c.username && !c.passwordSet) p.push("ZPS_SMTP_USERNAME is set but ZPS_SMTP_PASSWORD is not.");
  return p;
}

function nodemailerTransport(c: SmtpConfig): EmailTransport {
  const t = nodemailer.createTransport({
    host: c.host, port: c.port,
    secure: c.security === "SSL",
    requireTLS: c.security === "STARTTLS",
    ignoreTLS: c.security === "NONE",
    auth: c.username ? { user: c.username, pass: process.env.ZPS_SMTP_PASSWORD ?? "" } : undefined,
    connectionTimeout: c.timeoutMs, greetingTimeout: c.timeoutMs, socketTimeout: c.timeoutMs,
    tls: { rejectUnauthorized: true },
  });
  return {
    async verify() { await t.verify(); },
    async send(m) {
      const info = await t.sendMail({ from: { name: c.fromName, address: c.fromAddress }, replyTo: c.replyTo || undefined, to: m.to, subject: m.subject, text: m.text });
      const rejected = (info.rejected ?? []).length > 0;
      return { accepted: !rejected && (info.accepted ?? []).length > 0, messageId: info.messageId ?? null, response: String(info.response ?? "").slice(0, 500) };
    },
  };
}

let factory: (c: SmtpConfig) => EmailTransport = nodemailerTransport;
/** Test hook: replace the transport factory (pass null to restore the real SMTP transport). */
export function setEmailTransportFactory(f: ((c: SmtpConfig) => EmailTransport) | null) { factory = f ?? nodemailerTransport; }

/** SMTP reply codes and errors that will not succeed on retry. */
function classify(e: unknown): ChannelError {
  const err = e as { code?: string; responseCode?: number; message?: string; response?: string };
  const code = err.responseCode ?? 0;
  const msg = (err.message ?? "SMTP error").replace(/(pass(word)?|auth)[^,;]*/gi, "$1 [redacted]").slice(0, 300);
  const permanent = err.code === "EAUTH" || code === 535 || code === 534 || code === 530 || code === 550 || code === 553 || code === 501 || err.code === "EENVELOPE";
  return new ChannelError(msg, permanent, err.response?.slice(0, 500));
}

/** Opens a connection and authenticates without sending (configuration test). */
export async function testSmtpConnection(db: DB): Promise<{ ok: true } | { ok: false; error: string }> {
  const c = await smtpConfig(db);
  const problems = smtpProblems(c);
  if (problems.length) return { ok: false, error: problems.join(" ") };
  try { await factory(c).verify(); return { ok: true }; } catch (e) { return { ok: false, error: classify(e).message }; }
}

/** Sends one plain-text message. Throws ChannelError (permanent or retryable). */
export async function sendEmail(db: DB, m: EmailMessage): Promise<EmailResult> {
  const c = await smtpConfig(db);
  const problems = smtpProblems(c);
  if (problems.length) throw new ChannelError(problems.join(" "), true);
  let r: EmailResult;
  try { r = await factory(c).send(m); } catch (e) { throw classify(e); }
  if (!r.accepted) throw new ChannelError("The SMTP server rejected the recipient.", true, r.response);
  return r;
}
