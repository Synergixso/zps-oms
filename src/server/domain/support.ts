/**
 * Technical support requests (Technical Services support model; beta environment reset directive §3, §11; DEC-103).
 *
 * System Administrators are Technical Services officers who SUPPORT office bearers. A support request is a technical
 * matter between an officer and Technical Services: it is not a command report, a directive, an administrative request
 * or an approval, and it creates no command relationship. Handling it gives no authority over the requester.
 *
 *  1. Any signed-in officer submits a request (category + short summary, about their own access or use of the system).
 *  2. It is routed by the requester's home unit to the NEAREST Technical Services post with a current holder, walking up
 *     the organisation (Station → District → Division / Formation → Headquarters).
 *  3. A System Administrator with `support.handle` over that unit takes it and records technical actions.
 *  4. An unresolved case is escalated to the post the current one reports to in the Technical Services structure.
 *  5. The requester sees the status and history throughout; 6. the case is resolved and closed with a recorded resolution.
 *
 * Boundary: the summary is limited to 300 characters and refuses operational, intelligence, investigation or
 * firearms content (excluded from ZPS-OMS). No attachments.
 */
import { z } from "zod";
import type { DB } from "../db/connection";
import { all, one, run, tx } from "../db/connection";
import { audit } from "./audit";
import { conflict, forbidden, invalid, newId, nextReference, notFound, notify, nowIso } from "./core";
import { type Actor, HQ_ID, can, requirePermission, scopeFor } from "./policy";

export const SUPPORT_CATEGORIES = { SIGN_IN: "Sign-in problem", ACCOUNT: "Account or password", DASHBOARD: "Dashboard not working", MODULE_USE: "Help using a module", ACCESS_CHANGE: "Access change needed", OTHER: "Other technical problem" } as const;
export type SupportCategory = keyof typeof SUPPORT_CATEGORIES;
export const SUPPORT_STATUS_LABEL: Record<string, string> = { OPEN: "Open", IN_PROGRESS: "In progress", ESCALATED: "Escalated", RESOLVED: "Resolved", CLOSED: "Closed" };

/** Content that never belongs in a technical support request (excluded from ZPS-OMS entirely). */
const EXCLUDED = /\b(informants?|surveillance|intelligence report|suspects?|investigations?|firearms?|ammunition|patrol routes?|gps|live location|tactical|deployment plan)\b/i;
const NOTE = z.string().trim().max(500).refine((v) => !EXCLUDED.test(v), "Technical support records must not contain operational, intelligence, investigation or firearms information.");

export const submitSchema = z.object({
  category: z.enum(Object.keys(SUPPORT_CATEGORIES) as [SupportCategory, ...SupportCategory[]]),
  summary: z.string().trim().min(10, "Describe the technical problem (at least 10 characters).").max(300)
    .refine((v) => !EXCLUDED.test(v), "Technical support requests must not contain operational, intelligence, investigation or firearms information. Describe only the technical problem."),
});

/** The unit whose Technical Services post handles requests from `unitId`: the nearest ancestor-or-self post with a holder. */
export async function supportUnitFor(db: DB, unitId: string): Promise<string> {
  const r = await one<{ id: string }>(db, `SELECT c.ancestor_id AS id FROM org_unit_closure c
      JOIN technical_posts tp ON tp.org_unit_id = c.ancestor_id AND tp.status = 'ACTIVE'
      JOIN technical_post_holders h ON h.post_id = tp.id AND h.ended_at IS NULL
      JOIN users u ON u.id = h.user_id AND u.status = 'ACTIVE'
     WHERE c.descendant_id = ? ORDER BY c.depth LIMIT 1`, unitId);
  return r?.id ?? HQ_ID;
}

