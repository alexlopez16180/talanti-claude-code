// POST /api/scan — V1 SSE pipeline (rebuilt 2026-05-03 per design doc).
//
// Stages emitted on the SSE stream:
//   event: stage    { stage: 1-4, label, bubble? }
//   event: rewrite  { skillsLine, bullets[], drops[], rejected[], reconstructed }
//   event: question { question: string|null, rationale: string|null }
//   event: vault    { facts: VaultFact[], note?: string }
//   event: done     { score, verdict, axes, detected_ats, matched, missing, quotaRemaining }
//   event: error    { message }
//   event: paywall  { reason: 'monthly_exhausted' | 'daily_exhausted', remainingMonth, remainingDay }

import { z } from "zod";
import { detectAts } from "@/lib/ats";
import { extractKeywordSignals } from "@/lib/scan";
import { rewriteResume } from "@/lib/rewrite-resume";
import { enrichBulletsWithOriginal } from "@/lib/bullet-enrich";
import { detectGap } from "@/lib/gap-detect";
import { scoreResumeDeterministic } from "@/lib/scoring/deterministic";
import { checkQuota } from "@/lib/quota";
import { userFromSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import { readAnonVault } from "@/lib/vault";
import { db } from "@/db";
import { scanLog } from "@/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  resume_text: z.string().min(40, "Resume looks too short.").max(40000, "Resume too long; trim before pasting."),
  job_description: z.string().min(40, "Job posting looks too short.").max(20000, "JD too long; trim before pasting."),
  job_url: z.string().url().optional(),
  idempotency_key: z.string().optional(),
});

type SsePayload = Record<string, unknown>;

function sse(event: string, data: SsePayload): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function readCookie(req: Request, name: string): string | undefined {
  const cookie = req.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [n, ...rest] = part.trim().split("=");
    if (n === name) return rest.join("=");
  }
  return undefined;
}

// Approx COGS in microUSD given Anthropic Haiku 4.5 pricing.
function priceMicroUsd(usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }): number {
  // Haiku 4.5: $1.00/M input, $5.00/M output, $0.10/M cache-read, $1.25/M cache-write
  const usd = (
    usage.inputTokens * 1.0 +
    usage.outputTokens * 5.0 +
    usage.cacheReadTokens * 0.1 +
    usage.cacheWriteTokens * 1.25
  ) / 1_000_000;
  return Math.round(usd * 1_000_000); // microUSD
}

