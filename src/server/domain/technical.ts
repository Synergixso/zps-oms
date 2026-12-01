/**
 * Technical Services and System Administration structure (clarification of 28 Nov 2026; DEC-094).
 *
 * Every technical administrator is a Zambia Police Service officer, but the technical function sits OUTSIDE the
 * Operations Command structure: it is administered through the Director – Technical Services (a command office of the
 * DIG Administration line), distributed to Headquarters, Provincial Division, Formation, District and Station System
 * Administrators. Four things stay separate:
 *   - Police identity      the personnel record (service number, substantive rank), linked to the account;
 *   - technical appointment a technical post held with effective dates (this module, `technical_post_holders`);
 *   - application role     Superadmin / System Administrator profile — the ONLY source of technical access;
 *   - organisational scope the unit of the role assignment (and of the post).
 * A technical post confers no access and no command authority. Technical posts are a separate table from command
 * offices, and an account holding a technical role can never hold a command office (`eligibleForCommand`) nor be
 * granted an operational role (`assignRole`). Post titles are a functional model pending institutional confirmation.
 */
import { z } from "zod";
import type { DB } from "../db/connection";
import { all, one, run, tx } from "../db/connection";
import { audit } from "./audit";
import { ROLE_BY_CODE, type RoleCode } from "./catalogue";
import { forbidden, invalid, newId, notFound, nowIso } from "./core";
import { officesHeld } from "./command";
import { type Actor, HQ_ID, hasPermission, requirePermission, scopeFor } from "./policy";

export const TECH_LEVEL = { HQ: "Headquarters", DIVISION: "Provincial Division", FORMATION: "Formation", DISTRICT: "District Command", STATION: "Police Station" } as const;
export type TechLevel = keyof typeof TECH_LEVEL;
/** The command office that is the technical reporting authority. */
export const DIRECTOR_TECHNICAL_SERVICES = "pos_dir_ts";

export interface TechPost {
  id: string; title: string; org_unit_id: string; unit: string; level: TechLevel; reports_to_post_id: string | null; reports_to_office_id: string | null;
  confirmation: "CONFIRMED" | "PENDING_CONFIRMATION";
  holders: Array<{ userId: string; name: string; rank: string | null; serviceNumber: string | null; roles: string[] }>;
  children: TechPost[];
}

const isTechnical = (code: string) => ROLE_BY_CODE[code as RoleCode]?.category === "TECHNICAL";

/**
 * Who may view the technical structure, and how much of it:
 *  - national viewers (command.structure.view nationally, or a national technical role): the whole structure;
 *  - a technical administrator with a narrower role: the line of their own posts (above and below);
 *  - the Director / Deputy Director – Technical Services and the DIG Administration line above them: the whole structure.
 * Anyone else sees nothing.
 */
async function techView(db: DB, actor: Actor): Promise<"ALL" | Set<string> | null> {
  if (hasPermission(actor, "command.structure.view") && scopeFor(actor, "command.structure.view").national) return "ALL";
  if (actor.assignments.some((a) => isTechnical(a.roleCode) && a.orgUnitId === HQ_ID)) return "ALL";
  const held = await officesHeld(db, actor);
  if (held.some((h) => ["DIRECTOR_TECHNICAL_SERVICES", "DEPUTY_DIRECTOR_TECHNICAL_SERVICES", "DEPUTY_COMMISSIONER_ADMIN", "COMMISSIONER_ADMIN", "DIG_ADMINISTRATION", "IG"].includes(h.positionType))) return "ALL";
  const mine = await all<{ post_id: string }>(db, "SELECT post_id FROM technical_post_holders WHERE user_id = ? AND ended_at IS NULL", actor.userId);
  if (!mine.length) return null;
  const posts = await all<{ id: string; reports_to_post_id: string | null }>(db, "SELECT id, reports_to_post_id FROM technical_posts WHERE status = 'ACTIVE'");
  const up = new Map(posts.map((p) => [p.id, p.reports_to_post_id]));
  const out = new Set<string>();
  for (const { post_id } of mine) {
    for (let cur: string | null | undefined = post_id; cur; cur = up.get(cur)) out.add(cur);
    const stack = [post_id];
    while (stack.length) { const id = stack.pop()!; out.add(id); stack.push(...posts.filter((p) => p.reports_to_post_id === id).map((p) => p.id)); }
  }
  return out;
}

