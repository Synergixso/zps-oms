/**
 * Technical appointments (DEC-094): the Technical Services posts and who holds them. A national platform administrator
 * (grant.assign at HQ) records and ends appointments; a post grants nothing by itself — access comes only from the
 * officer's technical role and scope, and technical officers keep their substantive rank and posting.
 */
import { requireActor } from "@/server/auth/session";
import { getDb } from "@/server/db/connection";
import { hasPermission } from "@/server/domain/policy";
import { TECH_LEVEL, technicalAppointments } from "@/server/domain/technical";
import { appointTechnicalAction, endTechnicalAction } from "@/server/actions/technical";
import { AccessDenied, Card, Notice, PageHeader, Table, td, fmtDate } from "@/components/ui";
import { ActionForm, Hidden, Select, Submit, TextField } from "@/components/forms";

export const metadata = { title: "Technical appointments" };
export const dynamic = "force-dynamic";

export default async function TechnicalAppointments() {
  const actor = await requireActor();
  if (!hasPermission(actor, "grant.assign")) return <AccessDenied what="Technical appointments (national platform administration)" />;
  const reg = await technicalAppointments(getDb(), actor);
  return (
    <>
      <PageHeader eyebrow="Accounts and access" title="Technical appointments"
        description="Technical Services posts and their holders. Technical officers are serving Police officers: the post is an appointment, never a rank, and grants no access by itself." />
      <Notice tone="info">Post titles are a functional model pending institutional confirmation (#19). An officer can hold a post only if all of their roles are technical administration roles covering the post&apos;s unit.</Notice>
      <Card title="Posts and holders" className="mt-4">
        <Table caption="Technical posts" head={["Post", "Unit", "Level", "Holders", ""]} empty="No technical posts.">
          {reg.posts.map((p) => (
            <tr key={p.id}>
              <td className={td}>{p.title}{p.confirmation !== "CONFIRMED" && <span className="block text-[11px] text-muted">Pending confirmation</span>}</td>
              <td className={td}>{p.unit}</td><td className={td}>{TECH_LEVEL[p.level]}</td>
              <td className={`${td} min-w-[220px]`}>
                {p.holders.length === 0 ? <span className="text-muted">Vacant</span> : p.holders.map((h) => (
                  <div key={h.holderId} className="mb-2">
                    <span className="font-semibold">{h.name}</span><span className="block text-[11px] text-muted">From {fmtDate(h.validFrom)} · {h.authorisingRef}</span>
                    <ActionForm action={endTechnicalAction} className="mt-1 flex flex-wrap items-end gap-2">
                      <Hidden name="holderId" value={h.holderId} />
                      <div className="w-48"><TextField label="Reason for ending" name="reason" required maxLength={200} /></div>
                      <Submit variant="secondary">End appointment</Submit>
                    </ActionForm>
                  </div>
                ))}
              </td>
              <td className={`${td} min-w-[260px]`}>
                <ActionForm action={appointTechnicalAction} className="space-y-2">
                  <Hidden name="postId" value={p.id} />
                  <Select label="Officer" name="userId" required placeholder="Select a technical officer" options={reg.candidates.map((c) => ({ value: c.userId, label: `${c.name} (${c.roles.join(", ")})` }))} />
                  <TextField label="Authorising reference" name="authorisingRef" required maxLength={60} />
                  <Submit variant="secondary">Record appointment</Submit>
                </ActionForm>
              </td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
