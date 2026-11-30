"use client";
/**
 * Officer self-registration form (DEC-112). The ten prescribed fields in the prescribed order, with the work-location
 * selectors that establish the organisational path shown only when they apply. Every value is checked again on the
 * server; the lists come from the organisation tree, so no organisational name can be typed.
 */
import { useState } from "react";
import { ActionForm, FieldWrap, Submit, TextField, fieldClass, useFieldError } from "./forms";
import type { RegistrationCatalogue } from "@/server/domain/registration";

type Action = Parameters<typeof ActionForm>[0]["action"];
const LEVELS: Array<[string, string]> = [["SERVICE_HQ", "Service Headquarters"], ["DIVISION", "Division Headquarters"], ["DISTRICT", "Police District Command"], ["STATION", "Police Station"]];

function Choice({ label, name, value, onChange, options, required, placeholder, hint }: {
  label: string; name: string; value?: string; onChange?: (v: string) => void; options: Array<{ id: string; name: string }>; required?: boolean; placeholder: string; hint?: string;
}) {
  const err = useFieldError(name);
  return (
    <FieldWrap label={label} name={name} hint={hint} required={required}>
      <select id={`f-${name}`} name={name} {...(onChange ? { value, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => onChange(e.target.value) } : { defaultValue: "" })} required={required} aria-invalid={!!err}
        aria-describedby={err ? `e-${name}` : hint ? `h-${name}` : undefined} className={fieldClass}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </FieldWrap>
  );
}

function PasswordField({ label, name, value, onChange, hint, autoComplete }: { label: string; name: string; value: string; onChange: (v: string) => void; hint?: string; autoComplete: string }) {
  const [show, setShow] = useState(false);
  const err = useFieldError(name);
  return (
    <FieldWrap label={label} name={name} hint={hint} required>
      <div className="relative">
        <input id={`f-${name}`} name={name} type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} required autoComplete={autoComplete} maxLength={128}
          aria-invalid={!!err} aria-describedby={err ? `e-${name}` : hint ? `h-${name}` : undefined} className={`${fieldClass} pr-16`} />
        <button type="button" onClick={() => setShow((s) => !s)} aria-pressed={show} aria-controls={`f-${name}`}
          className="absolute right-1.5 top-1/2 mt-0.5 -translate-y-1/2 rounded px-2 py-1 text-xs font-semibold text-zp-blue hover:bg-slate-100">{show ? "Hide" : "Show"}</button>
      </div>
    </FieldWrap>
  );
}

