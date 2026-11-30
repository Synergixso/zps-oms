/**
 * Officers' profile correction requests (DEC-112): an officer asks for a verified detail to be corrected; personnel
 * administration of the home unit (`personnel.edit`) makes the change through the register and records the outcome.
 */
import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { getDb } from "@/server/db/connection";
import { hasPermission } from "@/server/domain/policy";
import { CORRECTION_FIELDS, listCorrections } from "@/server/domain/registration";
import { decideCorrectionAction } from "@/server/actions/registration";
import { AccessDenied, Card, PageHeader, Table, td, fmtDateTime } from "@/components/ui";
import { ActionForm, Hidden, Submit, TextField } from "@/components/forms";

export const metadata = { title: "Profile correction requests" };
export const dynamic = "force-dynamic";

export default async function Corrections() {
  const actor = await requireActor();
  if (!hasPermission(actor, "personnel.edit")) return <AccessDenied what="Profile correction requests" />;
  const rows = await listCorrections(getDb(), actor);
  return (
    <>
      <PageHeader eyebrow="Personnel" title="Profile correction requests" description="Officers in your scope asking for a verified detail to be corrected. Make the change through the personnel register, then record the outcome here." />
      <Card>
        <Table caption="Open profile correction requests" head={["Officer", "Detail", "Requested", "Reason", "Requested on", "Decision"]} empty="No open requests.">
          {rows.map((c) => (
            <tr key={c.id}>
              <td className={td}><Link className="text-zp-blue hover:underline" href={`/app/personnel/${c.personnel_id}`}>{c.officer}</Link><span className="block font-mono text-[11px] text-muted">{c.service_number}</span></td>
              <td className={td}>{CORRECTION_FIELDS[c.field as keyof typeof CORRECTION_FIELDS] ?? c.field}</td>
              <td className={td}>{c.requested_value}</td><td className={`${td} max-w-[260px]`}>{c.reason}</td><td className={td}>{fmtDateTime(c.created_at)}</td>
              <td className={`${td} min-w-[220px]`}>
                <ActionForm action={decideCorrectionAction} className="space-y-2"><Hidden name="id" value={c.id} />
                  <TextField label="What was done" name="note" required maxLength={500} />
                  <div className="flex gap-2"><Submit name="decision" value="RESOLVED">Resolved</Submit><Submit variant="secondary" name="decision" value="DECLINED">Decline</Submit></div>
                </ActionForm>
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
