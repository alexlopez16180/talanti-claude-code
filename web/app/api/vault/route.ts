// GET /api/vault — returns the current user's vault facts.
// Anon: cookie-backed. Auth: DB-backed.

import { readAnonVault, readAuthVault } from "@/lib/vault";
import { userFromSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function readCookie(req: Request, name: string): string | undefined {
  const cookie = req.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [n, ...rest] = part.trim().split("=");
    if (n === name) return rest.join("=");
  }
  return undefined;
}

export async function GET(req: Request) {
  const sessionToken = readCookie(req, SESSION_COOKIE_NAME);
  const user = await userFromSessionToken(sessionToken);

  if (user) {
    const facts = await readAuthVault(user.userId);
    return Response.json({ authenticated: true, facts });
  }

  const facts = readAnonVault(req.headers.get("cookie"));
  return Response.json({ authenticated: false, facts });
}