export function RegistrationForm({ catalogue, action, serviceNumberHint, employeeNumberHint }: { catalogue: RegistrationCatalogue; action: Action; serviceNumberHint: string; employeeNumberHint: string }) {
  const [level, setLevel] = useState("");
  const [division, setDivision] = useState("");
  const [district, setDistrict] = useState("");
  const [station, setStation] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const districts = catalogue.districts.filter((d) => d.divisionId === division);
  const stations = catalogue.stations.filter((s) => s.districtId === district);
  const rules: Array<[boolean, string]> = [
    [password.length >= 12, "At least 12 characters"],
    [[/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length >= 3, "Three of: lower-case, upper-case, digits, symbols"],
  ];
  return (
    <ActionForm action={action} className="space-y-4">
      <TextField label="Service Number" name="serviceNumber" required maxLength={20} hint={serviceNumberHint} />
      <Choice label="Rank" name="rankCode" required options={catalogue.ranks.map((r) => ({ id: r.code, name: r.name }))} placeholder="Select your substantive rank" />
      <TextField label="Full Names" name="fullNames" required maxLength={140} hint="As on your service record: first name(s) then surname." />
      <TextField label="Position" name="position" required maxLength={120} hint="Your actual appointment or job position, e.g. Station Officer, General Duties, System Administrator." />
      <fieldset className="space-y-3 rounded-md border border-line-2 p-3">
        <legend className="px-1 text-[13px] font-semibold text-ink">Where you work <span className="text-err">*</span></legend>
        <div role="radiogroup" aria-label="Where you work" className="grid gap-2 sm:grid-cols-2">
          {LEVELS.map(([v, l]) => (
            <label key={v} className={`flex cursor-pointer items-center gap-2 rounded border px-3 py-2 text-sm ${level === v ? "border-zp-blue bg-zp-blue/5" : "border-line-2"}`}>
              <input type="radio" name="postingLevel" value={v} checked={level === v} onChange={() => { setLevel(v); setDistrict(""); setStation(""); }} /> {l}
            </label>
          ))}
        </div>
        <FieldMessage name="postingLevel" />
        {level === "SERVICE_HQ" && <p className="text-[12.5px] text-ink-2">Your organisational membership: <strong>{catalogue.hq.name}</strong>. No Division, District or Station is needed.</p>}
        {level && level !== "SERVICE_HQ" && (
          <Choice label="Division" name="divisionId" required value={division} onChange={(v) => { setDivision(v); setDistrict(""); setStation(""); }} options={catalogue.divisions} placeholder="Select your Division" />
        )}
        {(level === "DISTRICT" || level === "STATION") && (
          <Choice label="Police District Command" name="districtId" required value={district} onChange={(v) => { setDistrict(v); setStation(""); }} options={districts}
            placeholder={division ? "Select the District Command" : "Select the Division first"} hint={division && !districts.length ? "No District Command is recorded under this Division." : undefined} />
        )}
        {level === "STATION" && (
          <Choice label="Police Station" name="stationId" required value={station} onChange={setStation} options={stations}
            placeholder={district ? "Select the Police Station" : "Select the District Command first"} hint={district && !stations.length ? "No Police Station is recorded under this District Command." : undefined} />
        )}
      </fieldset>
      <Choice label="Formation" name="formationId" options={catalogue.formations} placeholder="None (not a member of a formation)"
        hint="Only if you belong to a recognised formation. It is recorded separately from your posting above." />
      <TextField label="Cellphone Number" name="phone" type="tel" required maxLength={20} hint="Zambian mobile number, e.g. 0971 234 567. It may be verified by an SMS code." />
      <TextField label="Employee Number" name="employeeNumber" required maxLength={20} hint={employeeNumberHint} />
      <PasswordField label="Password" name="password" value={password} onChange={setPassword} autoComplete="new-password" />
      <ul className="-mt-2 space-y-0.5 text-xs" aria-live="polite">
        {rules.map(([ok, text]) => <li key={text} className={ok ? "text-ok" : "text-muted"}>{ok ? "✓" : "○"} {text}</li>)}
      </ul>
      <PasswordField label="Confirm Password" name="confirmPassword" value={confirm} onChange={setConfirm} autoComplete="new-password"
        hint={confirm ? (confirm === password ? "Passwords match." : "Passwords do not match yet.") : undefined} />
      <TermsBox />
      <Submit>Submit registration</Submit>
    </ActionForm>
  );
}

function FieldMessage({ name }: { name: string }) {
  const err = useFieldError(name);
  return err ? <p id={`e-${name}`} role="alert" className="text-xs font-medium text-err">{err}</p> : null;
}

function TermsBox() {
  const err = useFieldError("acceptTerms");
  return (
    <div>
      <label className="flex items-start gap-2 text-[13px] text-ink">
        <input type="checkbox" name="acceptTerms" value="1" className="mt-1" aria-invalid={!!err} aria-describedby={err ? "e-acceptTerms" : undefined} />
        <span>I confirm that these details are my own and correct. I accept that ZPS-OMS is for authorised official use only, that my registration is verified against Service records, and that my activity is recorded in the audit trail. One officer, one account: I will not share it.</span>
      </label>
      {err && <p id="e-acceptTerms" className="mt-1 text-xs font-medium text-err">{err}</p>}
    </div>
  );
}