/** The unit one level up the Technical Services structure from `unitId`, or null at the top. */
async function escalationUnit(db: DB, unitId: string): Promise<string | null> {
  const posts = await all<{ reports_to_post_id: string | null }>(db, "SELECT reports_to_post_id FROM technical_posts WHERE org_unit_id = ? AND status = 'ACTIVE' AND reports_to_post_id IS NOT NULL", unitId);
  for (const p of posts) {
    const up = await one<{ org_unit_id: string }>(db, "SELECT org_unit_id FROM technical_posts WHERE id = ? AND status = 'ACTIVE'", p.reports_to_post_id);
    if (up) return up.org_unit_id;
  }
  if (unitId === HQ_ID) return null;
  // No post here (routing fell through to a parent without one): the next post above in the organisation.
  const parent = await one<{ id: string }>(db, "SELECT ancestor_id AS id FROM org_unit_closure WHERE descendant_id = ? AND depth = 1", unitId);
  return parent ? supportUnitFor(db, parent.id) : HQ_ID;
}

async function requesterUnit(db: DB, actor: Actor): Promise<string> {
  const p = await one<{ u: string }>(db, "SELECT p.home_unit_id AS u FROM users x JOIN personnel_records p ON p.id = x.personnel_id WHERE x.id = ?", actor.userId);
  return p?.u ?? actor.assignments[0]?.orgUnitId ?? HQ_ID;
}

async function handlersOf(db: DB, unitId: string): Promise<string[]> {
  return (await all<{ id: string }>(db, `SELECT DISTINCT u.id FROM technical_posts tp JOIN technical_post_holders h ON h.post_id = tp.id AND h.ended_at IS NULL
      JOIN users u ON u.id = h.user_id AND u.status = 'ACTIVE' WHERE tp.org_unit_id = ? AND tp.status = 'ACTIVE'`, unitId)).map((r) => r.id);
}

async function event(db: DB, requestId: string, actorId: string, action: string, note: string | null, from?: string | null, to?: string | null) {
  await run(db, "INSERT INTO support_request_events (id, request_id, actor_id, action, note, from_unit_id, to_unit_id, created_at) VALUES (?,?,?,?,?,?,?,?)",
    newId("sre"), requestId, actorId, action, note, from ?? null, to ?? null, nowIso());
}

export async function submitSupportRequest(db: DB, actor: Actor, input: z.input<typeof submitSchema>) {
  const d = submitSchema.parse(input);
  const unit = await requesterUnit(db, actor);
  const supportUnit = await supportUnitFor(db, unit);
  const id = newId("srq");
  const t = nowIso();
  await tx(db, async (db) => {
    const ref = await nextReference(db, "SUP", "support_requests");
    await run(db, `INSERT INTO support_requests (id, reference, requester_id, requester_unit_id, category, summary, status, support_unit_id, created_at, updated_at) VALUES (?,?,?,?,?,?, 'OPEN', ?, ?, ?)`,
      id, ref, actor.userId, unit, d.category, d.summary, supportUnit, t, t);
    await event(db, id, actor.userId, "SUBMITTED", null, null, supportUnit);
    await audit(db, { actorId: actor.userId, action: "support.submit", category: "BUSINESS", entityType: "support_request", entityId: id, orgUnitId: supportUnit, details: { reference: ref, category: d.category } });
    for (const h of await handlersOf(db, supportUnit)) if (h !== actor.userId) await notify(db, h, "Technical support request", `${ref}: ${SUPPORT_CATEGORIES[d.category]}.`, `/app/support/${id}`);
  });
  return id;
}

export interface SupportRow { id: string; reference: string; category: SupportCategory; summary: string; status: string; support_unit_id: string; support_unit_name: string; requester_id: string; requester_name: string; handler_name: string | null; escalations: number; resolution: string | null; created_at: string; updated_at: string }
const SELECT = `SELECT r.*, o.name AS support_unit_name, q.display_name AS requester_name, h.display_name AS handler_name
  FROM support_requests r JOIN org_units o ON o.id = r.support_unit_id JOIN users q ON q.id = r.requester_id LEFT JOIN users h ON h.id = r.handler_id`;

export async function mySupportRequests(db: DB, actor: Actor): Promise<SupportRow[]> {
  return all<SupportRow>(db, `${SELECT} WHERE r.requester_id = ? ORDER BY r.created_at DESC LIMIT 200`, actor.userId);
}

