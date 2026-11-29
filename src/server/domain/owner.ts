/**
 * Platform ownership (beta environment reset directive of 29 Nov 2026; DEC-099).
 *
 * The developer-owner holds the ONE primary platform owner account: the highest authority over the SOFTWARE platform
 * (configuration, role catalogue, accounts, technical settings). It is not a Police rank, appointment or command office
 * and never appears in the Police command structure: the Inspector General remains the highest Police command authority.
 *
 *  - Exactly one owner: a stored unique key on `users` admits at most one `is_platform_owner` row.
 *  - The owner is a platform identity, not a Police officer: no personnel record and no fabricated service number. It
 *    signs in with its owner login identifier (auth.authenticate); every other account signs in by service number.
 *  - Nobody can grant Superadmin, create another owner or transfer ownership through the application.
 *  - No other account can suspend, deactivate, remove, unlock, end the sessions of, reset the password of, delegate to,
 *    review or change the roles of the owner account (`refuseOwnerTarget`). Refusals are audited as security events.
 *  - Provisioning and recovery are LOCAL operations only (scripts/owner.mts), never application routes: recovery resets
 *    the owner's own credential with a random password; it never creates a second account with equivalent authority.
 *  - No password or secret is stored in source, migrations or the repository: credentials are generated at run time.
 */
import crypto from "node:crypto";
import type { DB } from "../db/connection";
import { one, run } from "../db/connection";
import { audit } from "./audit";
import { forbidden, invalid, nowIso } from "./core";
import { hashPassword } from "./auth";
import { HQ_ID, type Actor } from "./policy";
import { isProduction } from "../lib/environment";

export const OWNER_ID = "u_platform_owner";
export const OWNER_DISPLAY_NAME = "Platform Owner (Synergix Solutions)";
export const OWNER_POSITION = "Primary platform owner (Superadmin) — not a Police rank or appointment";

/** A random password for generated credentials: 24 characters, four character classes, no ambiguous characters. */
export function strongPassword(length = 24): string {
  const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "!#%+=?@^*-"];
  const all = sets.join("");
  const pick = (s: string) => s[crypto.randomInt(s.length)];
  const chars = [...sets.map(pick), ...Array.from({ length: length - sets.length }, () => pick(all))];
  for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join("");
}

export async function ownerAccount(db: DB) {
  return one<{ id: string; username: string; status: string; display_name: string }>(db,
    "SELECT id, username, status, display_name FROM users WHERE is_platform_owner = 1");
}

export async function isOwner(db: DB, userId: string): Promise<boolean> {
  return Boolean(await one(db, "SELECT id FROM users WHERE id = ? AND is_platform_owner = 1", userId));
}

/** Refuses any account-management action on the owner account by another account (DEC-099). */
export async function refuseOwnerTarget(db: DB, actor: Actor, userId: string, action: string) {
  if (userId === actor.userId || !(await isOwner(db, userId))) return;
  await audit(db, { actorId: actor.userId, action, outcome: "DENIED", category: "SECURITY", entityType: "user", entityId: userId, details: { reason: "owner_protected" } });
  throw forbidden("The primary platform owner account is protected. No other account can change its status, credentials, sessions or access.");
}

/** Superadmin is the owner's authority only: it is never granted through the application (DEC-099). */
export async function refuseSuperadminGrant(db: DB, actor: Actor, userId: string, roleCode: string) {
  if (roleCode !== "SUPERADMIN") return;
  await audit(db, { actorId: actor.userId, action: "iam.grant.assign", outcome: "DENIED", category: "SECURITY", entityType: "user", entityId: userId, details: { reason: "superadmin_reserved", role: roleCode } });
  throw forbidden("Superadmin authority belongs only to the primary platform owner. It cannot be granted to another account, and ownership cannot be transferred in the application.");
}

const LOGIN = /^[a-z][a-z0-9._-]{2,40}$/;

