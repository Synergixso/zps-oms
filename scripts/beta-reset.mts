/**
 * Beta environment reset and fresh synthetic account provisioning (DEC-100). LOCAL beta use only.
 *
 *   npm run beta:reset -- --confirm-beta-reset [--owner-login platform.owner]
 *
 * Safety: refuses production, any database not named zps_oms_*, the unit-test and e2e databases, and any database that
 * holds a non-synthetic account or personnel record. Runs in ONE transaction (all or nothing). Takes no backup of the
 * removed accounts (owner instruction). Writes:
 *   beta/credentials/BETA_CREDENTIALS.local.md — PRIVATE, git-ignored, access restricted to the current Windows user:
 *     login identifier, account, role, office, scope and temporary password of every new account;
 *   docs/presentation/BETA_ACCOUNT_MATRIX.md — committed coverage matrix WITHOUT passwords or service numbers.
 * Prints counts only: no password or service number is written to the console or a log.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createPool } from "../src/server/db/connection.ts";
import { resetBetaEnvironment, type BetaAccount } from "../src/server/db/beta-reset.ts";
import { ROLE_BY_CODE } from "../src/server/domain/catalogue.ts";

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
if (!args.includes("--confirm-beta-reset")) { console.error("Refused: pass --confirm-beta-reset to remove every beta account and provision fresh ones."); process.exit(2); }
const url = process.env.DATABASE_URL ?? "";
const dbName = url.match(/\/([a-z0-9_]+)(\?|$)/)?.[1] ?? "";
if (!/^zps_oms_[a-z0-9_]+$/.test(dbName)) { console.error("Refused: DATABASE_URL must point at a local zps_oms_* database."); process.exit(2); }
if (/_(test|e2e)(_|$)/.test(dbName)) { console.error(`Refused: ${dbName} is a regression-test database; the beta reset applies to the beta (development) database only.`); process.exit(2); }
if ((process.env.ZPS_ENVIRONMENT ?? "").toLowerCase() === "production") { console.error("Refused: production environment."); process.exit(2); }

const pool = createPool(url);
const conn = await pool.getConnection();
let accounts: BetaAccount[] = [];
try {
  await conn.beginTransaction();
  const r = await resetBetaEnvironment(conn, { ownerLogin: flag("--owner-login") ?? "platform.owner" });
  await conn.commit();
  accounts = r.accounts;
  console.log(JSON.stringify({ database: dbName, removedAccounts: r.removedAccounts, deletedAccounts: r.deletedAccounts, historicalReferences: r.historicalReferences,
    sessionsEnded: r.sessionsEnded, deletedPersonnel: r.deletedPersonnel, unlinkedPersonnel: r.unlinkedPersonnel, createdTechnicalPosts: r.createdPosts.length,
    ownerCreated: r.ownerCreated, accountsCreated: r.accounts.length }, null, 2));
} catch (e) {
  await conn.rollback();
  console.error(`Beta reset rolled back: ${(e as Error).message}`);
  process.exit(1);
} finally {
  conn.release();
}

// Names for the documents.
const units = new Map(((await pool.query("SELECT id, name FROM org_units"))[0] as Array<{ id: string; name: string }>).map((u) => [u.id, u.name.replace(/ \(synthetic\)$/, "")]));
const ranks = new Map(((await pool.query("SELECT code, name FROM ranks"))[0] as Array<{ code: string; name: string }>).map((r) => [r.code, r.name]));
await pool.end();
const cell = (s: string | null | undefined) => (s ?? "—").replace(/\|/g, "/");
const roleText = (a: BetaAccount) => a.roles.map((r) => ROLE_BY_CODE[r.role]?.name ?? r.role).join("; ") || "Office only (no application role)";
const scopeText = (a: BetaAccount) => a.roles.map((r) => {
  const cov = Object.values(ROLE_BY_CODE[r.role]?.permissions ?? {});
  const national = r.unit === "org_hq" && cov.includes("NATIONAL");
  return `${national ? "National" : cov.includes("SUBTREE") ? "Subtree of" : "Unit"}${national ? "" : ` ${units.get(r.unit) ?? r.unit}`}`;
}).join("; ") || (a.office ? `Office: ${units.get(a.unit) ?? a.unit}` : "—");

// Private manifest -------------------------------------------------------------------------------------------------
const dir = path.join("beta", "credentials");
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, "BETA_CREDENTIALS.local.md");
const lines = [
  "# ZPS-OMS beta credentials — PRIVATE (synthetic beta accounts only)",
  "",
  `Generated ${new Date().toISOString()} against \`${dbName}\` by \`npm run beta:reset\`. Git-ignored; access restricted to the current Windows user.`,
  "Never copy these into GitHub, issues, documentation, chat or logs. Every temporary password must be changed at first sign-in.",
  "Police accounts sign in with the **service number** in the Login column; the platform owner signs in with its owner login identifier.",
  "",
  "| # | Account ID | Login (service number / owner ID) | Display name | Rank | SN category | Application role | Office / post | Unit | Reports to | Scope | Temporary password |",
  "|---|---|---|---|---|---|---|---|---|---|---|---|",
  ...accounts.map((a, i) => `| ${i + 1} | ${a.id} | \`${a.login}\` | ${cell(a.displayName)} | ${cell(a.rank ? ranks.get(a.rank) ?? a.rank : "Not a Police rank")} | ${cell(a.category)} | ${cell(roleText(a))} | ${cell(a.officeTitle ?? (a.techPost ? `Technical post ${a.techPost}` : null))} | ${cell(units.get(a.unit))} | ${cell(a.reportsTo)} | ${cell(scopeText(a))} | \`${a.password}\` |`),
  "",
];
fs.writeFileSync(file, lines.join("\n"), { encoding: "utf8", mode: 0o600 });
if (process.platform === "win32") {
  try {
    execFileSync("icacls", [file, "/inheritance:r", "/grant:r", `${process.env.USERNAME}:F`], { stdio: "ignore" });
  } catch { console.error("Warning: could not restrict the manifest's access control list; restrict it manually."); }
}
console.log(`Private credential manifest: ${file} (${accounts.length} accounts)`);

// Committed coverage matrix (no passwords, no service numbers) --------------------------------------------------------
const byRole = new Map<string, number>();
for (const a of accounts) for (const r of a.roles) byRole.set(r.role, (byRole.get(r.role) ?? 0) + 1);
const officeOnly = accounts.filter((a) => !a.roles.length).length;
const doc = [
  "# Beta account matrix (synthetic beta environment)",
  "",
  "> Generated by `npm run beta:reset` (DEC-100). Synthetic beta accounts only. **No passwords and no service numbers appear here**: they are in the",
  "> private, git-ignored manifest `beta/credentials/BETA_CREDENTIALS.local.md` on the developer's machine. Regenerated on every reset.",
  "",
  `Accounts: **${accounts.length}** (owner ${accounts.filter((a) => a.kind === "OWNER").length}, command offices ${accounts.filter((a) => a.kind === "OFFICE").length}, Technical Services posts ${accounts.filter((a) => a.kind === "TECHNICAL").length}, role-based ${accounts.filter((a) => a.kind === "ROLE").length}). Office-only accounts (an office, no application role): ${officeOnly}.`,
  "",
  "## Accounts by application role",
  "",
  "| No. | Role | Accounts |",
  "|---|---|---|",
  ...Object.values(ROLE_BY_CODE).sort((a, b) => a.no - b.no).map((r) => `| ${String(r.no).padStart(2, "0")} | ${r.name} | ${byRole.get(r.code) ?? 0} |`),
  "",
  "## Accounts",
  "",
  "| # | Account ID | Display name | Rank | SN category | Application role | Office / post | Unit | Reports to | Scope | Status |",
  "|---|---|---|---|---|---|---|---|---|---|---|",
  ...accounts.map((a, i) => `| ${i + 1} | ${a.id} | ${cell(a.displayName)} | ${cell(a.rank ? ranks.get(a.rank) ?? a.rank : "Not a Police rank")} | ${cell(a.category)} | ${cell(roleText(a))} | ${cell(a.officeTitle ?? (a.techPost ? `Technical post ${a.techPost}` : null))} | ${cell(units.get(a.unit))} | ${cell(a.reportsTo)} | ${cell(scopeText(a))} | Active — temporary password, change at first sign-in |`),
  "",
];
fs.writeFileSync(path.join("docs", "presentation", "BETA_ACCOUNT_MATRIX.md"), doc.join("\n"), "utf8");
console.log("Coverage matrix: docs/presentation/BETA_ACCOUNT_MATRIX.md");
