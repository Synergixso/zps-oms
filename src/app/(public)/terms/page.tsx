/** ZPS-OMS Terms of Use (DEC-113): the conditions the system enforces. The Service's approved wording replaces this text. */
import Link from "next/link";
import { publicPageMetadata } from "@/server/lib/seo-metadata";

export const generateMetadata = () => publicPageMetadata("/terms");

export default function TermsOfUse() {
  return (
    <section className="bg-slate-50 px-4 py-10 md:py-14">
      <article className="mx-auto max-w-[760px] rounded-2xl border border-line-2 bg-white p-6 text-[14.5px] leading-relaxed text-ink shadow-sm sm:p-8">
        <h1 className="text-[26px] font-bold text-[#0d2149]">ZPS-OMS Terms of Use</h1>
        <p className="mt-2 rounded-md border border-warn/30 bg-warn-bg px-3 py-2 text-[13px]">Pending approval by the Zambia Police Service. These terms describe how ZPS-OMS operates today; the Service&apos;s approved text will replace them.</p>
        <ol className="mt-5 list-decimal space-y-3 pl-5">
          <li><strong>Authorised official use only.</strong> ZPS-OMS is an administrative system of the Zambia Police Service for serving officers whose accounts have been verified and activated by the Superadmin or a System Administrator.</li>
          <li><strong>One officer, one account.</strong> Each account belongs to one serving officer and signs in with that officer&apos;s Service Number. Accounts, passwords and verification codes must never be shared.</li>
          <li><strong>Accurate information.</strong> Registration details must be your own and correct. They are verified against Service records; false details lead to rejection and may be reported to your command.</li>
          <li><strong>Access follows authorisation.</strong> Your rank or position does not grant access by itself. System roles are granted by authorised administrators and limited to your duties and organisational scope.</li>
          <li><strong>Excluded information.</strong> ZPS-OMS holds administrative records only. Do not enter intelligence content, informant or source details, investigation details, tactical plans, live locations or sensitive equipment information.</li>
          <li><strong>Recording.</strong> Sign-ins and actions are recorded in a tamper-evident audit trail and may be reviewed by authorised officers.</li>
          <li><strong>Security.</strong> Keep your password private, sign out on shared devices and report suspected misuse to your System Administrator. Accounts may be suspended to protect the system.</li>
        </ol>
        <p className="mt-6 text-[13px]"><Link className="text-zp-blue underline" href="/data-policy">Data Policy</Link> · <Link className="text-zp-blue underline" href="/register">Create an account</Link></p>
      </article>
    </section>
  );
}