export async function POST(req: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch (err) {
    const message = err instanceof z.ZodError ? err.issues[0]?.message ?? "Invalid input" : "Invalid JSON";
    return Response.json({ error: message }, { status: 400 });
  }

  // Auth + vault context (resolved before SSE starts so quota gate can fire fast).
  const sessionToken = readCookie(req, SESSION_COOKIE_NAME);
  const sessionUser = await userFromSessionToken(sessionToken);
  const userId = sessionUser?.userId ?? null;
  const cookieHeader = req.headers.get("cookie");
  const anonVault = userId ? [] : readAnonVault(cookieHeader);
  const vaultFacts = (anonVault ?? []).map((f) => f.fact);

  // Anonymous fingerprint for quota: weak but enough to deter drive-by.
  const ip = req.headers.get("x-forwarded-for") ?? "unknown";
  const ua = req.headers.get("user-agent") ?? "unknown";
  const sessionFingerprint = userId ? null : `${ip}::${ua.slice(0, 64)}`;

  // Quota check (deterministic, ~free).
  const quota = await checkQuota({ userId, sessionFingerprint });
  if (!quota.ok) {
    return Response.json(
      {
        error: "quota_exceeded",
        reason: quota.reason,
        remainingMonth: quota.remainingMonth,
        remainingDay: quota.remainingDay,
        message:
          quota.reason === "monthly_exhausted"
            ? "You've used your free scans for this month. Sign in for unlimited."
            : "You've hit today's free scan cap. Try again tomorrow, or sign in for unlimited.",
      },
      { status: 402 }
    );
  }

  const detectionInput = body.job_url ? `${body.job_url}\n${body.job_description}` : body.job_description;
  const detectedAts = detectAts(detectionInput);
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: SsePayload) => {
        controller.enqueue(encoder.encode(sse(event, data)));
      };

      try {
        send("stage", { stage: 1, label: "Reading your resume.", bubble: "Old roles, weird gaps. I'm reading all of it." });
        send("stage", { stage: 2, label: "Looking at the job description.", bubble: "The boilerplate is where the patterns hide." });

        // Deterministic score + keyword signals (instant, $0).
        const breakdown = scoreResumeDeterministic({ resumeText: body.resume_text, jobDescription: body.job_description });
        const sig = extractKeywordSignals(body.resume_text, body.job_description);

        send("stage", { stage: 3, label: "Comparing patterns.", bubble: "Calibrating for how this company's screening reads applications." });

        // Two parallel LLM calls: whole-resume rewrite + gap detection.
        const [rewriteRes, gapRes] = await Promise.allSettled([
          rewriteResume({
            resumeText: body.resume_text,
            jobDescription: body.job_description,
            detectedAts,
            vaultFacts,
          }),
          detectGap({ resumeText: body.resume_text, jobDescription: body.job_description }),
        ]);

        send("stage", { stage: 4, label: "Putting it together.", bubble: null });

        // Surface rewrite (or graceful fallback to score-only).
        let totalUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
        let totalLatency = 0;

        if (rewriteRes.status === "fulfilled") {
          const r = rewriteRes.value;
          totalUsage = { ...r.usage };
          totalLatency = r.latencyMs;
          const bulletsWithOriginal = enrichBulletsWithOriginal(r.bullets, body.resume_text);
          const formatAlloc = (a: typeof r.allocations[number]) => ({
            headerText: a.headerText.slice(0, 80),
            originalBulletCount: a.originalBulletCount,
            targetBullets: a.targetBullets,
            recencyWeight: Number(a.recencyWeight.toFixed(2)),
            relevanceScore: Number(a.relevanceScore.toFixed(2)),
            relevanceTier: a.relevanceTier,
          });
          send("rewrite", {
            skillsLine: r.skillsLine,
            bullets: bulletsWithOriginal,
            drops: r.drops,
            rejected: r.rejected,
            reconstructed: r.reconstructed,
            pageMode: r.pageMode,
            allocations: r.allocations.map(formatAlloc),
            // Roles dropped entirely from the rewrite — surfaced so the
            // UI explainer can show "X earlier roles condensed."
            droppedRoles: r.droppedRoles.map(formatAlloc),
            // Warning surfaces when the LLM rewrite didn't parse or emitted
            // zero bullets and the defensive backfill ran instead. UI shows
            // an honest "I kept your originals this time" message rather
            // than pretending the rewrite landed when it didn't.
            ...(r.warning ? { warning: r.warning } : {}),
          });
          if (r.warning) {
            console.log(`[scan] rewrite-warning ${r.warning} bullets=${r.bullets.length}`);
          }
        } else {
          // The rewrite call rejected (auth error, network failure, parse
          // crash, etc.). Surface a warning so the UI can show "I couldn't
          // reframe today, here's your originals" rather than silently
          // emitting a high score with an unchanged resume — the silent
          // P0 pattern caught in 2026-05-04 QA.
          const errMessage =
            rewriteRes.reason instanceof Error
              ? rewriteRes.reason.message
              : "rewrite_failed";
          console.log(`[scan] rewrite-rejected ${errMessage.slice(0, 200)}`);
          send("rewrite", {
            skillsLine: "",
            bullets: [],
            drops: [],
            rejected: [],
            reconstructed: body.resume_text,
            allocations: [],
            droppedRoles: [],
            pageMode: "1page",
            error: errMessage,
            warning: "rewrite_failed_used_originals",
          });
        }

        // Gap question (or null).
        let questionAsked = false;
        if (gapRes.status === "fulfilled") {
          questionAsked = gapRes.value.question !== null;
          totalUsage.inputTokens += gapRes.value.usage.inputTokens;
          totalUsage.outputTokens += gapRes.value.usage.outputTokens;
          totalUsage.cacheReadTokens += gapRes.value.usage.cacheReadTokens;
          totalUsage.cacheWriteTokens += gapRes.value.usage.cacheWriteTokens;
          send("question", { question: gapRes.value.question, rationale: gapRes.value.rationale });
        } else {
          send("question", { question: null, rationale: null });
        }

        // Vault snapshot (so the panel can render even on first scan).
        send("vault", {
          facts: anonVault,
          authenticated: Boolean(userId),
          note: anonVault.length === 0 ? "Your work history will appear here as facts get pulled." : null,
        });

        const score = Math.round(breakdown.composite * 10);
        send("done", {
          score,
          verdict: breakdown.verdict,
          detected_ats: detectedAts,
          axes: breakdown.axes,
          matched: sig.matched,
          missing: sig.missing,
          quotaRemaining: { month: quota.remainingMonth, day: quota.remainingDay },
        });

        // Best-effort COGS log.
        try {
          await db.insert(scanLog).values({
            userId: userId ?? null,
            sessionFingerprint: userId ? null : sessionFingerprint,
            detectedAts,
            inputTokens: totalUsage.inputTokens,
            outputTokens: totalUsage.outputTokens,
            cacheReadTokens: totalUsage.cacheReadTokens,
            cacheWriteTokens: totalUsage.cacheWriteTokens,
            costMicroUsd: priceMicroUsd(totalUsage),
            latencyMs: totalLatency,
            score,
            questionAsked,
            questionAnswered: false,
          });
        } catch (err) {
          // eslint-disable-next-line no-console
          console.log(`[scan] log-error ${err instanceof Error ? err.message : "unknown"}`);
        }
      } catch (err) {
        send("error", { message: err instanceof Error ? err.message : "Unknown scan error" });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
