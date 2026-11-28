import { requireActor } from "@/server/auth/session";
import { getDb } from "@/server/db/connection";
import { keepsRecruitRegister, listRecruits, RECRUIT_STATUS, trainingSchools } from "@/server/domain/recruits";
import { recruitStatusAction, registerRecruitAction } from "@/server/actions/portfolios";
import { AccessDenied, Badge, Card, Notice, PageHeader, Table, td } from "@/components/ui";
import { ActionForm, Hidden, Select, Submit, TextField } from "@/components/forms";
import { Done } from "../command/shared";

export const metadata = { title: "Recruits register" };

/** Training Wing recruits register (DEC-091). Recruits are trainees: no office, no personnel record, no account. */
export default async function RecruitsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireActor();
  const db = getDb();
  if (!await keepsRecruitRegister(db, actor)) return <AccessDenied what="the recruits register" />;
  const sp = await searchParams;
  const [rows, schools] = await Promise.all([listRecruits(db, actor), trainingSchools(db)]);
  return (
    <>
      <PageHeader eyebrow="DIG Administration — Training Wing" title="Recruits register"
        description="Recruits under training at the Training Schools. A recruit is not a serving officer: recruits hold no office, have no personnel record and are never given system accounts." />
      <Done message={sp.done} />
      <div className="mb-4"><Notice tone="info">Administrative details only: name, intake, school and status. Synthetic data in development.</Notice></div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={`Recruits (${rows.length})`} bodyClass="p-0" className="lg:col-span-2">
          <Table head={["Reference", "Name", "Intake", "School", "Status", ""]} caption="Recruits" empty="No recruits are registered.">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className={`${td} font-mono text-xs`}>{r.reference}</td><td className={td}>{r.surname}, {r.first_names}</td>
                <td className={`${td} text-ink-2`}>{r.intake}</td><td className={`${td} text-ink-2`}>{r.school}</td>
                <td className={td}><Badge status={r.status} label={RECRUIT_STATUS[r.status]} /></td>
                <td className={td}>{r.status === "IN_TRAINING" && (
                  <ActionForm action={recruitStatusAction}><Hidden name="id" value={r.id} /><Hidden name="status" value="PASSED_OUT" /><Submit>Record passed out</Submit></ActionForm>
                )}</td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Register a recruit">
          <ActionForm action={registerRecruitAction} resetOnSuccess>
            <TextField label="Surname" name="surname" required maxLength={60} />
            <TextField label="First names" name="firstNames" required maxLength={80} hint="Development: begin with 'Demo'." />
            <TextField label="Intake" name="intake" required maxLength={30} defaultValue="SYN-INTAKE-2026-1" />
            <Select label="Training School" name="trainingUnitId" required options={schools.map((s) => ({ value: s.id, label: s.name }))} />
            <Submit>Register recruit</Submit>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