/** Requests routed to units within the actor's technical-support scope (System Administrators only). */
export async function supportQueue(db: DB, actor: Actor): Promise<SupportRow[]> {
  await requirePermission(db, actor, "support.handle");
  const s = scopeFor(actor, "support.handle");
  if (s.national) return all<SupportRow>(db, `${SELECT} ORDER BY r.status = 'CLOSED', r.updated_at DESC LIMIT 300`);
  if (!s.units.length) return [];
  return all<SupportRow>(db, `${SELECT} WHERE r.support_unit_id IN (${s.units.map(() => "?").join(",")}) ORDER BY r.status = 'CLOSED', r.updated_at DESC LIMIT 300`, ...s.units);
}

const handles = (actor: Actor, r: { support_unit_id: string }) => can(actor, "support.handle", r.support_unit_id);

export async function getSupportRequest(db: DB, actor: Actor, id: string) {
  const r = await one<SupportRow>(db, `${SELECT} WHERE r.id = ?`, String(id ?? ""));
  if (!r || (r.requester_id !== actor.userId && !handles(actor, r))) {
    await audit(db, { actorId: actor.userId, action: "support.view", outcome: "DENIED", category: "SECURITY", entityType: "support_request", entityId: String(id ?? "") });
    throw notFound();
  }
  const events = await all<{ action: string; note: string | null; actor_name: string; from_name: string | null; to_name: string | null; created_at: string }>(db,
    `SELECT e.action, e.note, u.display_name AS actor_name, f.name AS from_name, t.name AS to_name, e.created_at FROM support_request_events e
       JOIN users u ON u.id = e.actor_id LEFT JOIN org_units f ON f.id = e.from_unit_id LEFT JOIN org_units t ON t.id = e.to_unit_id WHERE e.request_id = ? ORDER BY e.created_at, e.id`, r.id);
  return { request: r, events, canHandle: r.requester_id !== actor.userId && handles(actor, r) };
}

async function loadForHandler(db: DB, actor: Actor, id: string) {
  const r = await one<SupportRow>(db, `${SELECT} WHERE r.id = ?`, String(id ?? ""));
  if (!r) throw notFound();
  if (r.requester_id === actor.userId) throw forbidden("You cannot handle your own support request. Another System Administrator must.");
  if (!handles(actor, r)) {
    await audit(db, { actorId: actor.userId, action: "support.handle", outcome: "DENIED", category: "SECURITY", entityType: "support_request", entityId: r.id, details: { reason: "outside technical-support scope" } });
    throw notFound();
  }
  if (r.status === "CLOSED") throw conflict("This support request is closed.");
  return r;
}

export async function takeSupportRequest(db: DB, actor: Actor, id: string) {
  const r = await loadForHandler(db, actor, id);
  if (r.status === "RESOLVED") throw conflict("This request is resolved; the requester can reopen it.");
  await tx(db, async (db) => {
    await run(db, "UPDATE support_requests SET status = 'IN_PROGRESS', handler_id = ?, updated_at = ? WHERE id = ?", actor.userId, nowIso(), r.id);
    await event(db, r.id, actor.userId, "TAKEN", null);
    await audit(db, { actorId: actor.userId, action: "support.take", category: "BUSINESS", entityType: "support_request", entityId: r.id, orgUnitId: r.support_unit_id });
    await notify(db, r.requester_id, "Support request in progress", `${r.reference} is being handled by Technical Services.`, `/app/support/${r.id}`);
  });
}

export async function recordSupportAction(db: DB, actor: Actor, id: string, note: string) {
  const r = await loadForHandler(db, actor, id);
  const n = NOTE.parse(note);
  if (n.length < 5) throw invalid("Record the technical action taken.");
  await tx(db, async (db) => {
    await run(db, "UPDATE support_requests SET status = IF(status = 'RESOLVED', status, 'IN_PROGRESS'), handler_id = COALESCE(handler_id, ?), updated_at = ? WHERE id = ?", actor.userId, nowIso(), r.id);
    await event(db, r.id, actor.userId, "ACTION", n);
    await audit(db, { actorId: actor.userId, action: "support.action", category: "BUSINESS", entityType: "support_request", entityId: r.id, orgUnitId: r.support_unit_id });
  });
}

