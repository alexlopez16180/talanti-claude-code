// POST /api/auth/magic-link
// Body: { email: string }
// Sends a one-time sign-in link to the email. Returns 200 either way (no
// email enumeration). If RESEND_API_KEY is unset the link is logged to the
// server console for local dev.

import { z } from "zod";
import { sendMagicLink } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  email: z.string().email().max(254),
});

export async function POST(req: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ ok: false, message: "Invalid email." }, { status: 400 });
  }

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? new URL(req.url).origin;
  const result = await sendMagicLink(body.email, baseUrl);

  // Always 200 to avoid email enumeration. The boolean signals what we did.
  return Response.json(
    {
      ok: true,
      // In dev with no Resend key, this lets the test client know they need
      // to read the server log. In prod this stays false-or-true and clients
      // never branch on it.
      emailSent: result.ok && result.emailSent,
    },
    { status: 200 }
  );
}
