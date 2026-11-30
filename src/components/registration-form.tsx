"use client";
/**
 * Officer registration fields (DEC-112, DEC-113): the twelve fields in the prescribed order — Service Number, Rank,
 * Full Names, Employee Number, Position, Division, Phone Number, Station, Email Address, Role, Create Password,
 * Confirm Password. Rank, Division and Station are searchable (type to filter); Station lists only the units of the
 * chosen Division, in tree order; Role lists only roles that exist at the chosen Station's level. Every value is
 * checked again on the server. Used by the public registration page and by "Create Officer Account" (administrators;
 * no password fields there).
 */
import { useId, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ActionForm, Submit, useFieldError } from "./forms";
import { Icon } from "./icons";
import type { IconName } from "@/lib/nav";
import type { RegistrationCatalogue } from "@/server/domain/registration";

type Action = Parameters<typeof ActionForm>[0]["action"];
export interface OfficerDefaults { serviceNumber?: string; rankCode?: string; fullNames?: string; employeeNumber?: string; position?: string; divisionId?: string; phone?: string; stationId?: string; email?: string; requestedRole?: string }

const box = "flex items-center gap-3 rounded-lg border border-line-2 bg-white px-3 shadow-sm focus-within:border-zp-blue focus-within:ring-2 focus-within:ring-zp-blue/20";
const inputCls = "min-w-0 flex-1 bg-transparent py-2.5 text-[14.5px] text-ink placeholder:text-ink-2 focus:outline-none";

function Field({ name, label, icon, children, hint }: { name: string; label: string; icon: IconName; children: ReactNode; hint?: string }) {
  const err = useFieldError(name);
  return (
    <div>
      <div className={`${box} ${err ? "border-err" : ""}`}>
        <span className="shrink-0 text-zp-blue" aria-hidden><Icon name={icon} /></span>
        <label htmlFor={`f-${name}`} className="sr-only">{label}</label>
        {children}
      </div>
      {hint && !err && <p id={`h-${name}`} className="mt-1 px-1 text-xs text-muted">{hint}</p>}
      {err && <p id={`e-${name}`} role="alert" className="mt-1 px-1 text-xs font-medium text-err">{err}</p>}
    </div>
  );
}
const aria = (name: string, err: string | undefined, hint?: string) => ({ "aria-invalid": !!err, "aria-describedby": err ? `e-${name}` : hint ? `h-${name}` : undefined });

function Text({ name, label, icon, type = "text", defaultValue, maxLength, hint, autoComplete }: { name: string; label: string; icon: IconName; type?: string; defaultValue?: string; maxLength?: number; hint?: string; autoComplete?: string }) {
  const err = useFieldError(name);
  return (
    <Field name={name} label={label} icon={icon} hint={hint}>
      <input id={`f-${name}`} name={name} type={type} defaultValue={defaultValue} maxLength={maxLength} required placeholder={`${label} *`} autoComplete={autoComplete} className={inputCls} {...aria(name, err, hint)} />
    </Field>
  );
}

/**
 * Searchable choice: a text box with the browser's own suggestion list (type to filter); the chosen option's id is
 * submitted in a hidden field. Text that matches no option submits nothing, so the server reports the field.
 */
function SearchChoice({ name, label, icon, options, value, onChange, hint, disabled }: {
  name: string; label: string; icon: IconName; options: Array<{ id: string; label: string }>; value: string; onChange: (id: string) => void; hint?: string; disabled?: boolean;
}) {
  const err = useFieldError(name);
  const listId = useId();
  const current = options.find((o) => o.id === value)?.label ?? "";
  const [text, setText] = useState(current);
  return (
    <Field name={name} label={label} icon={icon} hint={hint}>
      <input id={`f-${name}`} type="text" aria-autocomplete="list" list={listId} value={value ? current : text} disabled={disabled} placeholder={`${label} *`} autoComplete="off"
        onChange={(e) => { const t = e.target.value; setText(t); const hit = options.find((o) => o.label === t); onChange(hit ? hit.id : ""); }}
        className={inputCls} {...aria(name, err, hint)} />
      <datalist id={listId}>{options.map((o) => <option key={o.id} value={o.label} />)}</datalist>
      <input type="hidden" name={name} value={value} />
      <span className="shrink-0 text-ink-2" aria-hidden><Icon name="chevron" className="h-4 w-4 rotate-90" /></span>
    </Field>
  );
}