export async function escalateSupportRequest(db: DB, actor: Actor, id: string, note: string) {
  const r = await loadForHandler(db, actor, id);
  const n = NOTE.parse(note);
  if (n.length < 5) throw invalid("Record why the request is escalated.");
  const to = await escalationUnit(db, r.support_unit_id);
  if (!to || to === r.support_unit_id) throw conflict("This request is already with Headquarters Technical Services, the top of the Technical Services support structure.");
  await tx(db, async (db) => {
    await run(db, "UPDATE support_requests SET status = 'ESCALATED', support_unit_id = ?, handler_id = NULL, escalations = escalations + 1, updated_at = ? WHERE id = ?", to, nowIso(), r.id);
    await event(db, r.id, actor.userId, "ESCALATED", n, r.support_unit_id, to);
    await audit(db, { actorId: actor.userId, action: "support.escalate", category: "BUSINESS", entityType: "support_request", entityId: r.id, orgUnitId: to, details: { from: r.support_unit_id, to } });
    for (const h of await handlersOf(db, to)) if (h !== r.requester_id) await notify(db, h, "Escalated technical support request", `${r.reference} was escalated to your Technical Services post.`, `/app/support/${r.id}`);
    await notify(db, r.requester_id, "Support request escalated", `${r.reference} was escalated within Technical Services.`, `/app/support/${r.id}`);
  });
  return to;
}

export async function resolveSupportRequest(db: DB, actor: Actor, id: string, resolution: string) {
  const r = await loadForHandler(db, actor, id);
  const n = NOTE.parse(resolution);
  if (n.length < 5) throw invalid("Record the resolution.");
  await tx(db, async (db) => {
    await run(db, "UPDATE support_requests SET status = 'RESOLVED', resolution = ?, handler_id = COALESCE(handler_id, ?), updated_at = ? WHERE id = ?", n, actor.userId, nowIso(), r.id);
    await event(db, r.id, actor.userId, "RESOLVED", n);
    await audit(db, { actorId: actor.userId, action: "support.resolve", category: "BUSINESS", entityType: "support_request", entityId: r.id, orgUnitId: r.support_unit_id });
    await notify(db, r.requester_id, "Support request resolved", `${r.reference} was resolved. Close it, or reopen it if the problem continues.`, `/app/support/${r.id}`);
  });
}

/** The requester confirms and closes a resolved request, or reopens it. */
export async function requesterDecision(db: DB, actor: Actor, id: string, decision: "CLOSE" | "REOPEN") {
  const r = await one<SupportRow>(db, `${SELECT} WHERE r.id = ?`, String(id ?? ""));
  if (!r || r.requester_id !== actor.userId) throw notFound();
  if (decision === "CLOSE" && !["RESOLVED", "OPEN"].includes(r.status)) throw conflict("Only an open or resolved request can be closed by the requester.");
  if (decision === "REOPEN" && r.status !== "RESOLVED") throw conflict("Only a resolved request can be reopened.");
  const t = nowIso();
  await tx(db, async (db) => {
    if (decision === "CLOSE") await run(db, "UPDATE support_requests SET status = 'CLOSED', closed_at = ?, updated_at = ? WHERE id = ?", t, t, r.id);
    else await run(db, "UPDATE support_requests SET status = 'IN_PROGRESS', updated_at = ? WHERE id = ?", t, r.id);
    await event(db, r.id, actor.userId, decision === "CLOSE" ? "CLOSED" : "REOPENED", null);
    await audit(db, { actorId: actor.userId, action: decision === "CLOSE" ? "support.close" : "support.reopen", category: "BUSINESS", entityType: "support_request", entityId: r.id });
  });
}
