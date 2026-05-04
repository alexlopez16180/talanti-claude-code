// User work-history vault.
// Locked 2026-05-03 in /plan-eng-review (correction #2):
// - V1 anon: cookie-backed session vault (httpOnly, signed, ~4KB hard limit)
// - V1 auth: DB-backed (user_work_history table)
// - V2: vault enrichment via dialogue (cowork interactive pattern)
//
// The vault contains FACTS the user has explicitly accepted (resume-extracted
// or dialogue-answered). It is NOT raw resume text. Each scan reads vault,
// uses facts as authoritative source for cited spans (sourceLineRange [0,0]),
// and may add new facts via the answer endpoint.

import { createHmac, timingSafeEqual } from "node:crypto";
import { db } from "../db";
import { userWorkHistory } from "../db/schema";
import { and, desc, eq, isNull } from "drizzle-orm";

export const VAULT_COOKIE_NAME = "talanti_vault";
const MAX_COOKIE_BYTES = 3500; // safety margin under typical 4096B browser limit
const VAULT_SECRET = process.env.VAULT_SECRET ?? "dev-only-vault-secret-change-me";

export type VaultFact = {
  id: string;
  fact: string;
  source: "resume_extracted" | "dialogue_answer" | "manual";
  createdAt: string; // ISO
};

// ─── Cookie signing ────────────────────────────────────────────────
// Format: base64url(JSON).base64url(HMAC-SHA256). Tamper-evident, not encrypted.
// We store fact text in the cookie; users could read it but they wrote it
// themselves so there's no privacy leak.

function sign(payload: string): string {
  return createHmac("sha256", VAULT_SECRET).update(payload).digest("base64url");
}

function safeEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function encodeCookie(facts: VaultFact[]): string {
  const json = JSON.stringify(facts);
  const b64 = Buffer.from(json, "utf8").toString("base64url");
  return `${b64}.${sign(b64)}`;
}

function decodeCookie(cookieValue: string): VaultFact[] {
  if (!cookieValue || typeof cookieValue !== "string") return [];
  const dot = cookieValue.indexOf(".");
  if (dot === -1) return [];
  const b64 = cookieValue.slice(0, dot);
  const sig = cookieValue.slice(dot + 1);
  if (!safeEq(sig, sign(b64))) return [];
  try {
    const json = Buffer.from(b64, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is VaultFact =>
        typeof x === "object" &&
        x !== null &&
        typeof (x as VaultFact).id === "string" &&
        typeof (x as VaultFact).fact === "string"
    );
  } catch {
    return [];
  }
}

// ─── Public API: anon (cookie) vault ──────────────────────────────
export function readAnonVault(cookieHeader: string | null): VaultFact[] {
  if (!cookieHeader) return [];
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === VAULT_COOKIE_NAME) {
      return decodeCookie(rest.join("="));
    }
  }
  return [];
}

export type VaultAddResult =
  | { ok: true; cookie: string; facts: VaultFact[] }
  | { ok: false; reason: "size_limit_exceeded"; facts: VaultFact[] };

export function appendToAnonVault(existing: VaultFact[], fact: Omit<VaultFact, "id" | "createdAt">): VaultAddResult {
  const id = `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const createdAt = new Date().toISOString();
  const next: VaultFact[] = [...existing, { id, ...fact, createdAt }];
  const cookieValue = encodeCookie(next);
  if (cookieValue.length > MAX_COOKIE_BYTES) {
    return { ok: false, reason: "size_limit_exceeded", facts: existing };
  }
  return { ok: true, cookie: serializeCookie(cookieValue), facts: next };
}

export function clearAnonVault(): string {
  return `${VAULT_COOKIE_NAME}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax`;
}

function serializeCookie(value: string): string {
  const isProd = process.env.NODE_ENV === "production";
  const parts = [
    `${VAULT_COOKIE_NAME}=${value}`,
    `Path=/`,
    `Max-Age=${60 * 60 * 24 * 90}`, // 90 days
    `HttpOnly`,
    `SameSite=Lax`,
  ];
  if (isProd) parts.push("Secure");
  return parts.join("; ");
}

// ─── Public API: auth (DB) vault ──────────────────────────────────
export async function readAuthVault(userId: string): Promise<VaultFact[]> {
  const rows = await db
    .select()
    .from(userWorkHistory)
    .where(and(eq(userWorkHistory.userId, userId), isNull(userWorkHistory.archivedAt)))
    .orderBy(desc(userWorkHistory.createdAt));
  return rows.map((r) => ({
    id: r.id,
    fact: r.fact,
    source: (r.source as VaultFact["source"]) ?? "manual",
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function appendToAuthVault(args: {
  userId: string;
  fact: string;
  source: VaultFact["source"];
}): Promise<VaultFact> {
  const inserted = await db
    .insert(userWorkHistory)
    .values({ userId: args.userId, fact: args.fact, source: args.source })
    .returning();
  const r = inserted[0];
  return { id: r.id, fact: r.fact, source: r.source as VaultFact["source"], createdAt: r.createdAt.toISOString() };
}

// ─── Migration helper: anon → auth on sign-in ─────────────────────
// When a user signs in for the first time, we copy their anon vault into
// their persistent record so they don't lose what they've added.
export async function migrateAnonToAuth(args: { userId: string; anonFacts: VaultFact[] }): Promise<void> {
  if (args.anonFacts.length === 0) return;
  await db.insert(userWorkHistory).values(
    args.anonFacts.map((f) => ({
      userId: args.userId,
      fact: f.fact,
      source: f.source,
    }))
  );
}

// Internal helpers exported for tests.
export const _internals = { encodeCookie, decodeCookie, sign };
