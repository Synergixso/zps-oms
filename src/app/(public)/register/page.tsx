/**
 * Officer self-registration (DEC-112): a serving officer requests an individual ZPS-OMS account. The request is
 * verified and approved by an authorised officer before any account exists; sign-in stays Service Number + password.
 */
import Link from "next/link";
import { redirect } from "next/navigation";
import { getActor } from "@/server/auth/session";
import { getDb, one } from "@/server/db/connection";
import { registrationCatalogue } from "@/server/domain/registration";
import { submitRegistrationAction } from "@/server/actions/registration";
import { identifierHint } from "@/server/lib/identifiers";
import { RegistrationForm } from "@/components/registration-form";
import { Crest } from "@/components/ui";

export const metadata = { title: "Officer Registration" };
export const dynamic = "force-dynamic";

export default async function RegisterPage() {
  if (await getActor()) redirect("/app/profile");
  const db = getDb();
  const open = (await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = 'registration.enabled'"))?.value === "1";
  const catalogue = open ? await registrationCatalogue(db) : null;
  return (
    <section className="bg-slate-50 px-4 py-10 md:py-14">
      <div className="mx-auto max-w-[760px]">
        <div className="text-center">
          <Crest className="mx-auto h-[80px] w-[138px]" />
          <p className="mt-3 text-[20px] font-extrabold tracking-wide text-[#0d2149]">ZAMBIA POLICE SERVICE</p>
          <h1 className="mt-1 text-[26px] font-bold text-[#0d2149]">Officer Registration</h1>
          <p className="mx-auto mt-2 max-w-[600px] text-[14px] leading-relaxed text-ink-2">
            For serving officers who need an individual ZPS-OMS account. Your details are checked against Service records and approved by an authorised officer
            before the account is activated. Access to modules is then granted separately according to your duties. Shared accounts are not permitted.
          </p>
        </div>
        <div className="mt-6 rounded-2xl border border-line-2 bg-white p-5 shadow-sm sm:p-8">
          {catalogue ? (
            <>
              <ol className="mb-5 grid gap-2 text-[12.5px] text-ink-2 sm:grid-cols-3">
                <li className="rounded border border-line-2 px-3 py-2"><strong className="text-ink">1. Submit</strong> your service details and choose a password.</li>
                <li className="rounded border border-line-2 px-3 py-2"><strong className="text-ink">2. Verify</strong> your cellphone with an SMS code, if requested.</li>
                <li className="rounded border border-line-2 px-3 py-2"><strong className="text-ink">3. Approval</strong> by an authorised officer; then sign in with your Service Number.</li>
              </ol>
              <RegistrationForm catalogue={catalogue} action={submitRegistrationAction} serviceNumberHint={identifierHint("serviceNumber")} employeeNumberHint={`${identifierHint("employeeNumber")} Different from your Service Number.`} />
            </>
          ) : (
            <p className="text-sm text-ink">Officer registration is not open at present. Contact your personnel office or ICT support.</p>
          )}
        </div>
        <p className="mt-4 text-center text-[13.5px] text-ink-2">
          Already registered? <Link href="/login" className="font-semibold text-zp-blue hover:underline">Sign in</Link> ·{" "}
          <Link href="/register/status" className="font-semibold text-zp-blue hover:underline">Check registration status</Link>
        </p>
      </div>
    </section>
  );
}
