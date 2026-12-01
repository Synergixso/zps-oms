/**
 * Migration certification (v0.24): installs the schema and reference data on an EMPTY synthetic database, runs the
 * whole bootstrap a second time to prove it is idempotent, and checks organisational integrity (every active unit
 * and officer account resolves to Service Headquarters). Used by CI and before a release.
 *
 * Usage: DATABASE_URL=mysql://…/zps_oms_<name> node --experimental-transform-types --import ./scripts/ts-register.mjs scripts/verify-migrations.mts
 * Refuses any database whose name does not start with zps_oms_ (it drops and recreates it). Exits 1 on failure.
 */
import { recreateDatabase } from "../src/server/db/migrate.ts";
import { bootstrap } from "../src/server/db/bootstrap.ts";
import { createPool, one } from "../src/server/db/connection.ts";
import { membershipIntegrity } from "../src/server/domain/registration.ts";

const url = process.env.DATABASE_URL ?? "";
if (!/\/zps_oms_[a-z0-9_]+$/.test(url)) throw new Error("DATABASE_URL must name a synthetic zps_oms_* database (it is dropped and recreated).");
const t0 = Date.now();
await recreateDatabase(url);
const first = await bootstrap(url);
const second = await bootstrap(url);
const db = createPool(url);
try {
  const migrations = Number((await one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM schema_migrations"))?.n ?? 0);
  const integrity = await membershipIntegrity(db);
  const report = {
    migrationsApplied: first.applied.length, seedSteps: first.seedSteps.length, schemaMigrationsRecorded: migrations,
    rerunMigrationsApplied: second.applied.length, rerunSeedSteps: second.seedSteps.length,
    unitsChecked: integrity.unitsChecked, unrootedUnits: integrity.unrootedUnits, accountsChecked: integrity.accountsChecked,
    accountsWithoutRootedMembership: integrity.accountsWithoutRootedMembership.length, ms: Date.now() - t0,
  };
  console.log(JSON.stringify(report, null, 2));
  const ok = report.migrationsApplied > 0 && report.rerunMigrationsApplied === 0 && report.rerunSeedSteps === 0 && report.unrootedUnits.length === 0 && report.accountsWithoutRootedMembership === 0;
  if (!ok) { console.error("Migration certification FAILED."); process.exitCode = 1; }
} finally {
  await db.end();
}