export async function canViewTechnicalStructure(db: DB, actor: Actor) {
  return (await techView(db, actor)) !== null;
}

/** The technical structure as a tree under the Director – Technical Services. */
export async function technicalStructure(db: DB, actor: Actor) {
  const view = await techView(db, actor);
  if (view === null) {
    await audit(db, { actorId: actor.userId, action: "technical.structure.view", outcome: "DENIED", category: "SECURITY", details: { reason: "no_technical_view" } });
    throw forbidden("You are not authorised to view the technical administration structure.");
  }
  const rows = await all<Omit<TechPost, "holders" | "children">>(db, `SELECT t.id, t.title, t.org_unit_id, o.name AS unit, t.level, t.reports_to_post_id, t.reports_to_office_id, t.confirmation
     FROM technical_posts t JOIN org_units o ON o.id = t.org_unit_id WHERE t.status = 'ACTIVE' ORDER BY FIELD(t.level,'HQ','DIVISION','FORMATION','DISTRICT','STATION'), t.title`);
  const holders = await all<{ post_id: string; user_id: string; display_name: string; rank_code: string | null; service_number: string | null; roles: string | null }>(db,
    `SELECT h.post_id, u.id AS user_id, u.display_name, p.rank_code, p.service_number,
            (SELECT GROUP_CONCAT(r.role_code) FROM role_assignments r WHERE r.user_id = u.id AND r.revoked_at IS NULL) AS roles
       FROM technical_post_holders h JOIN users u ON u.id = h.user_id LEFT JOIN personnel_records p ON p.id = u.personnel_id
      WHERE h.ended_at IS NULL ORDER BY u.display_name`);
  const visible = rows.filter((r) => view === "ALL" || view.has(r.id));
  const nodes = new Map<string, TechPost>(visible.map((r) => [r.id, { ...r, holders: [], children: [] }]));
  for (const h of holders) nodes.get(h.post_id)?.holders.push({ userId: h.user_id, name: h.display_name, rank: h.rank_code, serviceNumber: h.service_number, roles: (h.roles ?? "").split(",").filter(Boolean) });
  const roots: TechPost[] = [];
  for (const n of nodes.values()) (n.reports_to_post_id && nodes.has(n.reports_to_post_id) ? nodes.get(n.reports_to_post_id)!.children : roots).push(n);
  const director = await one<{ id: string; title: string; holder: string | null }>(db, `SELECT p.id, p.title, u.display_name AS holder FROM command_positions p
      LEFT JOIN position_appointments a ON a.position_id = p.id AND a.ended_at IS NULL LEFT JOIN users u ON u.id = a.user_id WHERE p.id = ?`, DIRECTOR_TECHNICAL_SERVICES);
  return { director: director ?? null, roots, scoped: view !== "ALL" };
}

/** The technical posts an account holds now (for its dashboard). */
export async function technicalPostsOf(db: DB, userId: string) {
  return all<{ id: string; title: string; unit: string; level: TechLevel; confirmation: string; superior: string | null }>(db,
    `SELECT t.id, t.title, o.name AS unit, t.level, t.confirmation, COALESCE(sp.title, so.title) AS superior FROM technical_post_holders h JOIN technical_posts t ON t.id = h.post_id
       JOIN org_units o ON o.id = t.org_unit_id LEFT JOIN technical_posts sp ON sp.id = t.reports_to_post_id LEFT JOIN command_positions so ON so.id = t.reports_to_office_id
      WHERE h.user_id = ? AND h.ended_at IS NULL ORDER BY t.level`, userId);
}

export const techHolderSchema = z.object({ postId: z.string().min(1), userId: z.string().min(1), authorisingRef: z.string().trim().min(3, "Record the authorising reference.") });

/**
 * Records a technical appointment. Only a national platform administrator (grant.assign at HQ) may do it; the holder must
 * already hold a TECHNICAL application role whose scope covers the post's unit, and no other kind of role. Recording the
 * post grants nothing: access still comes from the role alone.
 */
