/**
 * Service Number architecture (beta environment reset directive of 29 Nov 2026; DEC-101).
 *
 * Kept separate on purpose: the immutable internal personnel id (`personnel_records.id`), the CURRENT Service Number,
 * its category, the substantive rank, office appointments, organisational assignment and the account login identity.
 * One officer keeps one internal identity for the whole of their service, whatever changes.
 *
 * Nine Service Number categories in two groups: Group A "Senior Officers" (four categories; Assistant Superintendent
 * and above) and Group B "Subordinate Officers, NCOs and other ranks" (five categories; Constable to Chief Inspector).
 * The project holds NO official category names, prefixes, formats or category-to-rank rules: the nine rows are
 * placeholders PENDING_CONFIRMATION and only the group-to-rank rule stated by the Service is enforced.
 *
 * A Service Number changes only through `changeServiceNumber` — an authorised, effective-dated, audited change that
 * keeps the previous and new number and category. A promotion never changes the Service Number. A number once held by
 * one officer is never issued to another. Formats follow lib/identifiers.ts: development accepts synthetic SYN- numbers
 * only, and production never accepts a synthetic number (no collision between beta and real numbers).
 */
import { z } from "zod";
import type { DB } from "../db/connection";
import { all, one, run, tx } from "../db/connection";
import { audit } from "./audit";
import { conflict, invalid, newId, nowIso } from "./core";
import { type Actor, requirePermission } from "./policy";
import { getPersonnel } from "./personnel";
import { identifierField } from "../lib/identifiers";

export type ServiceGroup = "SENIOR" | "SUBORDINATE";
export interface ServiceNumberCategory { code: string; group_code: ServiceGroup; name: string; rank_scope: string; format_note: string; confirmation: string; sort_order: number }

export async function serviceNumberCategories(db: DB): Promise<ServiceNumberCategory[]> {
  return all<ServiceNumberCategory>(db, "SELECT * FROM service_number_categories ORDER BY sort_order");
}

/** The group a rank belongs to: Senior Officers are Assistant Superintendent and above (the `SENIOR_OFFICER` ranks). */
export async function rankGroup(db: DB, rankCode: string): Promise<ServiceGroup | null> {
  const r = await one<{ category: string }>(db, "SELECT category FROM ranks WHERE code = ?", rankCode);
  return r ? (r.category === "SENIOR_OFFICER" ? "SENIOR" : "SUBORDINATE") : null;
}

/** Refuses a category whose group does not match the officer's rank group. */
export async function checkCategoryForRank(db: DB, categoryCode: string, rankCode: string) {
  const c = await one<{ group_code: ServiceGroup }>(db, "SELECT group_code FROM service_number_categories WHERE code = ?", categoryCode);
  if (!c) throw invalid("Select a Service Number category.");
  const g = await rankGroup(db, rankCode);
  if (g !== c.group_code) throw invalid(c.group_code === "SENIOR"
    ? "Senior Officer categories apply to Assistant Superintendent and above."
    : "Subordinate Officer categories apply to the ranks from Constable to Chief Inspector.");
}

/** True when the number is, or has ever been, held by an officer other than `personnelId`. */
export async function numberTakenByOther(db: DB, number: string, personnelId: string | null): Promise<boolean> {
  const cur = await one(db, "SELECT id FROM personnel_records WHERE UPPER(service_number) = UPPER(?) AND id <> ?", number, personnelId ?? "");
  if (cur) return true;
  return Boolean(await one(db, "SELECT id FROM service_number_history WHERE (UPPER(previous_number) = UPPER(?) OR UPPER(new_number) = UPPER(?)) AND personnel_id <> ?", number, number, personnelId ?? ""));
}

export const changeSchema = z.object({
  newNumber: identifierField("serviceNumber", { upper: true }),
  newCategory: z.string().min(1, "Select the Service Number category."),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the effective date."),
  authorisingRef: z.string().trim().min(3, "Record the authorising reference.").max(60),
  reason: z.string().trim().min(10, "Record the reason for the change (at least 10 characters).").max(300),
});

/** An authorised Service Number change (or category correction). The personnel id never changes. */
export async function changeServiceNumber(db: DB, actor: Actor, personnelId: string, input: z.input<typeof changeSchema>) {
  const p = await getPersonnel(db, actor, personnelId);
  await requirePermission(db, actor, "personnel.edit", p.home_unit_id, { type: "personnel", id: personnelId });
  const d = changeSchema.parse(input);
  const current = await one<{ service_number: string; service_number_category: string | null; rank_code: string }>(db,
    "SELECT service_number, service_number_category, rank_code FROM personnel_records WHERE id = ?", personnelId);
  if (!current) throw invalid("Unknown personnel record.");
  await checkCategoryForRank(db, d.newCategory, current.rank_code);
  if (d.newNumber === current.service_number.toUpperCase() && d.newCategory === current.service_number_category) throw invalid("Nothing to change: the number and category are already recorded.");
  if (await numberTakenByOther(db, d.newNumber, personnelId)) {
    await audit(db, { actorId: actor.userId, action: "personnel.service_number.change", outcome: "DENIED", category: "SECURITY", entityType: "personnel", entityId: personnelId, details: { reason: "number_in_use" } });
    throw conflict("That Service Number is, or has been, held by another officer. A Service Number is never reissued.");
  }
  const t = nowIso();
  await tx(db, async (db) => {
    await run(db, "UPDATE personnel_records SET service_number = ?, service_number_category = ?, updated_at = ?, version = version + 1 WHERE id = ?", d.newNumber, d.newCategory, t, personnelId);
    await run(db, `INSERT INTO service_number_history (id, personnel_id, previous_number, new_number, previous_category, new_category, effective_date, authorised_by, authorising_ref, reason, created_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?)`, newId("snh"), personnelId, current.service_number, d.newNumber, current.service_number_category, d.newCategory, d.effectiveDate, actor.userId, d.authorisingRef, d.reason, t);
    await run(db, "INSERT INTO personnel_history (personnel_id, field, old_value, new_value, reason, actor_id, created_at) VALUES (?,?,?,?,?,?,?)",
      personnelId, "service_number", `${current.service_number} (${current.service_number_category ?? "no category"})`, `${d.newNumber} (${d.newCategory})`, d.reason, actor.userId, t);
    await audit(db, { actorId: actor.userId, action: "personnel.service_number.change", category: "BUSINESS", entityType: "personnel", entityId: personnelId, orgUnitId: p.home_unit_id,
      details: { previousCategory: current.service_number_category, newCategory: d.newCategory, effectiveDate: d.effectiveDate, authorisingRef: d.authorisingRef } });
  });
}

export async function serviceNumberHistory(db: DB, actor: Actor, personnelId: string) {
  await getPersonnel(db, actor, personnelId); // scope check
  return all<{ previous_number: string | null; new_number: string; previous_category: string | null; new_category: string | null; effective_date: string; authorising_ref: string; reason: string; actor_name: string | null; created_at: string }>(db,
    `SELECT h.*, u.display_name AS actor_name FROM service_number_history h LEFT JOIN users u ON u.id = h.authorised_by WHERE h.personnel_id = ? ORDER BY h.effective_date DESC, h.created_at DESC`, personnelId);
}