/**
 * Local owner bootstrap: creates the primary owner if there is none. Returns the one-time password (never stored in
 * clear; the caller shows it once to the developer-owner). Refused when an owner already exists.
 */
export async function bootstrapOwner(db: DB, login: string): Promise<{ created: boolean; login: string; password?: string }> {
  const existing = await ownerAccount(db);
  if (existing) return { created: false, login: existing.username };
  if (!LOGIN.test(login) || /^syn-/i.test(login)) throw invalid("The owner login identifier must be 3–41 lower-case letters, digits, dots, hyphens or underscores, and must not look like a service number.");
  if (await one(db, "SELECT id FROM users WHERE username = ?", login)) throw invalid("That login identifier is already used by another account.");
  const password = strongPassword();
  const t = nowIso();
  await run(db, `INSERT INTO users (id, username, personnel_id, display_name, position_title, status, password_hash, password_changed_at, must_change_password, synthetic, is_platform_owner, created_at)
                 VALUES (?,?, NULL, ?, ?, 'ACTIVE', ?, ?, 1, ?, 1, ?)`, OWNER_ID, login, OWNER_DISPLAY_NAME, OWNER_POSITION, await hashPassword(password), t, isProduction() ? 0 : 1, t);
  const max = await one<{ m: string | null }>(db, "SELECT MAX(user_ref) AS m FROM users");
  await run(db, "UPDATE users SET user_ref = ? WHERE id = ?", `USR-${String((max?.m ? Number(max.m.slice(4)) : 0) + 1).padStart(6, "0")}`, OWNER_ID);
  await run(db, "INSERT INTO role_assignments (id, user_id, role_code, org_unit_id, valid_from, justification, granted_by, created_at) VALUES (?,?, 'SUPERADMIN', ?, ?, ?, NULL, ?)",
    "asg_platform_owner", OWNER_ID, HQ_ID, t, "Primary platform owner — local owner bootstrap (DEC-099). Not a Police appointment.", t);
  await audit(db, { actorId: null, action: "owner.bootstrap", category: "SECURITY", entityType: "user", entityId: OWNER_ID, details: { login, method: "local-cli" } });
  return { created: true, login, password };
}

/**
 * Local owner recovery: issues a new random password to the EXISTING owner account, ends its sessions, clears any
 * lockout and restores its Superadmin assignment if it is missing. Never creates another account. Audited.
 */
export async function recoverOwner(db: DB): Promise<{ login: string; password: string }> {
  const owner = await ownerAccount(db);
  if (!owner) throw invalid("There is no platform owner to recover. Run the owner bootstrap instead.");
  const password = strongPassword();
  const t = nowIso();
  await run(db, "UPDATE users SET password_hash = ?, password_changed_at = ?, must_change_password = 1, password_issued_by = NULL, failed_logins = 0, locked_until = NULL, status = 'ACTIVE', status_reason = NULL WHERE id = ?",
    await hashPassword(password), t, owner.id);
  const sessions = await run(db, "DELETE FROM sessions WHERE user_id = ?", owner.id);
  const root = await one(db, "SELECT id FROM role_assignments WHERE user_id = ? AND role_code = 'SUPERADMIN' AND revoked_at IS NULL", owner.id);
  if (!root) {
    await run(db, "INSERT INTO role_assignments (id, user_id, role_code, org_unit_id, valid_from, justification, granted_by, created_at) VALUES (?,?, 'SUPERADMIN', ?, ?, ?, NULL, ?)",
      `asg_owner_${Date.now().toString(36)}`, owner.id, HQ_ID, t, "Primary platform owner — Superadmin restored by local owner recovery (DEC-099).", t);
  }
  await audit(db, { actorId: null, action: "owner.recovery", category: "SECURITY", entityType: "user", entityId: owner.id, details: { method: "local-cli", sessionsEnded: sessions.changes, superadminRestored: !root } });
  return { login: owner.username, password };
}
