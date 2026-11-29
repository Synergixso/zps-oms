/**
 * Recruits register — Training Wing (organogram directive, 28 Nov 2026; DEC-091).
 *
 * A recruit is a trainee of a Training School, NOT a serving officer: recruits are held in their own register, never in
 * personnel_records, and there is no link from a recruit to an account (the recruits table has no such column and
 * provisionUser links accounts to SERVING personnel records only). Recruits therefore never receive back-office access.
 * Administrative fields only: name, intake, school, status. Synthetic data only in development.
 */
import { z } from "zod";
import type { DB } from "../db/connection";
import { all, one, run } from "../db/connection";
import { audit } from "./audit";
import { forbidden, invalid, newId, nextReference, notFound, nowIso } from "./core";
import { officesHeld, screen } from "./command";
import type { Actor } from "./policy";
import { isProduction } from "../lib/environment";

export const RECRUIT_STATUS = { IN_TRAINING: "In training", PASSED_OUT: "Passed out", WITHDRAWN: "Withdrawn" } as const;
export type RecruitStatus = keyof typeof RECRUIT_STATUS;
/** The Training Wing unit (DIG Administration), which keeps the recruits register. */
export const TRAINING_WING_ID = "org_hq_tw";
/** Offices that keep the recruits register (the Training Officer line and the schools' command) and the DIG Administration. */
export const RECRUIT_OFFICES = ["TRAINING_OFFICER", "DEPUTY_TRAINING_OFFICER", "TRAINING_STAFF_OPS", "DEPUTY_TRAINING_STAFF_OPS", "TRAINING_SCHOOLS_2IC", "TRAINING_SCHOOL_CO",
  "DEPUTY_DIRECTOR_TECHNICAL_SERVICES", "DIRECTOR_TECHNICAL_SERVICES", "DEPUTY_COMMISSIONER_ADMIN", "COMMISSIONER_ADMIN", "DIG_ADMINISTRATION"];

export async function keepsRecruitRegister(db: DB, actor: Actor): Promise<boolean> {
  return (await officesHeld(db, actor)).some((h) => RECRUIT_OFFICES.includes(h.positionType));
}
async function requireRegister(db: DB, actor: Actor, action: string) {
  if (await keepsRecruitRegister(db, actor)) return;
  await audit(db, { actorId: actor.userId, action, outcome: "DENIED", category: "SECURITY", details: { reason: "not_training_wing_office" } });
  throw forbidden("Only the Training Wing offices and the DIG Administration keep the recruits register.");
}
/** Schools (units in the Training Wing subtree, the Wing itself excluded). */
/**
 * The Police Training Schools and College: the units headed by a school office (TRAINING_SCHOOL_CO). They sit in
 * different parts of the structure (Lilayi under Service Headquarters, SPOM under Kamfinsa Mobile Unit Division,
 * Sondela under the Paramilitary Battalion; DEC-105), so they are found by their office, not by one subtree.
 */
export async function trainingSchools(db: DB) {
  return all<{ id: string; name: string }>(db, `SELECT DISTINCT o.id, o.name FROM command_positions p JOIN org_units o ON o.id = p.org_unit_id
    WHERE p.position_type = 'TRAINING_SCHOOL_CO' AND o.status = 'ACTIVE' ORDER BY o.name`);
}

export const recruitSchema = z.object({
  surname: z.string().trim().min(2).max(60),
  firstNames: z.string().trim().min(2).max(80),
  intake: z.string().trim().min(3).max(30),
  trainingUnitId: z.string().min(1),
});

export async function registerRecruit(db: DB, actor: Actor, input: z.input<typeof recruitSchema>) {
  await requireRegister(db, actor, "recruit.register");
  const d = recruitSchema.parse(input);
  screen(d.surname, d.firstNames, d.intake);
  if (!isProduction() && !/^demo\b/i.test(d.firstNames)) throw invalid("Development data must be synthetic: first names must begin with 'Demo'.");
  if (!(await trainingSchools(db)).some((s) => s.id === d.trainingUnitId)) throw invalid("A recruit is registered at a Police Training School or College.");
  const id = newId("rec"), t = nowIso();
  const reference = await nextReference(db, "RCT", "recruits");
  await run(db, "INSERT INTO recruits (id, reference, surname, first_names, intake, training_unit_id, status, synthetic, recorded_by, created_at, updated_at) VALUES (?,?,?,?,?,?, 'IN_TRAINING', ?, ?, ?, ?)",
    id, reference, d.surname, d.firstNames, d.intake, d.trainingUnitId, isProduction() ? 0 : 1, actor.userId, t, t);
  await audit(db, { actorId: actor.userId, action: "recruit.register", category: "BUSINESS", entityType: "recruit", entityId: id, details: { reference } });
  return { id, reference };
}

export interface RecruitRow { id: string; reference: string; surname: string; first_names: string; intake: string; training_unit_id: string; school: string; status: RecruitStatus }
export async function listRecruits(db: DB, actor: Actor, f: { unitId?: string } = {}): Promise<RecruitRow[]> {
  await requireRegister(db, actor, "recruit.view");
  return all<RecruitRow>(db, `SELECT r.id, r.reference, r.surname, r.first_names, r.intake, r.training_unit_id, o.name AS school, r.status FROM recruits r JOIN org_units o ON o.id = r.training_unit_id
    WHERE (? IS NULL OR r.training_unit_id = ?) ORDER BY o.name, r.surname LIMIT 1000`, f.unitId ?? null, f.unitId ?? null);
}

export async function setRecruitStatus(db: DB, actor: Actor, id: string, status: RecruitStatus) {
  await requireRegister(db, actor, "recruit.status");
  if (!(status in RECRUIT_STATUS)) throw invalid("Unknown status.");
  const r = await one<{ status: string }>(db, "SELECT status FROM recruits WHERE id = ?", id);
  if (!r) throw notFound();
  if (r.status !== "IN_TRAINING") throw invalid("Only a recruit in training can change status.");
  await run(db, "UPDATE recruits SET status = ?, updated_at = ? WHERE id = ?", status, nowIso(), id);
  await audit(db, { actorId: actor.userId, action: "recruit.status", category: "BUSINESS", entityType: "recruit", entityId: id, details: { status } });
}

/** Aggregate counts per school for the organogram (no names): available to anyone who may view the organogram. */
export async function recruitCounts(db: DB): Promise<Array<{ unit_id: string; school: string; in_training: number }>> {
  return (await all<{ unit_id: string; school: string; in_training: number }>(db, `SELECT r.training_unit_id AS unit_id, o.name AS school, COUNT(*) AS in_training FROM recruits r JOIN org_units o ON o.id = r.training_unit_id
    WHERE r.status = 'IN_TRAINING' GROUP BY r.training_unit_id, o.name ORDER BY o.name`)).map((r) => ({ ...r, in_training: Number(r.in_training) }));
}
