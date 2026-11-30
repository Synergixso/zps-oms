/**
 * Create Officer Account (DEC-113): a System Administrator registers an officer directly — senior officers, officers
 * who cannot use the portal or need assistance. Superadmin and System Administrators only (`account.create`).
 */
import Link from "next/link";
import { requireActor } from "@/server/auth/session";
import { getDb } from "@/server/db/connection";
import { hasPermission } from "@/server/domain/policy";
import { CREATE, VERIFICATION_METHODS, registrationCatalogue } from "@/server/domain/registration";
import { createOfficerAccountAction } from "@/server/actions/registration";
import { AdminOfficerForm } from "@/components/registration-form";
import { AccessDenied, Card, Notice, PageHeader } from "@/components/ui";

export const metadata = { title: "Create Officer Account" };
export const dynamic = "force-dynamic";

export default async function CreateOfficerAccount() {
  const actor = await requireActor();
  if (!hasPermission(actor, CREATE)) return <AccessDenied what="Create Officer Account (Superadmin and System Administrators only)" />;
  const catalogue = await registrationCatalogue(getDb());
  return (
    <>
      <PageHeader eyebrow="Account management" title="Create Officer Account"
        description="Register an officer directly: senior and superior officers, officers who cannot use the registration portal, and officers who need assistance. No self-registration is needed."
        actions={<Link href="/app/admin/registrations" className="text-sm text-zp-blue hover:underline">← Registrations</Link>} />
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Officer details" className="xl:col-span-2">
          <AdminOfficerForm catalogue={catalogue} action={createOfficerAccountAction} methods={VERIFICATION_METHODS} />
        </Card>
        <Card title="How it works">
          <ul className="list-disc space-y-2 pl-5 text-[13px] text-ink">
            <li>The same checks as self-registration apply: formats, duplicate Service and Employee Numbers, the Division and Station from the official structure, and the personnel register.</li>
            <li>You record how you verified the officer&apos;s identity. The account is approved and activated in one step and recorded as created by you.</li>
            <li>A one-time temporary password is shown once. Give it to the officer through the approved channel; it must be changed at first sign-in. It is never stored in plain text or shown again.</li>
            <li>The requested role is not granted automatically. Roles are granted through Users &amp; access by an administrator who did not create the account (four-eyes).</li>
          </ul>
          <div className="mt-3"><Notice tone="info">The officer is not recorded as having accepted the Terms of Use: your acknowledgement is recorded instead.</Notice></div>
        </Card>
      </div>
    </>
  );
}
