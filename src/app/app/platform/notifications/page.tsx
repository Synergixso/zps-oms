/**
 * Email and SMS notifications: configuration (platform owner) and delivery monitoring (platform view) (DEC-107, DEC-110).
 * No secret is ever displayed: environment secrets show as present/absent; the Smartfore API key can be entered here,
 * is stored encrypted and afterwards shows only its source and a 4-character hint.
 */
import { requireActor } from "@/server/auth/session";
import { pageAllowed } from "@/server/auth/guard";
import { getDb } from "@/server/db/connection";
import { DELIVERY_STATUS, configurationHistory, deliveryLog, deliveryStatistics, notificationConfig, templateOverrides } from "@/server/domain/notifications";
import { OVERRIDE_PLACEHOLDERS, TEMPLATES, render } from "@/server/domain/notification-templates";
import { requeueDeliveryAction, saveNotificationConfigAction, saveSmsKeyAction, saveTemplateAction, sendTestAction, testSmsAction, testSmtpAction } from "@/server/actions/notification-config";
import { AccessDenied, Badge, Card, DL, Notice, PageHeader, Stat, Table, td, fmtDateTime } from "@/components/ui";
import { ActionForm, Hidden, Select, Submit, TextField } from "@/components/forms";

export const metadata = { title: "Email and SMS notifications" };
export const dynamic = "force-dynamic";

