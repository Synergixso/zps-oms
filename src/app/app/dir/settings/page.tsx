/**
 * Daily Incident Report configuration (DEC-108): the deadline and reminder settings (platform owner, recording the
 * Service's decision) and the receiving office per unit for officers who hold no office (command structure
 * administration, `command.structure.manage`).
 */
import { requireActor } from "@/server/auth/session";
import { getDb, all } from "@/server/db/connection";
import { hasPermission } from "@/server/domain/policy";
import { canConfigureDir, dirSettings } from "@/server/domain/daily-reports";
import { saveDirSettingsAction, setReceivingOfficeAction } from "@/server/actions/daily-reports";
import { AccessDenied, Card, Notice, PageHeader, Table, td, fmtDateTime } from "@/components/ui";
import { ActionForm, Hidden, Select, Submit, TextField } from "@/components/forms";
import { CLASSIFICATION, CLASSIFICATIONS } from "@/server/domain/dir-delivery";

export const metadata = { title: "Daily Incident Report settings" };
export const dynamic = "force-dynamic";

export default async function DirSettings() {
  const actor = await requireActor();
  const settings = canConfigureDir(actor);
  const receivers = hasPermission(actor, "command.structure.manage");
  if (!settings && !receivers) return <AccessDenied what="Daily Incident Report settings" />;
  const db = getDb();
  const s = await dirSettings(db);
  const current = await all<{ org_unit_id: string; unit: string; title: string; note: string | null; configured_at: string }>(db,
    "SELECT r.org_unit_id, o.name AS unit, p.title, r.note, r.configured_at FROM dir_receivers r JOIN org_units o ON o.id = r.org_unit_id JOIN command_positions p ON p.id = r.position_id ORDER BY o.name");
  const units = receivers ? await all<{ id: string; name: string }>(db, "SELECT id, name FROM org_units WHERE status = 'ACTIVE' ORDER BY name LIMIT 1000") : [];
  const offices = receivers ? await all<{ id: string; title: string }>(db, "SELECT id, title FROM command_positions WHERE status = 'ACTIVE' ORDER BY title LIMIT 1000") : [];
  return (
    <>
      <PageHeader eyebrow="Daily reporting" title="Daily Incident Report settings" />
      {settings && (
        <Card title="Deadline and reminders" subtitle="Africa/Lusaka time. Leave the deadline empty until the Service confirms the official submission time.">
          {!s.deadline && <div className="mb-3"><Notice tone="info">No deadline is configured: no deadline reminders are sent.</Notice></div>}
          <ActionForm action={saveDirSettingsAction} className="grid gap-4 md:grid-cols-3">
            <TextField label="Daily deadline (HH:MM)" name="deadline" defaultValue={s.deadline} placeholder="e.g. 08:00" maxLength={5} />
            <TextField label="Remind officers (minutes before)" name="reminderMinutesBefore" type="number" defaultValue={String(s.reminderMinutesBefore)} />
            <TextField label="Alert receiving offices (minutes after)" name="supervisorAlertMinutesAfter" type="number" defaultValue={String(s.supervisorAlertMinutesAfter)} />
            <TextField label="Acknowledgement reminder (hours)" name="ackReminderHours" type="number" defaultValue={String(s.ackReminderHours)} />
            <TextField label="Late submission allowed (days)" name="backdateDays" type="number" defaultValue={String(s.backdateDays)} />
            <fieldset className="md:col-span-3 rounded border border-line-2 p-3">
              <legend className="px-1 text-[13px] font-bold">Full-content delivery by email and SMS (classification policy)</legend>
              <Hidden name="policyForm" value="1" />
              <p className="mb-2 text-[12px] text-ink-2">The complete report always reaches the receiving office in ZPS-OMS. Tick the external channels each classification may also use: the text then passes through the mail server or the SMS provider, outside ZPS-OMS. A channel not ticked is recorded as withheld, never replaced by a shorter notice. The classification labels and this policy are pending confirmation by the Service.</p>
              <div className="grid gap-2 sm:grid-cols-3">
                {CLASSIFICATIONS.map((c) => (
                  <div key={c} className="rounded border border-line-2 p-2 text-sm">
                    <div className="font-semibold">{CLASSIFICATION[c]}</div>
                    {(["EMAIL", "SMS"] as const).map((ch) => <label key={ch} className="mt-1 flex items-center gap-2"><input type="checkbox" name={`policy_${c}`} value={ch} defaultChecked={s.policy[c].includes(ch)} /> {ch === "SMS" ? "SMS (Smartfore)" : "Email"}</label>)}
                  </div>
                ))}
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <TextField label="Largest DIR SMS, in parts (0 = no limit)" name="smsMaxParts" type="number" defaultValue={String(s.smsMaxParts)} hint="A longer report is withheld from SMS (and still sent by email where permitted), never shortened." />
                <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="smsRequireVerifiedPhone" value="1" defaultChecked={s.smsRequireVerifiedPhone} /> Send DIR SMS only to mobile numbers verified by OTP</label>
              </div>
            </fieldset>
            <div className="md:col-span-3"><Submit>Save settings</Submit></div>
          </ActionForm>
        </Card>
      )}
      <Card title="Receiving offices for officers without an office" subtitle="Without a configured office, reports go to the head office of the officer's nearest unit." className="mt-4">
        <Table caption="Configured receiving offices" head={["Unit", "Receiving office", "Note", "Configured"]} empty="None configured.">
          {current.map((c) => <tr key={c.org_unit_id}><td className={td}>{c.unit}</td><td className={td}>{c.title}</td><td className={td}>{c.note ?? "—"}</td><td className={td}>{fmtDateTime(c.configured_at)}</td></tr>)}
        </Table>
        {receivers && (
          <ActionForm action={setReceivingOfficeAction} className="mt-4 grid gap-3 md:grid-cols-3">
            <Select label="Unit" name="unitId" required options={units.map((u) => ({ value: u.id, label: u.name }))} />
            <Select label="Receiving office (empty: remove)" name="positionId" options={[{ value: "", label: "— Remove the configured office —" }, ...offices.map((o) => ({ value: o.id, label: o.title }))]} />
            <TextField label="Note" name="note" maxLength={300} />
            <div className="md:col-span-3"><Submit variant="secondary">Save receiving office</Submit></div>
          </ActionForm>
        )}
      </Card>
    </>
  );
}
