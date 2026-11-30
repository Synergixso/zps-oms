/**
 * Encrypted secrets store for provider credentials (DEC-110).
 *
 * Why: the platform owner must be able to enter an API key on the configuration page, but credentials may not be
 * stored as ordinary settings. Values are encrypted with AES-256-GCM (authenticated encryption: tampering is detected)
 * under a 32-byte master key held only in the environment (ZPS_SECRETS_KEY, base64 or hex). The database holds the
 * ciphertext, IV, authentication tag and a 4-character hint; it cannot be decrypted without the master key, which
 * never enters the database, logs, pages or GitHub.
 *
 * Resolution order for a secret: the encrypted store (when the master key is set and a value is stored), then the
 * named environment variable. Plain values are returned only to server-side integration code — never to a page.
 */
import crypto from "node:crypto";
import type { DB } from "../db/connection";
import { one, run } from "../db/connection";

/** The master key, or null when ZPS_SECRETS_KEY is absent or not exactly 32 bytes. */
export function masterKey(env: Record<string, string | undefined> = process.env): Buffer | null {
  const raw = env.ZPS_SECRETS_KEY?.trim();
  if (!raw) return null;
  const buf = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  return buf.length === 32 ? buf : null;
}

export const hintOf = (value: string) => (value.length <= 8 ? "••••" : `…${value.slice(-4)}`);

export function encrypt(value: string, key: Buffer) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(value, "utf8"), c.final()]);
  return { ciphertext: ct.toString("base64"), iv: iv.toString("hex"), authTag: c.getAuthTag().toString("hex") };
}
export function decrypt(row: { ciphertext: string; iv: string; auth_tag: string }, key: Buffer): string {
  const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(row.iv, "hex"));
  d.setAuthTag(Buffer.from(row.auth_tag, "hex"));
  return Buffer.concat([d.update(Buffer.from(row.ciphertext, "base64")), d.final()]).toString("utf8");
}

/** Server-side only: the secret's value from the store, else from `envName`, else null. */
export async function getSecret(db: DB, name: string, envName: string): Promise<string | null> {
  const key = masterKey();
  if (key) {
    const row = await one<{ ciphertext: string; iv: string; auth_tag: string }>(db, "SELECT ciphertext, iv, auth_tag FROM secret_store WHERE name = ?", name);
    if (row) {
      try { return decrypt(row, key); } catch { /* wrong master key or tampered row: fall back to the environment */ }
    }
  }
  return process.env[envName]?.trim() || null;
}

/** Where a secret comes from and its hint — safe to show on a page. */
export async function secretStatus(db: DB, name: string, envName: string): Promise<{ source: "STORE" | "ENV" | null; hint: string | null; updatedAt: string | null }> {
  const row = masterKey() ? await one<{ hint: string; updated_at: string }>(db, "SELECT hint, updated_at FROM secret_store WHERE name = ?", name) : null;
  if (row) return { source: "STORE", hint: row.hint, updatedAt: row.updated_at };
  const env = process.env[envName]?.trim();
  return env ? { source: "ENV", hint: hintOf(env), updatedAt: null } : { source: null, hint: null, updatedAt: null };
}

/** Stores (or, with an empty value, removes) an encrypted secret. Authorisation and audit are the caller's duty. */
export async function storeSecret(db: DB, name: string, value: string, userId: string): Promise<{ hint: string | null }> {
  if (!value) { await run(db, "DELETE FROM secret_store WHERE name = ?", name); return { hint: null }; }
  const key = masterKey();
  if (!key) throw new Error("ZPS_SECRETS_KEY is not set (32 bytes, base64 or hex): secrets cannot be stored encrypted. Set the environment variable instead.");
  const e = encrypt(value, key);
  const hint = hintOf(value);
  await run(db, `INSERT INTO secret_store (name, ciphertext, iv, auth_tag, hint, updated_by, updated_at) VALUES (?,?,?,?,?,?,?)
                 ON DUPLICATE KEY UPDATE ciphertext = VALUES(ciphertext), iv = VALUES(iv), auth_tag = VALUES(auth_tag), hint = VALUES(hint), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
    name, e.ciphertext, e.iv, e.authTag, hint, userId, new Date().toISOString());
  return { hint };
}
