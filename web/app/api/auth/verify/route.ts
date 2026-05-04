// GET /api/auth/verify?token=...
// Verifies the magic-link token, creates user + session if needed,
// sets the session cookie, migrates the anon vault into the user's
// persistent record, clears the anon cookie, redirects to /.

import { sessionCookie, verifyMagicLink } from "@/lib/auth";
import {
  clearAnonVault,
  migrateAnonToAuth,
  readAnonVault,
} from "@/lib/vault";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function htmlError(title: string, body: string): Response {
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:6rem auto;padding:0 1.5rem;color:#2A332E;background:#DFD8C5;line-height:1.6}
h1{font-family:Cormorant Garamond,serif;font-weight:500;font-size:2rem;margin:0 0 1rem}
a{color:#9FAC9D}</style></head>
<body><h1>${title}</h1><p>${body}</p><p><a href="/">← back</a></p></body></html>`;
  return new Response(html, { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";

  const result = await verifyMagicLink(token);

  if (!result.ok) {
    if (result.reason === "expired") {
      return htmlError("Link expired", "This sign-in link is older than 15 minutes. Request a new one.");
    }
    if (result.reason === "used") {
      return htmlError("Link already used", "This sign-in link has been used. Request a new one if you need to sign in again.");
    }
    return htmlError("Link invalid", "This sign-in link can't be verified. Request a new one.");
  }

  // Migrate anon vault into the user's persistent record. Best-effort:
  // if the cookie is malformed or DB write fails we still want sign-in
  // to succeed — the user can re-add facts. We log and move on.
  const anonFacts = readAnonVault(req.headers.get("cookie"));
  if (anonFacts.length > 0) {
    try {
      await migrateAnonToAuth({ userId: result.userId, anonFacts });
    } catch (err) {
      console.error("[verify] vault migration failed", err);
    }
  }

  // Build response: session cookie + clear anon vault cookie + redirect.
  // Multiple Set-Cookie headers via Headers.append; native Response
  // accepts an array under the hood through Headers.
  const headers = new Headers();
  headers.append("Set-Cookie", sessionCookie(result.sessionToken, result.sessionExpiresAt));
  headers.append("Set-Cookie", clearAnonVault());
  headers.set("Location", "/");
  return new Response(null, { status: 302, headers });
}
