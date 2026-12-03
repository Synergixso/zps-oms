/**
 * Officer self-registration (DEC-112, DEC-113): "Create ZPS-OMS Account". The request is verified, approved and
 * activated by the Superadmin or a System Administrator before any account exists; sign-in stays Service Number +
 * password. Layout follows the approved reference: hero with officers in the official uniform on the left, the
 * registration card on the right, four feature blocks below; stacked on small screens.
 */
import Link from "next/link";
import { redirect } from "next/navigation";
import { getActor } from "@/server/auth/session";
import { getDb, one } from "@/server/db/connection";
import { registrationCatalogue } from "@/server/domain/registration";
import { submitRegistrationAction } from "@/server/actions/registration";
import { RegistrationForm } from "@/components/registration-form";
import { Crest } from "@/components/ui";
import { Icon } from "@/components/icons";
import type { IconName } from "@/lib/nav";
import { unindexedPageMetadata } from "@/server/lib/seo-metadata";

export const metadata = unindexedPageMetadata("Create ZPS-OMS Account", "Request a ZPS-OMS account. Registrations are verified against Service records before activation.");
export const dynamic = "force-dynamic";

const FEATURES: Array<[IconName, string, string]> = [
  ["shieldCheck", "Secure Registration", "Verified Zambia Police Service personnel only"],
  ["layers", "Role-Based Access", "Access configured to your rank, position and station"],
  ["monitorNet", "Operational Access", "Manage operations, requests and resources efficiently"],
  ["lock", "Data Security", "Your information is protected and handled in line with Zambia Police Service policies"],
];

export default async function RegisterPage() {
  if (await getActor()) redirect("/app/profile");
  const db = getDb();
  const open = (await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = 'registration.enabled'"))?.value === "1";
  const catalogue = open ? await registrationCatalogue(db) : null;
  return (
    <>
      <section className="relative isolate overflow-hidden bg-[#0b2a6b]">
        <div className="absolute inset-0 -z-20 bg-gradient-to-br from-[#0b2a6b] via-[#123f93] to-[#1d5fc4]" aria-hidden />
        <svg viewBox="0 0 1440 140" preserveAspectRatio="none" className="absolute inset-x-0 top-0 -z-10 h-[60px] w-full md:h-[100px]" aria-hidden>
          <path d="M0 0 H1440 V18 C 1000 30, 520 0, 0 120 Z" fill="var(--color-zp-green)" />
          <path d="M0 0 H1440 V8 C 1000 22, 520 -6, 0 100 Z" fill="#ffffff" />
          <path d="M0 0 H1440 V2 C 1000 14, 520 -10, 0 84 Z" fill="var(--color-zp-blue)" />
        </svg>
        <div className="mx-auto grid max-w-[1180px] gap-8 px-4 pb-16 pt-20 md:pt-24 lg:grid-cols-[minmax(0,1fr)_520px] lg:items-start lg:pb-24">
          <div className="text-white">
            <p className="flex items-center gap-3 text-[13px] font-bold uppercase tracking-[0.2em]"><span className="h-[3px] w-8 bg-[#5bd36f]" aria-hidden />Create account</p>
            <p className="mt-3 text-[48px] font-extrabold leading-none tracking-tight md:text-[68px]">ZPS-OMS</p>
            <p className="mt-2 text-[22px] font-bold md:text-[26px]">Operations Management System</p>
            <p className="mt-4 max-w-[480px] text-[16px] leading-relaxed text-white/90">
              A centralised platform for operational coordination, resource management and administrative control across DIG Operations, Provincial Divisions and
              Divisional Units.
            </p>
            {/* Officers in the official uniform (white shirt, plain black beret, three stars and "ZP" on black epaulettes, plain collar, national flag patch). */}
            <div className="relative mt-8 overflow-hidden rounded-2xl border border-white/20 shadow-[0_20px_50px_rgba(8,30,80,0.45)] lg:max-w-[560px]">
              <div className="aspect-[512/575] w-full bg-[url('/hero/register-officers.webp')] bg-cover bg-center" role="img" aria-label="Two Zambia Police Service officers in white uniform shirts and black berets in front of Service Headquarters" />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#0b2a6b]/80 to-transparent" aria-hidden />
            </div>
          </div>

          <div className="rounded-[22px] border border-white/60 bg-white/97 p-5 shadow-[0_20px_50px_rgba(8,30,80,0.35)] sm:p-7">
            <div className="text-center">
              <Crest className="mx-auto h-[86px] w-[148px]" />
              <p className="mt-2 text-[21px] font-extrabold leading-tight tracking-wide text-[#0d2149]">ZAMBIA POLICE SERVICE</p>
              <p className="text-[12px] font-semibold tracking-[0.14em] text-ink-2">OPERATIONS MANAGEMENT SYSTEM</p>
              <span className="mt-2 inline-block rounded-full bg-zp-green px-4 py-0.5 text-[15px] font-bold tracking-wider text-white">ZPS-OMS</span>
              <div className="mt-4 flex items-center gap-3">
                <span className="h-[2px] flex-1 bg-zp-green" aria-hidden />
                <h1 className="text-[22px] font-bold text-[#0d2149] sm:text-[25px]">Create ZPS-OMS Account</h1>
                <span className="h-[2px] flex-1 bg-zp-green" aria-hidden />
              </div>
              <p className="mt-1 text-[14px] text-ink-2">Register as an authorised Zambia Police Service officer.</p>
            </div>
            <div className="mt-5">
              {catalogue ? <RegistrationForm catalogue={catalogue} action={submitRegistrationAction} /> : (
                <p className="rounded-lg border border-line-2 bg-slate-50 p-4 text-sm text-ink">Officer registration is not open at present. Contact your System Administrator, who can create your account for you.</p>
              )}
            </div>
            <p className="mt-4 text-center text-[13px] text-ink-2">Your account stays inactive until a System Administrator verifies, approves and activates it. Officers who cannot register online can ask a System Administrator to create the account.</p>
            <div className="mt-4 border-t border-line-2 pt-4 text-center text-[14px] text-ink">
              Already have an account? <Link href="/login" className="font-semibold text-zp-blue underline">Login to ZPS-OMS</Link>
              <span className="mx-2 text-line-2" aria-hidden>|</span>
              <Link href="/register/status" className="font-semibold text-zp-blue underline">Registration status</Link>
            </div>
          </div>
        </div>
        <svg viewBox="0 0 1440 120" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 -z-10 h-[50px] w-full md:h-[80px]" aria-hidden>
          <path d="M0 120 V60 C 480 0, 960 110, 1440 30 V120 Z" fill="var(--color-zp-green)" />
          <path d="M0 120 V74 C 480 14, 960 120, 1440 46 V120 Z" fill="#ffffff" />
          <path d="M0 120 V86 C 480 30, 960 126, 1440 60 V120 Z" fill="#eef4ff" />
        </svg>
      </section>
      <section className="bg-[#eef4ff] px-4 py-10">
        <ul className="mx-auto grid max-w-[1180px] gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map(([icon, title, text]) => (
            <li key={title} className="text-center lg:border-r lg:border-line-2 lg:last:border-r-0">
              <span className="mx-auto flex h-12 w-12 items-center justify-center text-zp-blue" aria-hidden><Icon name={icon} className="h-10 w-10" /></span>
              <h2 className="mt-2 text-[18px] font-bold text-[#0d2149]">{title}</h2>
              <p className="mx-auto mt-1 max-w-[240px] text-[14px] text-ink">{text}</p>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
