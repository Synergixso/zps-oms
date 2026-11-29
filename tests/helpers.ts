import type { Pool, PoolConnection } from "mysql2/promise";
import { afterAll } from "vitest";
import { createPool, withRollback, type DB } from "@/server/db/connection";
import { loadActor, type Actor } from "@/server/domain/policy";
import { testDatabaseUrl } from "./env";

let pool: Pool | undefined;
afterAll(async () => {
  await pool?.end();
  pool = undefined;
});

/** Runs a test body against the seeded test database inside a transaction that is always rolled back. */
export function withDb<T>(fn: (db: PoolConnection) => Promise<T>): Promise<T> {
  pool ??= createPool(testDatabaseUrl());
  return withRollback(pool, fn);
}

export async function actor(db: DB, id: string): Promise<Actor> {
  const a = await loadActor(db, id);
  if (!a) throw new Error(`actor ${id} not active`);
  return a;
}

/** The sign-in identifier of a synthetic account: its officer's service number (DEC-096). Looked up by account handle. */
export async function serviceNumberOf(db: DB, username: string): Promise<string> {
  const { one } = await import("@/server/db/connection");
  const r = await one<{ s: string }>(db, "SELECT p.service_number AS s FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.username = ?", username);
  if (!r) throw new Error(`no service number for ${username}`);
  return r.s;
}

/** Links a test-created synthetic account to a serving synthetic officer record without an account (DEC-096). */
export async function linkSyntheticOfficer(db: DB, userId: string): Promise<void> {
  const { one, run } = await import("@/server/db/connection");
  const p = await one<{ id: string }>(db, "SELECT p.id FROM personnel_records p LEFT JOIN users u ON u.personnel_id = p.id WHERE u.id IS NULL AND p.employment_status = 'SERVING' AND p.synthetic = 1 ORDER BY p.id DESC LIMIT 1");
  if (!p) throw new Error("no unlinked synthetic officer record");
  await run(db, "UPDATE users SET personnel_id = ? WHERE id = ?", p.id, userId);
}
