/** ZPS-OMS Data Policy (DEC-113): how registration and account data are handled. The Service's approved policy replaces this text. */
import Link from "next/link";
import { publicPageMetadata } from "@/server/lib/seo-metadata";

export const generateMetadata = () => publicPageMetadata("/data-policy");

export default function DataPolicy() {
  return (
    <section className="bg-slate-50 px-4 py-10 md:py-14">
      <article className="mx-auto max-w-[760px] rounded-2xl border border-line-2 bg-white p-6 text-[14.5px] leading-relaxed text-ink shadow-sm sm:p-8">
        <h1 className="text-[26px] font-bold text-[#0d2149]">ZPS-OMS Data Policy</h1>
        <p className="mt-2 rounded-md border border-warn/30 bg-warn-bg px-3 py-2 text-[13px]">Pending approval by the Zambia Police Service and confirmation of its data protection obligations. This page describes how ZPS-OMS handles data today.</p>
        <h2 className="mt-5 text-[17px] font-bold text-[#0d2149]">What is collected at registration</h2>
        <p className="mt-1">Service Number, rank, full names, Employee Number, position, Division and Station, phone number, email address, the system role requested, and a password.</p>
        <h2 className="mt-4 text-[17px] font-bold text-[#0d2149]">Why</h2>
        <p className="mt-1">To verify that you are a serving officer, place you in the correct part of the organisation, create your account, and send you official notices.</p>
        <h2 className="mt-4 text-[17px] font-bold text-[#0d2149]">How it is protected</h2>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>Passwords are stored only as one-way (scrypt) hashes; nobody, including administrators, can read them.</li>
          <li>Your details are seen only by the Superadmin and System Administrators responsible for your posting, and afterwards by officers authorised for your unit.</li>
          <li>Every review, approval, activation and change is recorded in the audit trail.</li>
          <li>SMS verification codes are generated and checked by the SMS provider and are never stored by ZPS-OMS.</li>
          <li>Official notices by email or SMS are sent only through providers configured by the platform owner.</li>
        </ul>
        <h2 className="mt-4 text-[17px] font-bold text-[#0d2149]">Corrections</h2>
        <p className="mt-1">After activation, you can request corrections to your verified details from your profile; personnel administration decides them.</p>
        <p className="mt-6 text-[13px]"><Link className="text-zp-blue underline" href="/terms">Terms of Use</Link> · <Link className="text-zp-blue underline" href="/register">Create an account</Link></p>
      </article>
    </section>
  );
}
