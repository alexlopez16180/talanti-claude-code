// Free-tier quota enforcement.
// Locked 2026-05-03 in /plan-eng-review (Step 0 issue 1):
// - 5 scans / calendar month for free users
// - 2 scans / day to deter abuse
// - subscribers (subscriptionStatus !== 'free') are unmetered
// - anonymous users: tracked by session_fingerprint in scan_log; reset
//   when fingerprint changes (cookie clear). V1 floor; V1.5 will tighten
//   anon abuse via signed cookie + IP composite.

import { and, count, eq, gt } from "drizzle-orm";
import { db } from "../db";
import { scanLog, users } from "../db/schema";

const FREE_MONTHLY_LIMIT = 5;
const FREE_DAILY_LIMIT = 2;

export type QuotaStatus =
  | { ok: true; remainingMonth: number; remainingDay: number; reason: null }
  | { ok: false; remainingMonth: number; remainingDay: number; reason: "monthly_exhausted" | "daily_exhausted" };

function startOfMonthUTC(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

function startOfDayUTC(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Check whether this scan is allowed under free-tier quota.
 *
 * If userId is provided and the user is a subscriber, returns ok=true with
 * sentinel limits. Otherwise counts scans this month and today against
 * the free-tier ceilings.
 */
export async function checkQuota(args: {
  userId?: string | null;
  sessionFingerprint?: string | null;
}): Promise<QuotaStatus> {
  // Subscriber bypass.
  if (args.userId) {
    const rows = await db
      .select({ status: users.subscriptionStatus })
      .from(users)
      .where(eq(users.id, args.userId))
      .limit(1);
    if (rows[0] && rows[0].status !== "free") {
      return { ok: true, remainingMonth: Infinity, remainingDay: Infinity, reason: null };
    }
  }

  const now = new Date();
  const monthStart = startOfMonthUTC(now);
  const dayStart = startOfDayUTC(now);

  // Match by user if known, else by anonymous fingerprint.
  const matchClause = args.userId
    ? eq(scanLog.userId, args.userId)
    : args.sessionFingerprint
    ? eq(scanLog.sessionFingerprint, args.sessionFingerprint)
    : null;

  // No identifier at all → cannot meter; allow but flag.
  if (!matchClause) {
    return { ok: true, remainingMonth: FREE_MONTHLY_LIMIT, remainingDay: FREE_DAILY_LIMIT, reason: null };
  }

  const [monthRow] = await db
    .select({ c: count() })
    .from(scanLog)
    .where(and(matchClause, gt(scanLog.createdAt, monthStart)));
  const [dayRow] = await db
    .select({ c: count() })
    .from(scanLog)
    .where(and(matchClause, gt(scanLog.createdAt, dayStart)));

  const monthCount = Number(monthRow?.c ?? 0);
  const dayCount = Number(dayRow?.c ?? 0);
  const remainingMonth = Math.max(0, FREE_MONTHLY_LIMIT - monthCount);
  const remainingDay = Math.max(0, FREE_DAILY_LIMIT - dayCount);

  if (monthCount >= FREE_MONTHLY_LIMIT) {
    return { ok: false, remainingMonth, remainingDay, reason: "monthly_exhausted" };
  }
  if (dayCount >= FREE_DAILY_LIMIT) {
    return { ok: false, remainingMonth, remainingDay, reason: "daily_exhausted" };
  }
  return { ok: true, remainingMonth, remainingDay, reason: null };
}

export const QUOTA_LIMITS = {
  monthly: FREE_MONTHLY_LIMIT,
  daily: FREE_DAILY_LIMIT,
};