const yesNo = (b: boolean) => (b ? "Set" : "Not set");

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ status?: string; channel?: string }> }) {
  const actor = await requireActor();
  if (!(await pageAllowed(actor, "platform.view"))) return <AccessDenied what="notification configuration" />;
  const sp = await searchParams;
  const db = getDb();
  const [cfg, log, stats, history, overrides] = await Promise.all([notificationConfig(db, actor), deliveryLog(db, actor, { status: sp.status, channel: sp.channel }), deliveryStatistics(db, actor), configurationHistory(db, actor), templateOverrides(db)]);
  const statusOptions = [{ value: "0", label: "Disabled" }, { value: "1", label: "Enabled" }];
  const providerOptions = [{ value: "", label: "None" }, { value: "SMARTFORE", label: "Smartfore Lending Bulk SMS" }, { value: "BEEM", label: "Beem Africa" }, { value: "AFRICASTALKING", label: "Africa's Talking" }];
  const yes = (b: boolean) => (b ? "1" : "0");
  const c = cfg.canConfigure;
  return (
    <>
      <PageHeader eyebrow="Platform administration" title="Email and SMS notifications"
        description="Official notifications are always delivered in the application. When enabled, the same events are also sent by email and SMS; those messages never contain report or assignment details." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Email channel" value={cfg.emailEnabled ? "Enabled" : "Disabled"} tone={cfg.emailEnabled ? "ok" : "warn"} hint={cfg.smtpProblems.length ? "Configuration incomplete" : "Configuration complete"} />
        <Stat label="SMS channel" value={cfg.smsEnabled ? "Enabled" : "Disabled"} tone={cfg.smsEnabled ? "ok" : "warn"} hint={cfg.sms.provider ? cfg.smsProviders[cfg.sms.provider] : "No provider selected"} />
        <Stat label="Awaiting dispatch" value={(log.counts.QUEUED ?? 0) + (log.counts.RETRY_PENDING ?? 0)} hint="Queued and retry pending" />
        <Stat label="Permanently failed" value={log.counts.PERMANENTLY_FAILED ?? 0} tone={(log.counts.PERMANENTLY_FAILED ?? 0) ? "err" : "default"} hint="Check the error and requeue" />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card title="SMS gateway — Smartfore Lending Bulk SMS" subtitle="Network acceptance is confirmed by the provider; handset delivery receipts are not available">
          <DL items={[
            ["API key", cfg.smartforeKey.source ? `${cfg.smartforeKey.source === "STORE" ? "Stored encrypted" : "Environment (ZPS_SMARTFORE_API_KEY)"} · ${cfg.smartforeKey.hint}` : "Not set"],
            ["Approved sender names", cfg.sms.approvedSenderIds.join(", ") || "Unknown — run the connection test"],
            ["Last successful call", cfg.providerState.lastSuccessAt ? fmtDateTime(cfg.providerState.lastSuccessAt) : "—"],
            ["Last error", cfg.providerState.lastError || "—"],
            ["Balance", cfg.providerState.lastBalance || "—"],
            ["Rate limit", cfg.providerState.rateLimit || "—"],
            ["Production activation", cfg.production ? (Object.values(cfg.activation).every(Boolean) ? "All checks recorded" : "Blocked until every check is recorded") : "Development: synthetic data only"],
          ]} />
          {cfg.fallbackProblems.length > 0 && <div className="mt-3"><Notice tone="warn" title="Fallback provider not ready">{cfg.fallbackProblems.join(" ")}</Notice></div>}
          {c && (
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              <ActionForm action={saveSmsKeyAction}>
                <TextField label={cfg.smartforeKey.source === "STORE" ? "Replace the API key" : "API key"} name="apiKey" type="password" maxLength={200} hint={cfg.secretsKeyConfigured ? "Stored encrypted; never shown again. Leave empty and save to remove." : "ZPS_SECRETS_KEY is not set: use ZPS_SMARTFORE_API_KEY in the environment."} />
                <Submit variant="secondary">Save API key</Submit>
              </ActionForm>
              <ActionForm action={testSmsAction}><p className="text-sm font-semibold">Connection and balance</p><p className="mb-2 text-[12px] text-muted">Authenticates, reads the credit balance and refreshes the approved sender names.</p><Submit variant="secondary">Test connection / check balance</Submit></ActionForm>
            </div>
          )}
        </Card>
        <Card title="Deliveries in the last 7 days">
          <Table caption="Delivery statistics" head={["Channel", "Status", "Count"]} empty="No deliveries yet.">
            {stats.map((x) => <tr key={`${x.channel}-${x.status}`}><td className={td}>{x.channel === "SMS" ? "SMS" : "Email"}</td><td className={td}>{DELIVERY_STATUS[x.status] ?? x.status}</td><td className={td}>{Number(x.c)}</td></tr>)}
          </Table>
          <h3 className="mt-4 text-sm font-bold">Configuration history</h3>
          <Table caption="Configuration history" head={["When", "Action", "Outcome", "By"]} empty="No changes recorded.">
            {history.slice(0, 15).map((h, i) => <tr key={i}><td className={td}>{fmtDateTime(h.occurred_at)}</td><td className={`${td} font-mono text-[12px]`}>{h.action}</td><td className={td}>{h.outcome.toLowerCase()}</td><td className={td}>{h.actor_name ?? "—"}</td></tr>)}
          </Table>
        </Card>
        <Card title="Secrets (environment variables)" subtitle="Values are never shown or stored in the database">
          <DL items={Object.entries(cfg.secrets).map(([k, v]) => [k, <Badge key={k} status={v ? "ACTIVE" : "PENDING"} label={yesNo(v)} />])} />
          <p className="mt-3 text-[12.5px] text-ink-2">Set these in <code>.env.local</code> (development) or the server environment, then restart the application. The Africa&apos;s Talking delivery-report URL is
            <code className="mx-1 break-all">{(cfg.appBaseUrl || "https://<server>")}/api/notifications/sms/africastalking/&lt;ZPS_SMS_CALLBACK_TOKEN&gt;</code> (at least 32 random characters).</p>
        </Card>
        <Card title="Readiness">
          {cfg.smtpProblems.length === 0 && cfg.smsProblems.length === 0 ? <Notice tone="ok">Both channels are configured.</Notice> : (
            <ul className="list-disc space-y-1 pl-5 text-[13px]">
              {cfg.smtpProblems.map((p) => <li key={p}>Email: {p}</li>)}
              {cfg.smsProblems.map((p) => <li key={p}>SMS: {p}</li>)}
            </ul>
          )}
          {cfg.sms.provider === "AFRICASTALKING" && <div className="mt-3"><Notice tone="warn" title="Coverage">Africa&apos;s Talking&apos;s published network list does not include Zambian networks. Confirm Zambian coverage with the provider before enabling SMS.</Notice></div>}
        </Card>
      </div>

      {c ? (
        <Card title="Configuration" subtitle="Platform owner only. A channel cannot be enabled while its configuration is incomplete." className="mt-4">
          <ActionForm action={saveNotificationConfigAction} className="grid gap-4 md:grid-cols-2">
            <Select label="Email channel" name="emailEnabled" defaultValue={cfg.emailEnabled ? "1" : "0"} options={[{ value: "0", label: "Disabled" }, { value: "1", label: "Enabled" }]} />
            <Select label="SMS channel" name="smsEnabled" defaultValue={cfg.smsEnabled ? "1" : "0"} options={[{ value: "0", label: "Disabled" }, { value: "1", label: "Enabled" }]} />
            <TextField label="Application base URL (for links in email)" name="appBaseUrl" defaultValue={cfg.appBaseUrl} placeholder="https://zps-oms.example" maxLength={200} />
            <TextField label="Maximum attempts per channel" name="maxAttempts" type="number" defaultValue={String(cfg.maxAttempts)} />
            <TextField label="SMTP host" name="smtpHost" defaultValue={cfg.smtp.host} maxLength={200} />
            <TextField label="SMTP port" name="smtpPort" type="number" defaultValue={String(cfg.smtp.port)} />
            <Select label="Connection security" name="smtpSecurity" defaultValue={cfg.smtp.security} options={[{ value: "STARTTLS", label: "STARTTLS (required upgrade)" }, { value: "SSL", label: "SSL / implicit TLS" }, { value: "NONE", label: "None (local test server only)" }]} />
            <TextField label="SMTP timeout (ms)" name="smtpTimeoutMs" type="number" defaultValue={String(cfg.smtp.timeoutMs)} />
            <TextField label="Sender address" name="smtpFromAddress" defaultValue={cfg.smtp.fromAddress} maxLength={160} />
            <TextField label="Sender display name" name="smtpFromName" defaultValue={cfg.smtp.fromName} maxLength={80} />
            <TextField label="Reply-to address (optional)" name="smtpReplyTo" defaultValue={cfg.smtp.replyTo} maxLength={160} />
            <Select label="SMS provider (primary)" name="smsProvider" defaultValue={cfg.sms.provider ?? ""} options={providerOptions} />
            <Select label="Fallback SMS provider" name="smsFallbackProvider" defaultValue={cfg.sms.fallback ?? ""} options={providerOptions} hint="Used only when the primary fails at account or service level (key, credits, suspension, outage)." />
            <TextField label="Smartfore API base URL" name="smartforeBaseUrl" defaultValue={cfg.sms.smartforeBaseUrl} maxLength={200} />
            <TextField label="Sender ID" name="smsSenderId" defaultValue={cfg.sms.senderId} maxLength={15} hint="Registered with the provider; at most 11 characters" />
            <TextField label="Country calling code" name="smsCountryCode" defaultValue={cfg.sms.countryCode} maxLength={4} />
            <TextField label="SMS timeout (ms)" name="smsTimeoutMs" type="number" defaultValue={String(cfg.sms.timeoutMs)} />
            <TextField label="Africa's Talking username" name="smsAtUsername" defaultValue={cfg.sms.atUsername} maxLength={80} />
            <TextField label="Daily SMS limit (account)" name="smsDailyLimit" type="number" defaultValue={String(cfg.limits.daily)} hint="Smartfore new accounts: 500 per day" />
            <TextField label="Provider requests per minute" name="smsRatePerMinute" type="number" defaultValue={String(cfg.limits.perMinute)} hint="Smartfore documents 120" />
            <TextField label="Send-status check interval (minutes)" name="smsStatusPollMinutes" type="number" defaultValue={String(cfg.limits.pollMinutes)} />
            <TextField label="Low-credit alert threshold" name="smsLowCreditThreshold" type="number" defaultValue={String(cfg.limits.lowCredit)} />
            <Select label="SMS verification codes (OTP)" name="otpEnabled" defaultValue={yes(cfg.otp.enabled)} options={statusOptions} />
            <TextField label="OTP brand name (approved)" name="otpBrand" defaultValue={cfg.otp.brand} maxLength={20} hint="2 to 20 letters, digits or spaces; the SMS reads: Your <brand> code is …" />
            <TextField label="OTP length (4 to 8 digits)" name="otpLength" type="number" defaultValue={String(cfg.otp.length)} />
            <TextField label="OTP validity (1 to 10 minutes)" name="otpExpiresMinutes" type="number" defaultValue={String(cfg.otp.expiresMinutes)} />
            <Select label="Activation: provider verified (identity, privacy, data terms)" name="activationProviderVerified" defaultValue={yes(cfg.activation["sms.activation.provider_verified"])} options={[{ value: "0", label: "Not yet" }, { value: "1", label: "Verified" }]} />
            <Select label="Activation: institutional sender ID approved" name="activationSenderApproved" defaultValue={yes(cfg.activation["sms.activation.sender_approved"])} options={[{ value: "0", label: "Not yet" }, { value: "1", label: "Approved" }]} />
            <Select label="Activation: Service authority and data protection confirmed" name="activationInstitutionalApproval" defaultValue={yes(cfg.activation["sms.activation.institutional_approval"])} options={[{ value: "0", label: "Not yet" }, { value: "1", label: "Confirmed" }]} />
            <div className="md:col-span-2"><Submit>Save configuration</Submit></div>
          </ActionForm>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            <ActionForm action={testSmtpAction}><p className="text-sm font-semibold">SMTP connection</p><Submit variant="secondary">Test connection</Submit></ActionForm>
            <ActionForm action={sendTestAction}><Hidden name="channel" value="EMAIL" /><TextField label="Send a test email to" name="address" type="email" maxLength={160} /><Submit variant="secondary">Send test email</Submit></ActionForm>
            <ActionForm action={sendTestAction}><Hidden name="channel" value="SMS" /><TextField label="Send a test SMS to" name="address" maxLength={20} /><Submit variant="secondary">Send test SMS</Submit></ActionForm>
          </div>
        </Card>
      ) : <div className="mt-4"><Notice>Configuration is reserved to the platform owner. You can monitor deliveries below.</Notice></div>}

      <Card title="Template library" subtitle="Rendered with sample values. Email and SMS never carry report or assignment content." className="mt-4">
        <details>
          <summary className="cursor-pointer text-sm font-semibold">Show {Object.keys(TEMPLATES).length} templates</summary>
          <p className="my-2 text-[12.5px] text-ink-2">The platform owner may override a subject and SMS text without code changes. Placeholders: {OVERRIDE_PLACEHOLDERS.map((p) => `{${p}}`).join(", ")}. Texts are screened: no credentials, operational or restricted content. Empty both fields to restore the default.</p>
          <Table caption="Notification templates" head={["Code", "Subject", "SMS text", ""]}>
            {Object.keys(TEMPLATES).map((code) => {
              const r = render(code, { reference: "REF-2026-000001", reportingDate: "2026-11-29", senderDesignation: "Sender office", recipientDesignation: "Recipient office", note: "sample note" }, "/app", cfg.appBaseUrl);
              const o = overrides[code];
              return (
                <tr key={code}>
                  <td className={`${td} font-mono text-[12px]`}>{code}{o && <span className="block text-[11px] font-sans font-semibold text-zp-blue">overridden</span>}</td>
                  <td className={td}>{o?.subject ?? r.subject}</td><td className={`${td} text-[12.5px]`}>{o?.sms_text ?? r.sms}</td>
                  <td className={td}>{c && (
                    <details><summary className="cursor-pointer text-[12px] text-zp-blue">Edit</summary>
                      <ActionForm action={saveTemplateAction} className="mt-2 w-72 space-y-2"><Hidden name="code" value={code} />
                        <TextField label="Subject" name="subject" defaultValue={o?.subject ?? ""} maxLength={200} />
                        <TextField label="SMS text" name="smsText" defaultValue={o?.sms_text ?? ""} maxLength={320} />
                        <Submit variant="secondary">Save</Submit>
                      </ActionForm>
                    </details>
                  )}</td>
                </tr>
              );
            })}
          </Table>
        </details>
      </Card>

      <Card title="Delivery log" subtitle="Latest 300 deliveries. Addresses are masked; message texts are not shown." className="mt-4">
        <form className="mb-3 flex flex-wrap gap-2 text-sm" method="get">
          <select name="channel" defaultValue={sp.channel ?? ""} className="rounded border border-line-2 px-2 py-1" aria-label="Channel"><option value="">All channels</option><option value="EMAIL">Email</option><option value="SMS">SMS</option></select>
          <select name="status" defaultValue={sp.status ?? ""} className="rounded border border-line-2 px-2 py-1" aria-label="Status"><option value="">All statuses</option>{Object.entries(DELIVERY_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <button className="rounded border border-line-2 px-3 py-1 font-semibold">Filter</button>
        </form>
        <Table caption="Notification deliveries" head={["Created", "Notice", "Recipient", "Channel", "Status", "Attempts", "Detail", ""]} empty="No deliveries yet.">
          {log.rows.map((r) => (
            <tr key={r.id}>
              <td className={td}>{fmtDateTime(r.created_at)}</td>
              <td className={td}>{r.subject}<span className="block text-[11px] text-muted">{r.template_code}</span></td>
              <td className={td}>{r.recipient ?? "—"}<span className="block text-[11px] text-muted">{r.address_hint ?? "no address"}</span></td>
              <td className={td}>{r.channel === "SMS" ? "SMS" : "Email"}{r.provider ? <span className="block text-[11px] text-muted">{r.provider}</span> : null}</td>
              <td className={td}><Badge status={r.status === "DELIVERED" || r.status === "PROVIDER_ACCEPTED" ? "ACTIVE" : r.status === "PERMANENTLY_FAILED" || r.status === "FAILED" ? "REJECTED" : "PENDING"} label={DELIVERY_STATUS[r.status] ?? r.status} /></td>
              <td className={td}>{r.attempts}</td>
              <td className={`${td} max-w-[280px] text-[12px]`}>{r.last_error ?? (r.delivered_at ? `Delivered ${fmtDateTime(r.delivered_at)}` : r.submitted_at ? `Accepted ${fmtDateTime(r.submitted_at)}` : "—")}</td>
              <td className={td}>{c && r.status === "PERMANENTLY_FAILED" && <ActionForm action={requeueDeliveryAction}><Hidden name="id" value={r.id} /><Submit variant="secondary">Requeue</Submit></ActionForm>}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
