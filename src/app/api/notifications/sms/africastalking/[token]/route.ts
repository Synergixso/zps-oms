/**
 * Africa's Talking SMS delivery-report callback (DEC-107).
 *
 * Africa's Talking POSTs delivery reports as application/x-www-form-urlencoded (fields id, status, phoneNumber,
 * networkCode, failureReason). Its documentation describes no request signature, so the callback URL configured in the
 * Africa's Talking dashboard carries a long random secret (ZPS_SMS_CALLBACK_TOKEN), compared in constant time. A wrong
 * or missing token gets a 404, as does any request when no token is configured. The body is size-limited, only the
 * documented fields are read, and unknown message ids are ignored without revealing whether they exist.
 */
import crypto from "node:crypto";
import { getDb } from "@/server/db/connection";
import { recordAfricasTalkingReport } from "@/server/domain/notifications";

export const dynamic = "force-dynamic";

function tokenMatches(given: string): boolean {
  const expected = process.env.ZPS_SMS_CALLBACK_TOKEN ?? "";
  if (expected.length < 32) return false; // not configured, or too short to be a secret
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!tokenMatches(token)) return new Response("Not found", { status: 404 });
  const text = (await req.text()).slice(0, 4096);
  const form = new URLSearchParams(text);
  await recordAfricasTalkingReport(getDb(), {
    id: form.get("id") ?? undefined, status: form.get("status") ?? undefined, failureReason: form.get("failureReason") ?? undefined,
  });
  return new Response("OK", { status: 200, headers: { "content-type": "text/plain" } });
}
