// POST /api/scan/answer
// Body: { resume_text, job_description, job_url?, answer, vault_id? }
// Validates the user's answer against the resume (light-touch), adds to vault,
// re-runs the whole-resume rewrite with the enriched vault, returns refreshed.

import { z } from "zod";
import { detectAts } from "@/lib/ats";
import { rewriteResume } from "@/lib/rewrite-resume";
import { enrichBulletsWithOriginal } from "@/lib/bullet-enrich";
import { userFromSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  appendToAnonVault,
  appendToAuthVault,
  readAnonVault,
  readAuthVault,
  VAULT_COOKIE_NAME,
} from "@/lib/vault";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  resume_text: z.string().min(40).max(40000),
  job_description: z.string().min(40).max(20000),
  job_url: z.string().url().optional(),
  answer: z.string().min(2).max(500),
});

function readCookie(req: Request, name: string): string | undefined {
  const cookie = req.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [n, ...rest] = part.trim().split("=");
    if (n === name) return rest.join("=");
  }
  return undefined;
}

export async function POST(req: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch (err) {
    const message = err instanceof z.ZodError ? err.issues[0]?.message ?? "Invalid input" : "Invalid JSON";
    return Response.json({ error: message }, { status: 400 });
  }

  const trimmed = body.answer.trim();
  if (trimmed.toLowerCase() === "skip") {
    return Response.json({ ok: true, skipped: true });
  }

  // Auth context.
  const sessionToken = readCookie(req, SESSION_COOKIE_NAME);
  const user = await userFromSessionToken(sessionToken);

  // Append fact (no LLM validation in V1 — user typed it, treated as authoritative).
  let nextFacts: { id: string; fact: string; source: string; createdAt: string }[] = [];
  let setCookie: string | null = null;

  if (user) {
    const added = await appendToAuthVault({ userId: user.userId, fact: trimmed, source: "dialogue_answer" });
    nextFacts = [...(await readAuthVault(user.userId))];
    void added;
  } else {
    const existing = readAnonVault(req.headers.get("cookie"));
    const result = appendToAnonVault(existing, { fact: trimmed, source: "dialogue_answer" });
    if (!result.ok) {
      return Response.json(
        {
          error: "vault_full",
          message: "Your work history is full. Sign in to keep saving facts across scans.",
          facts: result.facts,
        },
        { status: 413 }
      );
    }
    nextFacts = result.facts;
    setCookie = result.cookie;
    void VAULT_COOKIE_NAME;
  }

  // Re-run rewrite with the new fact in the vault.
  const detectionInput = body.job_url ? `${body.job_url}\n${body.job_description}` : body.job_description;
  const detectedAts = detectAts(detectionInput);
  const vaultFacts = nextFacts.map((f) => f.fact);

  const rewrite = await rewriteResume({
    resumeText: body.resume_text,
    jobDescription: body.job_description,
    detectedAts,
    vaultFacts,
  });

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (setCookie) headers["Set-Cookie"] = setCookie;

  return new Response(
    JSON.stringify({
      ok: true,
      vault: nextFacts,
      rewrite: (() => {
        const formatAlloc = (a: typeof rewrite.allocations[number]) => ({
          headerText: a.headerText.slice(0, 80),
          originalBulletCount: a.originalBulletCount,
          targetBullets: a.targetBullets,
          recencyWeight: Number(a.recencyWeight.toFixed(2)),
          relevanceScore: Number(a.relevanceScore.toFixed(2)),
          relevanceTier: a.relevanceTier,
        });
        return {
          skillsLine: rewrite.skillsLine,
          bullets: enrichBulletsWithOriginal(rewrite.bullets, body.resume_text),
          drops: rewrite.drops,
          rejected: rewrite.rejected,
          reconstructed: rewrite.reconstructed,
          pageMode: rewrite.pageMode,
          allocations: rewrite.allocations.map(formatAlloc),
          droppedRoles: rewrite.droppedRoles.map(formatAlloc),
        };
      })(),
    }),
    { status: 200, headers }
  );
}
