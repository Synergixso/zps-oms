/**
 * Local platform-owner administration (DEC-099). Never exposed as an application route.
 *
 *   npm run owner -- bootstrap [--login platform.owner]   creates the primary owner if none exists
 *   npm run owner -- recover                              new random password for the EXISTING owner (no new account)
 *
 * The one-time password is written ONLY to beta/credentials/OWNER_CREDENTIAL.local.txt (git-ignored, access restricted to
 * the current Windows user) — never to the console, a log, the repository or the database in clear. Change it at the
 * first sign-in, then delete the file. Both operations are audited (owner.bootstrap / owner.recovery).
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createPool } from "../src/server/db/connection.ts";
import { bootstrapOwner, recoverOwner } from "../src/server/domain/owner.ts";

const [cmd, ...rest] = process.argv.slice(2);
const url = process.env.DATABASE_URL ?? "";
if (!/\/zps_oms_[a-z0-9_]+(\?|$)/.test(url)) { console.error("Refused: DATABASE_URL must point at a local zps_oms_* database."); process.exit(2); }
if (cmd !== "bootstrap" && cmd !== "recover") { console.error("Usage: npm run owner -- bootstrap [--login <id>] | recover"); process.exit(2); }

const pool = createPool(url);
const conn = await pool.getConnection();
let out: { login: string; password?: string; created?: boolean };
try {
  await conn.beginTransaction();
  out = cmd === "bootstrap" ? await bootstrapOwner(conn, rest[rest.indexOf("--login") + 1] && rest.includes("--login") ? rest[rest.indexOf("--login") + 1] : "platform.owner") : await recoverOwner(conn);
  await conn.commit();
} catch (e) {
  await conn.rollback();
  console.error(`Refused: ${(e as Error).message}`);
  process.exit(1);
} finally {
  conn.release();
  await pool.end();
}
if (!out.password) { console.log(`A platform owner already exists (login identifier: ${out.login}). Use "recover" to issue a new password to it.`); process.exit(0); }
const dir = path.join("beta", "credentials");
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, "OWNER_CREDENTIAL.local.txt");
fs.writeFileSync(file, `ZPS-OMS platform owner — ${cmd} at ${new Date().toISOString()}\nLogin identifier: ${out.login}\nOne-time password: ${out.password}\nChange it at first sign-in, then delete this file.\n`, { encoding: "utf8", mode: 0o600 });
if (process.platform === "win32") {
  try { execFileSync("icacls", [file, "/inheritance:r", "/grant:r", `${process.env.USERNAME}:F`], { stdio: "ignore" }); } catch { console.error("Warning: restrict the file's access control list manually."); }
}
console.log(`Owner ${cmd} complete for login identifier "${out.login}". The one-time password is in ${file} (restricted to the current user).`);
