// POST /api/auth/sign-out
// Destroys the session and clears the cookie.

import { clearSessionCookie, destroySession, SESSION_COOKIE_NAME } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function readSessionTokenFromCookie(req: Request): string | undefined {
  const cookie = req.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE_NAME) return rest.join("=");
  }
  return undefined;
}

export async function POST(req: Request) {
  const token = readSessionTokenFromCookie(req);
  if (token) await destroySession(token);
  return new Response(null, {
    status: 200,
    headers: { "Set-Cookie": clearSessionCookie() },
  });
}