export async function appointTechnical(db: DB, actor: Actor, input: z.input<typeof techHolderSchema>) {
  await requirePermission(db, actor, "grant.assign", HQ_ID, { type: "technical_post" });
  const d = techHolderSchema.parse(input);
  const post = await one<{ id: string; org_unit_id: string }>(db, "SELECT id, org_unit_id FROM technical_posts WHERE id = ? AND status = 'ACTIVE'", d.postId);
  if (!post) throw notFound();
  const roles = await all<{ role_code: string; org_unit_id: string }>(db, "SELECT role_code, org_unit_id FROM role_assignments WHERE user_id = ? AND revoked_at IS NULL", d.userId);
  if (!roles.length || roles.some((r) => !isTechnical(r.role_code))) throw invalid("A technical post is held only by an account whose roles are all technical administration roles.");
  const covered = await one(db, `SELECT 1 FROM org_unit_closure WHERE descendant_id = ? AND ancestor_id IN (${roles.map(() => "?").join(",")})`, post.org_unit_id, ...roles.map((r) => r.org_unit_id));
  if (!covered) throw invalid("The officer's technical role does not cover the post's unit.");
  const id = newId("tph"), t = nowIso();
  await tx(db, async (db) => {
    await run(db, "INSERT INTO technical_post_holders (id, post_id, user_id, valid_from, authorising_ref, created_by, created_at) VALUES (?,?,?,?,?,?,?)", id, d.postId, d.userId, t, d.authorisingRef, actor.userId, t);
    await audit(db, { actorId: actor.userId, action: "technical.appoint", category: "IAM", entityType: "technical_post", entityId: d.postId, orgUnitId: post.org_unit_id, details: { user: d.userId, authorisingRef: d.authorisingRef } });
  });
  return id;
}

/**
 * The technical appointment register for national platform administrators (grant.assign at HQ): every active post with
 * its current holders, and the accounts that may hold a post (technical administration roles only). Eligibility for a
 * particular post is checked again by `appointTechnical`.
 */
export async function technicalAppointments(db: DB, actor: Actor) {
  await requirePermission(db, actor, "grant.assign", HQ_ID, { type: "technical_post" });
  const posts = await all<{ id: string; title: string; unit: string; level: TechLevel; confirmation: string }>(db,
    `SELECT t.id, t.title, o.name AS unit, t.level, t.confirmation FROM technical_posts t JOIN org_units o ON o.id = t.org_unit_id WHERE t.status = 'ACTIVE'
      ORDER BY FIELD(t.level,'HQ','DIVISION','FORMATION','DISTRICT','STATION'), o.name, t.title`);
  const holders = await all<{ holder_id: string; post_id: string; name: string; valid_from: string; authorising_ref: string }>(db,
    `SELECT h.id AS holder_id, h.post_id, u.display_name AS name, h.valid_from, h.authorising_ref FROM technical_post_holders h JOIN users u ON u.id = h.user_id
      WHERE h.ended_at IS NULL ORDER BY u.display_name`);
  const roleRows = await all<{ user_id: string; name: string; role_code: string }>(db,
    `SELECT u.id AS user_id, u.display_name AS name, r.role_code FROM users u JOIN role_assignments r ON r.user_id = u.id AND r.revoked_at IS NULL
      WHERE u.status = 'ACTIVE' AND u.is_platform_owner = 0 ORDER BY u.display_name`);
  const byUser = new Map<string, { userId: string; name: string; roles: string[] }>();
  for (const r of roleRows) { const c = byUser.get(r.user_id) ?? { userId: r.user_id, name: r.name, roles: [] }; c.roles.push(r.role_code); byUser.set(r.user_id, c); }
  return {
    posts: posts.map((p) => ({ ...p, holders: holders.filter((h) => h.post_id === p.id).map((h) => ({ holderId: h.holder_id, name: h.name, validFrom: h.valid_from, authorisingRef: h.authorising_ref })) })),
    candidates: [...byUser.values()].filter((c) => c.roles.length && c.roles.every(isTechnical)),
  };
}

/** Ends a technical appointment (kept as history). */
export async function endTechnical(db: DB, actor: Actor, holderId: string, reason: string) {
  await requirePermission(db, actor, "grant.assign", HQ_ID, { type: "technical_post" });
  if (reason.trim().length < 5) throw invalid("Record the reason.");
  const h = await one<{ post_id: string }>(db, "SELECT post_id FROM technical_post_holders WHERE id = ? AND ended_at IS NULL", holderId);
  if (!h) throw notFound();
  await run(db, "UPDATE technical_post_holders SET ended_at = ?, ended_by = ?, end_reason = ? WHERE id = ?", nowIso(), actor.userId, reason.trim(), holderId);
  await audit(db, { actorId: actor.userId, action: "technical.end", category: "IAM", entityType: "technical_post", entityId: h.post_id, details: { holder: holderId, reason: reason.trim() } });
}
