// Magic-link auth.
// V1 implementation locked 2026-05-03 in /plan-eng-review (Step 0 issue 1):
// scope auth + DB into V1, defer Stripe to V1.5.
//
// Flow:
//   1. POST /api/auth/magic-link { email }
//      → generate token (32 chars nanoid), store with 15-min expiry,
//        send email via Resend (or log to console if RESEND_API_KEY unset).
//   2. GET /api/auth/verify?token=...
//      → verify token (single-use, not expired), create user if needed,
//        create session, set httpOnly cookie, redirect to /.
//
// Sessions live 30 days. Cookie name is `talanti_sid`. The session token
// is opaque and doubles as a database lookup key (no JWT — boring default).

import { randomBytes } from "node:crypto";
import { db } from "../db";
import { magicLinkTokens, sessions, users } from "../db/schema";
import { and, eq, gt, isNull } from "drizzle-orm";

export const SESSION_COOKIE_NAME = "talanti_sid";
const MAGIC_LINK_TTL_MS = 15 * 60 * 1000; // 15 min
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// ─── Token generation ─────────────────────────────────────────────
// 32 chars of base64url ≈ 192 bits. Sufficient unguessability for both
// magic-link tokens and session tokens.
function generateToken(): string {
  return randomBytes(24).toString("base64url");
}

// ─── Magic-link send ──────────────────────────────────────────────
export type MagicLinkResult = { ok: true; emailSent: boolean } | { ok: false; reason: string };

export async function sendMagicLink(email: string, baseUrl: string): Promise<MagicLinkResult> {
  const cleanEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, reason: "invalid_email" };
  }

  const token = generateToken();
  const expiresAt = new Date(Date.now() + MAGIC_LINK_TTL_MS);

  await db.insert(magicLinkTokens).values({
    token,
    email: cleanEmail,
    expiresAt,
  });

  const link = `${baseUrl.replace(/\/$/, "")}/api/auth/verify?token=${encodeURIComponent(token)}`;

  // Send via Resend if configured. Fall back to console log in dev.
  const resendKey = process.env.RESEND_API_KEY;
  const fromAddr = process.env.RESEND_FROM ?? "Talanti <onboarding@resend.dev>";

  if (!resendKey) {
    // eslint-disable-next-line no-console
    console.log(`[auth] RESEND_API_KEY unset — magic link for ${cleanEmail}: ${link}`);
    return { ok: true, emailSent: false };
  }

  try {
    const { Resend } = await import("resend");
    const resend = new Resend(resendKey);
    const { error } = await resend.emails.send({
      from: fromAddr,
      to: cleanEmail,
      subject: "Your Talanti sign-in link",
      text: [
        `Click to sign in to Talanti:`,
        link,
        ``,
        `This link expires in 15 minutes. If you didn't request it, ignore this email.`,
      ].join("\n"),
    });
    if (error) {
      // eslint-disable-next-line no-console
      console.log(`[auth] resend-error: ${JSON.stringify(error)}`);
      return { ok: false, reason: "email_send_failed" };
    }
    return { ok: true, emailSent: true };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.log(`[auth] resend-exception: ${err instanceof Error ? err.message : "unknown"}`);
    return { ok: false, reason: "email_send_failed" };
  }
}

// ─── Magic-link verify ────────────────────────────────────────────
export type VerifyResult =
  | { ok: true; userId: string; sessionToken: string; sessionExpiresAt: Date }
  | { ok: false; reason: "expired" | "used" | "invalid" };

export async function verifyMagicLink(token: string): Promise<VerifyResult> {
  if (!token || typeof token !== "string") return { ok: false, reason: "invalid" };

  const now = new Date();
  const rows = await db
    .select()
    .from(magicLinkTokens)
    .where(eq(magicLinkTokens.token, token))
    .limit(1);
  const link = rows[0];

  if (!link) return { ok: false, reason: "invalid" };
  if (link.usedAt) return { ok: false, reason: "used" };
  if (link.expiresAt < now) return { ok: false, reason: "expired" };

  // Mark token used (single-use).
  await db
    .update(magicLinkTokens)
    .set({ usedAt: now })
    .where(eq(magicLinkTokens.token, token));

  // Resolve or create the user.
  const existing = await db.select().from(users).where(eq(users.email, link.email)).limit(1);
  let userId: string;
  if (existing[0]) {
    userId = existing[0].id;
  } else {
    const inserted = await db.insert(users).values({ email: link.email }).returning({ id: users.id });
    userId = inserted[0].id;
  }

  // Create session.
  const sessionToken = generateToken();
  const sessionExpiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(sessions).values({
    token: sessionToken,
    userId,
    expiresAt: sessionExpiresAt,
  });

  return { ok: true, userId, sessionToken, sessionExpiresAt };
}

// ─── Session lookup (used by middleware + scan route) ─────────────
export type SessionUser = { userId: string; email: string };

export async function userFromSessionToken(token: string | undefined): Promise<SessionUser | null> {
  if (!token) return null;
  const rows = await db
    .select({
      userId: sessions.userId,
      email: users.email,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.token, token), gt(sessions.expiresAt, new Date())))
    .limit(1);
  const r = rows[0];
  if (!r) return null;
  return { userId: r.userId, email: r.email };
}

export async function destroySession(token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.token, token));
}

// ─── Cookie serialization ─────────────────────────────────────────
// We hand-roll Set-Cookie so this works in both Edge and Node runtimes.
export function sessionCookie(token: string, expiresAt: Date): string {
  const isProd = process.env.NODE_ENV === "production";
  const parts = [
    `${SESSION_COOKIE_NAME}=${token}`,
    `Path=/`,
    `Expires=${expiresAt.toUTCString()}`,
    `HttpOnly`,
    `SameSite=Lax`,
  ];
  if (isProd) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE_NAME}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax`;
}

// Mark un-used import to satisfy TS strict null in tests.
void isNull;