function Password({ name, label }: { name: string; label: string }) {
  const [show, setShow] = useState(false);
  const err = useFieldError(name);
  return (
    <Field name={name} label={label} icon="lock">
      <input id={`f-${name}`} name={name} type={show ? "text" : "password"} required maxLength={128} autoComplete="new-password" placeholder={`${label} *`} className={inputCls} {...aria(name, err)} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-pressed={show} aria-label={show ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} className="shrink-0 rounded p-1 text-ink hover:bg-slate-100">
        <Icon name="eye" />
      </button>
    </Field>
  );
}

/** The ten officer fields (all but the passwords), shared by self-registration, administrator creation and correction. */
export function OfficerFields({ catalogue, defaults = {} }: { catalogue: RegistrationCatalogue; defaults?: OfficerDefaults }) {
  const [rank, setRank] = useState(defaults.rankCode ?? "");
  const [division, setDivision] = useState(defaults.divisionId ?? "");
  const [station, setStation] = useState(defaults.stationId ?? "");
  const [role, setRole] = useState(defaults.requestedRole ?? "");
  const stations = useMemo(() => catalogue.stations.filter((s) => s.divisionId === division).map((s) => ({ id: s.id, label: s.label })), [catalogue, division]);
  const unitType = catalogue.stations.find((s) => s.id === station)?.unitType;
  const roles = catalogue.roles.filter((r) => unitType && r.unitTypes.includes(unitType));
  const divErr = useFieldError("divisionId");
  const roleErr = useFieldError("requestedRole");
  const groups: Array<[string, typeof catalogue.divisions]> = [["Service Headquarters", catalogue.divisions.filter((d) => d.kind === "HQ")], ["Provincial Divisions", catalogue.divisions.filter((d) => d.kind === "PROVINCIAL")], ["Specialised Divisions and formations", catalogue.divisions.filter((d) => d.kind === "SPECIALISED")]];
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Text name="serviceNumber" label="Service Number" icon="file" maxLength={20} defaultValue={defaults.serviceNumber} />
        <SearchChoice name="rankCode" label="Rank" icon="starShield" value={rank} onChange={setRank} options={catalogue.ranks.map((r) => ({ id: r.code, label: r.name }))} />
      </div>
      <Text name="fullNames" label="Full Names" icon="user" maxLength={140} defaultValue={defaults.fullNames} autoComplete="name" />
      <Text name="employeeNumber" label="Employee Number" icon="clipboardCheck" maxLength={20} defaultValue={defaults.employeeNumber} />
      <Text name="position" label="Position" icon="bars" maxLength={120} defaultValue={defaults.position} hint="Your appointment, e.g. Officer in Charge, Operations Officer, Section Head. It is not a rank and does not grant access." />
      <Field name="divisionId" label="Division" icon="layers">
        <select id="f-divisionId" name="divisionId" value={division} required onChange={(e) => { setDivision(e.target.value); setStation(""); setRole(""); }} className={`${inputCls} cursor-pointer`} {...aria("divisionId", divErr)}>
          <option value="">Division *</option>
          {groups.map(([g, list]) => list.length ? <optgroup key={g} label={g}>{list.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</optgroup> : null)}
        </select>
      </Field>
      <Text name="phone" label="Phone Number" icon="phone" type="tel" maxLength={20} defaultValue={defaults.phone} autoComplete="tel" hint="Zambian mobile number, e.g. 0971 234 567." />
      <SearchChoice key={division} name="stationId" label="Station" icon="building" value={station} onChange={(v) => { setStation(v); setRole(""); }} options={stations} disabled={!division}
        hint={division ? "Type to search: the Division's headquarters, Police Districts, Stations, Posts or units." : "Select the Division first."} />
      <Text name="email" label="Email Address" icon="mail" type="email" maxLength={120} defaultValue={defaults.email} autoComplete="email" />
      <Field name="requestedRole" label="Role" icon="users" hint="The system role requested. It is granted only after approval, through the access workflow.">
        <select id="f-requestedRole" name="requestedRole" value={role} required onChange={(e) => setRole(e.target.value)} disabled={!station} className={`${inputCls} cursor-pointer`} {...aria("requestedRole", roleErr, "hint")}>
          <option value="">{station ? "Role *" : "Role * (select the Station first)"}</option>
          <option value="NONE">Officer: no additional system role</option>
          {roles.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
        </select>
      </Field>
    </>
  );
}

function Terms() {
  const err = useFieldError("acceptTerms");
  return (
    <div>
      <label className="flex items-start gap-3 text-[13.5px] text-ink">
        <input type="checkbox" name="acceptTerms" value="1" className="mt-0.5 h-5 w-5 shrink-0 accent-zp-green" aria-invalid={!!err} aria-describedby={err ? "e-acceptTerms" : undefined} />
        <span>I confirm that the information provided is accurate and I agree to the ZPS-OMS <Link href="/terms" className="font-semibold text-zp-blue underline">Terms of Use</Link> and <Link href="/data-policy" className="font-semibold text-zp-blue underline">Data Policy</Link>.</span>
      </label>
      {err && <p id="e-acceptTerms" role="alert" className="mt-1 text-xs font-medium text-err">{err}</p>}
    </div>
  );
}

/** Public self-registration: the twelve fields, the consent and "Create Account". */
export function RegistrationForm({ catalogue, action }: { catalogue: RegistrationCatalogue; action: Action }) {
  return (
    <ActionForm action={action} className="space-y-3">
      <OfficerFields catalogue={catalogue} />
      <Password name="password" label="Create Password" />
      <Password name="confirmPassword" label="Confirm Password" />
      <p className="px-1 text-xs text-muted">At least 12 characters, using three of: lower-case, upper-case, digits and symbols.</p>
      <Terms />
      <button type="submit" className="flex w-full items-center justify-center gap-3 rounded-lg bg-gradient-to-b from-[#1f8a3a] to-[#0f6b27] px-4 py-3 text-[17px] font-bold text-white shadow-md hover:from-[#1a7d34] hover:to-[#0c5a21]">
        <Icon name="userPlus" /> Create Account
      </button>
    </ActionForm>
  );
}

/** "Create Officer Account" for System Administrators: the officer fields, how the identity was verified, and the administrator's acknowledgement. */
export function AdminOfficerForm({ catalogue, action, methods }: { catalogue: RegistrationCatalogue; action: Action; methods: Record<string, string> }) {
  return (
    <ActionForm action={action} className="space-y-3" resetOnSuccess>
      <OfficerFields catalogue={catalogue} />
      <AdminVerification methods={methods} />
      <Submit>Create and activate account</Submit>
    </ActionForm>
  );
}
function AdminVerification({ methods }: { methods: Record<string, string> }) {
  const mErr = useFieldError("verificationMethod"); const nErr = useFieldError("verificationNote"); const aErr = useFieldError("acknowledge");
  return (
    <fieldset className="space-y-3 rounded-lg border border-line-2 p-3">
      <legend className="px-1 text-[13px] font-semibold">Identity verification (recorded with the account)</legend>
      <div>
        <label htmlFor="f-verificationMethod" className="block text-[13px] font-semibold">How the identity was verified <span className="text-err">*</span></label>
        <select id="f-verificationMethod" name="verificationMethod" required defaultValue="" className="mt-1 block w-full rounded-md border border-line-2 bg-white px-3 py-2 text-sm" aria-invalid={!!mErr} aria-describedby={mErr ? "e-verificationMethod" : undefined}>
          <option value="">Select</option>{Object.entries(methods).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {mErr && <p id="e-verificationMethod" className="mt-1 text-xs font-medium text-err">{mErr}</p>}
      </div>
      <div>
        <label htmlFor="f-verificationNote" className="block text-[13px] font-semibold">Verification details <span className="text-err">*</span></label>
        <textarea id="f-verificationNote" name="verificationNote" required rows={2} maxLength={300} className="mt-1 block w-full rounded-md border border-line-2 px-3 py-2 text-sm" aria-invalid={!!nErr} aria-describedby={nErr ? "e-verificationNote" : "h-verificationNote"} />
        {nErr ? <p id="e-verificationNote" className="mt-1 text-xs font-medium text-err">{nErr}</p> : <p id="h-verificationNote" className="mt-1 text-xs text-muted">Document seen, personnel file reference or confirming command.</p>}
      </div>
      <label className="flex items-start gap-2 text-[13px]">
        <input type="checkbox" name="acknowledge" value="1" className="mt-0.5 h-4 w-4" aria-invalid={!!aErr} />
        <span>I verified this officer&apos;s identity and I am registering the account on the officer&apos;s behalf. The officer has not personally accepted the Terms of Use.</span>
      </label>
      {aErr && <p className="text-xs font-medium text-err">{aErr}</p>}
    </fieldset>
  );
}
