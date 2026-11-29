import fs from "node:fs";

/** Synthetic e2e database URL: DATABASE_URL_TEST with the database renamed to zps_oms_e2e. */
export function e2eDatabaseUrl(): string {
  let url = process.env.DATABASE_URL_TEST;
  if (!url && fs.existsSync(".env.local")) {
    for (const line of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
      const m = line.match(/^DATABASE_URL_TEST=(.*)$/);
      if (m) url = m[1].trim();
    }
  }
  if (!url) throw new Error("DATABASE_URL_TEST is not set (see .env.example).");
  return url.replace(/\/[^/?]+(\?.*)?$/, "/zps_oms_e2e$1");
}

export const DEV_PASSWORD = "ZpsDemo!2026";

/**
 * The sign-in identifier of a synthetic account (DEC-096): its officer's service number, looked up in the e2e database
 * by the account handle the specs name. Every account signs in with a service number; there is no username sign-in.
 */
const cache = new Map<string, string>();
export async function serviceNumberOf(username: string): Promise<string> {
  const hit = cache.get(username);
  if (hit) return hit;
  const mysql = await import("mysql2/promise");
  const db = await mysql.createConnection({ uri: e2eDatabaseUrl() });
  try {
    const [rows] = await db.query("SELECT p.service_number AS s FROM users u JOIN personnel_records p ON p.id = u.personnel_id WHERE u.username = ?", [username]);
    const s = (rows as Array<{ s: string }>)[0]?.s;
    if (!s) throw new Error(`no service number for ${username}`);
    cache.set(username, s);
    return s;
  } finally {
    await db.end();
  }
}
