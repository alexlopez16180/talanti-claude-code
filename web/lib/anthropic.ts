// Single shared Anthropic client. Server-only.
//
// IMPORTANT: read ANTHROPIC_API_KEY lazily at first use, NOT at module load.
// Next.js 16 + Turbopack may evaluate this module before .env.local is wired
// into process.env, which previously cached an Anthropic client with
// apiKey: "missing" on globalThis and broke every subsequent request even
// after the env loaded. Lazy read fixes that — and also lets HMR pick up
// env changes without a hard restart.

import Anthropic from "@anthropic-ai/sdk";

const globalForAnthropic = globalThis as unknown as {
  _talantiAnthropic?: Anthropic;
  _talantiAnthropicKey?: string;
};

function getClient(): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey && process.env.NODE_ENV !== "test") {
    // Throw at call time so route handlers can surface "rewrite_failed" to
    // the SSE stream — silent fallback to "missing" produced 98-scored
    // resumes with empty rewrites in earlier QA. Loud fail beats silent fail.
    throw new Error(
      "ANTHROPIC_API_KEY not set. Configure it in .env.local (dev) or your hosting env (prod) and restart.",
    );
  }
  // Reuse the cached client only if the key hasn't changed since last call.
  if (
    globalForAnthropic._talantiAnthropic &&
    globalForAnthropic._talantiAnthropicKey === apiKey
  ) {
    return globalForAnthropic._talantiAnthropic;
  }
  const client = new Anthropic({ apiKey: apiKey ?? "missing" });
  if (process.env.NODE_ENV !== "production") {
    globalForAnthropic._talantiAnthropic = client;
    globalForAnthropic._talantiAnthropicKey = apiKey;
  }
  return client;
}

// Proxy that defers to getClient() on every access. Existing call sites that
// do `anthropic.messages.create(...)` continue to work unchanged — the proxy
// resolves `messages` lazily so each call sees the current env.
export const anthropic: Anthropic = new Proxy({} as Anthropic, {
  get(_target, prop, receiver) {
    return Reflect.get(getClient(), prop, receiver);
  },
});

// ─── Retry/backoff wrapper ─────────────────────────────────────────
// Decided in /plan-eng-review 2026-05-03 (Section 4 issue 1).
// Wraps anthropic.messages.create so 429 + 5xx errors retry with
// exponential backoff (1s, 2s, 4s) before surfacing a friendly error.
// The prior eval session hit Anthropic's 30k tokens/min org cap and
// lost productivity — this prevents that in production.

type AnthropicError = Error & { status?: number; response?: { status?: number } };

function isRetryable(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as AnthropicError;
  const status = e.status ?? e.response?.status;
  if (typeof status === "number") {
    return status === 429 || (status >= 500 && status < 600);
  }
  // Network errors without status are typically retryable.
  const msg = e.message?.toLowerCase() ?? "";
  return msg.includes("econnreset") || msg.includes("etimedout") || msg.includes("network");
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Run an Anthropic SDK call with exponential backoff on 429 + 5xx + network errors.
 * Three attempts: t=0, t=1s, t=3s, t=7s. Final failure surfaces a friendly Error.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts?: { maxAttempts?: number; baseDelayMs?: number; label?: string }
): Promise<T> {
  const maxAttempts = opts?.maxAttempts ?? 3;
  const baseDelayMs = opts?.baseDelayMs ?? 1000;
  const label = opts?.label ?? "anthropic";

  let lastErr: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err) || attempt === maxAttempts - 1) {
        if (isRetryable(err)) {
          // eslint-disable-next-line no-console
          console.log(`[${label}] retry-exhausted attempts=${maxAttempts} err=${(err as Error).message}`);
          throw new Error("The model is busy right now. Try again in a moment.");
        }
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, attempt);
      // eslint-disable-next-line no-console
      console.log(`[${label}] retry-${attempt + 1} in=${delay}ms err=${(err as Error).message}`);
      await sleep(delay);
    }
  }
  throw lastErr;
}

// Rewrite model: Haiku 4.5 (locked 2026-05-03 by whole-resume eval).
// User picked Haiku 5/5 blind across in-specialty, adjacent, and cross-domain
// JDs vs Sonnet. Per-scan cost $0.013. 86% margin at $19/mo for 200-scan power user.
// To override (e.g. for high-stakes scans): set ANTHROPIC_REWRITE_MODEL in env.
export const REWRITE_MODEL = process.env.ANTHROPIC_REWRITE_MODEL ?? "claude-haiku-4-5";

// Grader model removed 2026-05-03. The deterministic gate in lib/anti-fab.ts
// is the only anti-fab layer in V1. If the field shows fabrications slipping
// through, tighten that gate — do not reintroduce a per-bullet LLM grader
// (~$0.04/bullet, doubled scan cost without measurable benefit).
export const VERDICT_MODEL = process.env.ANTHROPIC_VERDICT_MODEL ?? "claude-haiku-4-5";
