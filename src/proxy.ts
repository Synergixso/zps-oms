import { NextResponse, type NextRequest } from "next/server";
import { newNonce, pageCsp } from "@/server/lib/csp";
import { X_ROBOTS_NOINDEX, isIndexablePath } from "@/server/lib/seo";

/**
 * Runs before every page request:
 * - issues a per-request CSP nonce (request header `x-nonce` and the `Content-Security-Policy` request
 *   header, from which Next.js stamps its own scripts; the same policy goes on the response);
 * - passes the request path to server components so the session guard can enforce a forced password change;
 * - sends `X-Robots-Tag: noindex, nofollow` on every page except the listed public pages (DEC-116, fail closed).
 * API routes and static assets are excluded; they get a non-page policy from next.config.ts.
 */
export function proxy(req: NextRequest) {
  // Stored documents carry their own stricter policy (sandbox, nothing loads): do not replace it with the page policy.
  if (req.nextUrl.pathname.startsWith("/app/correspondence/files/")) {
    const headers = new Headers(req.headers);
    headers.set("x-zps-path", req.nextUrl.pathname);
    const res = NextResponse.next({ request: { headers } });
    res.headers.set("X-Robots-Tag", X_ROBOTS_NOINDEX);
    return res;
  }
  const nonce = newNonce();
  const csp = pageCsp(nonce, process.env.NODE_ENV === "development");
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  headers.set("x-zps-path", req.nextUrl.pathname);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("Content-Security-Policy", csp);
  if (!isIndexablePath(req.nextUrl.pathname)) res.headers.set("X-Robots-Tag", X_ROBOTS_NOINDEX);
  return res;
}

export const config = {
  matcher: [
    {
      // Every page; not API routes, build assets or public files (paths with a file extension).
      // Prefetches are included: the password-change guard relies on x-zps-path for every /app request.
      source: "/((?!api/|_next/static|_next/image|favicon\\.ico|.*\\.[a-z0-9]+$).*)",
    },
  ],
};
