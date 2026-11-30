/**
 * Registration status for the applicant (DEC-112): reference, status and next step only, reached with the status
 * token in the applicant's cookie. Nothing from the personnel register is shown here.
 */
import Link from "next/link";
import { cookies } from "next/headers";
import { getDb } from "@/server/db/connection";
import { REGISTRATION_COOKIE, registrationStatus } from "@/server/domain/registration";
import { requestRegistrationCodeAction, verifyRegistrationCodeAction } from "@/server/actions/registration";
import { ActionForm, Submit, TextField } from "@/components/forms";
import { Crest, fmtDateTime } from "@/components/ui";

export const metadata = { title: "Registration status" };
export const dynamic = "force-dynamic";

const NEXT: Record<string, string> = {
  PENDING_VERIFICATION: "Verify your phone number below. Your registration goes to the System Administrators once the number is confirmed.",
  PENDING_APPROVAL: "A System Administrator will verify your identity, rank, posting and position. Your account stays inactive until it is approved and activated.",
  APPROVED: "Your identity has been verified. A System Administrator will activate your account shortly.",
  ACTIVATED: "Your account is active. Sign in with your Service Number and the password you chose. System roles are granted separately according to your duties.",
  REJECTED: "Your registration was not approved. If you believe this is wrong, contact your System Administrator; you may register again with corrected details.",
  WITHDRAWN: "This registration was withdrawn.",
};

export default async function RegistrationStatusPage() {
  const token = (await cookies()).get(REGISTRATION_COOKIE)?.value ?? "";
  const s = token ? await registrationStatus(getDb(), token) : null;
  return (
    <section className="bg-slate-50 px-4 py-10 md:py-14">
      <div className="mx-auto max-w-[600px]">
        <div className="text-center">
          <Crest className="mx-auto h-[70px] w-[120px]" />
          <h1 className="mt-3 text-[24px] font-bold text-[#0d2149]">Registration status</h1>
        </div>
        <div className="mt-6 rounded-2xl border border-line-2 bg-white p-5 shadow-sm sm:p-8">
          {!s ? (
            <p className="text-sm text-ink">No registration is linked to this browser. Status is shown on the device used to register. <Link href="/register" className="font-semibold text-zp-blue hover:underline">Register</Link> or contact your System Administrator with your registration reference.</p>
          ) : (
            <>
              <div role="status" className="rounded-lg border border-ok/30 bg-ok-bg px-4 py-3 text-sm text-ok">Your registration has been received.</div>
              <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="font-semibold text-ink-2">Reference</dt><dd className="font-mono text-ink">{s.reference}</dd>
                <dt className="font-semibold text-ink-2">Status</dt><dd className="text-ink">{s.label}</dd>
                <dt className="font-semibold text-ink-2">Submitted</dt><dd className="text-ink">{fmtDateTime(s.submittedAt)}</dd>
                <dt className="font-semibold text-ink-2">Phone</dt><dd className="text-ink">{s.phoneHint} · {s.phoneVerified ? "verified" : "not verified by SMS code"}</dd>
                {s.reason && <><dt className="font-semibold text-ink-2">Reason</dt><dd className="text-ink">{s.reason}</dd></>}
              </dl>
              <p className="mt-4 text-[13.5px] leading-relaxed text-ink">{NEXT[s.status]}</p>
              {s.status === "PENDING_VERIFICATION" && (
                <div className="mt-4 space-y-3 rounded-lg border border-line-2 p-4">
                  {!s.otp ? <p className="text-sm text-ink-2">SMS codes are not available at the moment. Try again later or contact your System Administrator.</p> : (
                    <>
                      <ActionForm action={requestRegistrationCodeAction}><Submit variant="secondary">Send a code to {s.phoneHint}</Submit></ActionForm>
                      <ActionForm action={verifyRegistrationCodeAction} className="flex flex-wrap items-end gap-2">
                        <div className="w-40"><TextField label="Code" name="code" required maxLength={8} /></div>
                        <Submit>Verify</Submit>
                      </ActionForm>
                    </>
                  )}
                </div>
              )}
              {s.status === "ACTIVATED" && <p className="mt-4"><Link href="/login" className="font-semibold text-zp-blue hover:underline">Go to sign in</Link></p>}
              <p className="mt-4 text-[12px] text-muted">Keep the reference. ZPS-OMS staff will never ask for your password or an SMS code.</p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
