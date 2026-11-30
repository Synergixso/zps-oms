/**
 * Controlled administrative bulk SMS (DEC-110): compose → preview (recipients, parts, credit estimate) → confirm the
 * exact recipient count → submit; campaign and batch status. Approved purposes only; officers within scope only.
 */
import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { loadOr404, pageAllowed } from "@/server/auth/guard";
import { getDb } from "@/server/db/connection";
import { scopedUnits } from "@/server/domain/lookup";
import { BULK_PURPOSES, campaignDetail, listCampaigns, previewBulk } from "@/server/domain/bulk-sms";
import { cancelBatchAction, sendBulkAction } from "@/server/actions/bulk-sms";
import { AccessDenied, Card, DL, Notice, PageHeader, Stat, Table, td, fmtDateTime } from "@/components/ui";
import { ActionForm, Hidden, Submit } from "@/components/forms";

export const metadata = { title: "Bulk SMS" };
export const dynamic = "force-dynamic";

export default async function BulkSms({ searchParams }: { searchParams: Promise<{ unitId?: string; purpose?: string; message?: string; campaign?: string }> }) {
  const actor = await requireActor();
  if (!(await pageAllowed(actor, "comms.bulk.send"))) return <AccessDenied what="bulk SMS" />;
  const db = getDb();
  const sp = await searchParams;
  const units = await scopedUnits(db, actor, "comms.bulk.send");
  let preview: Awaited<ReturnType<typeof previewBulk>> | null = null;
  let previewError: string | null = null;
  if (sp.unitId && sp.purpose && sp.message) {
    try { preview = await previewBulk(db, actor, { unitId: sp.unitId, purpose: sp.purpose as "ADMIN_NOTICE", message: sp.message }); }
    catch (e) { previewError = e instanceof Error ? e.message : "The preview failed."; }
  }
  const campaigns = await listCampaigns(db, actor);
  const detail = sp.campaign ? await loadOr404(() => campaignDetail(db, actor, sp.campaign!)) : null;
  return (
    <>
      <PageHeader eyebrow="Communications" title="Bulk SMS" description="Administrative notices to officers within your scope: meetings, training administration, service notices. Never promotional, operational, intelligence or personal content." />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="1. Compose" subtitle="The message is prefixed with “ZPS-OMS:”. At most 300 characters; links are not allowed.">
          <form method="get" className="space-y-3 text-sm">
            <label className="block"><span className="font-semibold">Organisational scope</span>
              <select name="unitId" required defaultValue={sp.unitId ?? ""} className="mt-1 w-full rounded border border-line-2 px-2 py-1.5">
                <option value="" disabled>Select a unit</option>
                {units.map((u) => <option key={u.id} value={u.id}>{" ".repeat(u.depth * 2)}{u.name}</option>)}
              </select></label>
            <label className="block"><span className="font-semibold">Purpose</span>
              <select name="purpose" required defaultValue={sp.purpose ?? "ADMIN_NOTICE"} className="mt-1 w-full rounded border border-line-2 px-2 py-1.5">
                {Object.entries(BULK_PURPOSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select></label>
            <label className="block"><span className="font-semibold">Message</span>
              <textarea name="message" required maxLength={311} rows={4} defaultValue={sp.message ?? ""} className="mt-1 w-full rounded border border-line-2 px-2 py-1.5" /></label>
            <button className="rounded-md border border-line-2 px-3.5 py-2 font-semibold">Preview</button>
          </form>
        </Card>
        <Card title="2. Preview and confirm">
          {previewError && <Notice tone="err">{previewError}</Notice>}
          {!preview && !previewError && <p className="text-sm text-muted">Compose a message and press Preview.</p>}
          {preview && (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="Recipients" value={preview.recipients} /><Stat label="Without a valid number" value={preview.withoutPhone} />
                <Stat label="SMS parts each" value={preview.parts} /><Stat label="Credit estimate" value={preview.creditEstimate} />
              </div>
              <p className="mt-3 rounded border border-line bg-slate-50 p-3 font-mono text-[12.5px]">{preview.text}</p>
              <p className="mt-2 text-[12.5px] text-ink-2">Scope: {preview.unit} · {preview.batches} provider request(s) of at most 1,000 numbers.</p>
              <ActionForm action={sendBulkAction} className="mt-3 space-y-2">
                <Hidden name="unitId" value={sp.unitId!} /><Hidden name="purpose" value={sp.purpose!} /><Hidden name="message" value={sp.message!} />
                <Hidden name="confirmRecipients" value={String(preview.recipients)} />
                <Submit confirm={`Send this SMS to ${preview.recipients} officer(s)? This cannot be undone.`}>Send to {preview.recipients} recipient(s)</Submit>
              </ActionForm>
            </>
          )}
        </Card>
      </div>
      {detail && (
        <Card title={`Campaign ${detail.campaign.reference}`} subtitle="The provider reports network acceptance only; handset delivery receipts are not available" className="mt-4">
          <DL items={[["Status", detail.campaign.status.toLowerCase()], ["Recipients", String(detail.campaign.recipients)], ["Accepted / skipped", `${detail.campaign.accepted} / ${detail.campaign.skipped}`], ["Credits used", String(detail.campaign.credits_used)], ["Message", detail.campaign.message]]} />
          <Table caption="Batches" head={["Batch", "Numbers", "Provider send id", "Accepted", "Sent (network)", "Failed", "Status", ""]}>
            {detail.batches.map((b) => (
              <tr key={b.id}>
                <td className={td}>{b.seq}</td><td className={td}>{b.numbers}</td><td className={`${td} font-mono`}>{b.provider_send_id ?? "—"}</td><td className={td}>{b.accepted}</td>
                <td className={td}>{b.sent ?? "—"}</td><td className={td}>{b.failed ?? "—"}</td><td className={td}>{b.error ?? b.provider_status ?? "—"}{b.last_checked_at && <span className="block text-[11px] text-muted">checked {fmtDateTime(b.last_checked_at)}</span>}</td>
                <td className={td}>{b.provider_send_id && b.provider_status !== "done" && b.provider_status !== "cancelled" && <ActionForm action={cancelBatchAction}><Hidden name="batchId" value={b.id} /><Submit variant="secondary">Cancel</Submit></ActionForm>}</td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      <Card title="Campaigns" className="mt-4">
        <Table caption="Bulk SMS campaigns" head={["Reference", "Scope", "Purpose", "Recipients", "Accepted", "Status", "Sent by", "When"]} empty="No campaigns yet.">
          {campaigns.map((c) => (
            <tr key={c.id}>
              <td className={td}><Link className="font-mono text-zp-blue hover:underline" href={`/app/communications/bulk?campaign=${c.id}`}>{c.reference}</Link></td>
              <td className={td}>{c.unit}</td><td className={td}>{BULK_PURPOSES[c.purpose as keyof typeof BULK_PURPOSES] ?? c.purpose}</td><td className={td}>{c.recipients}</td><td className={td}>{c.accepted}</td>
              <td className={td}>{c.status.toLowerCase()}</td><td className={td}>{c.creator}</td><td className={td}>{fmtDateTime(c.created_at)}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
