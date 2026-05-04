// Scan pipeline orchestration. Pure functions so the SSE route can compose
// stages and emit progress events between them.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { anthropic, REWRITE_MODEL } from "./anthropic";
import { runDeterministicGate } from "./anti-fab";
import { atsPromptSuffix, type DetectedAts } from "./ats";
import { extractBullets, type ExtractedBullet } from "./bullets";

export type RewriteCandidate = {
  bullet: ExtractedBullet;
  reframed: string | null;
  sourceSpanStart: number;
  sourceSpanEnd: number;
  confidence: number;
  rejected: boolean;
  rejectionReason?: string;
};

const promptCache: Record<string, string> = {};
async function loadPrompt(name: string): Promise<string> {
  if (promptCache[name]) return promptCache[name];
  const p = path.join(process.cwd(), "lib", "prompts", `${name}.md`);
  const text = await readFile(p, "utf8");
  promptCache[name] = text;
  return text;
}

function safeJsonParse<T>(raw: string): T | null {
  // Strategy: find the first { and the last } and parse what's between.
  // This handles ```json fences, prose preambles ("Here's the JSON:"),
  // and trailing markdown — any wrapping the model adds.
  const firstBrace = raw.indexOf("{");
  const lastBrace = raw.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace < firstBrace) {
    return null;
  }
  const candidate = raw.slice(firstBrace, lastBrace + 1);
  try {
    return JSON.parse(candidate) as T;
  } catch {
    return null;
  }
}

type RewriteResponse = {
  reframed: string | null;
  source_span_start: number;
  source_span_end: number;
  reason: string;
};

export async function rewriteBullet(args: {
  resumeText: string;
  jobDescription: string;
  detectedAts: DetectedAts;
  bullet: ExtractedBullet;
}): Promise<RewriteCandidate> {
  const system = await loadPrompt("hanus-system");
  const rewriteInstructions = await loadPrompt("rewrite");
  const atsHint = atsPromptSuffix(args.detectedAts);

  const userMsg = [
    rewriteInstructions,
    "",
    "---",
    `RESUME:\n${args.resumeText}`,
    "---",
    `JOB DESCRIPTION:\n${args.jobDescription}`,
    "---",
    `DETECTED SCREENING SYSTEM (internal only): ${args.detectedAts}`,
    atsHint,
    "---",
    `BULLET TO REFRAME (lines ${args.bullet.lineStart}-${args.bullet.lineEnd}):`,
    args.bullet.text,
  ].join("\n");

  // eslint-disable-next-line no-console
  console.log(`[scan] rewrite-start bullet=${args.bullet.lineStart} model=${REWRITE_MODEL}`);

  const resp = await anthropic.messages.create({
    model: REWRITE_MODEL,
    max_tokens: 600,
    temperature: 0.4,
    system,
    messages: [{ role: "user", content: userMsg }],
  });

  const text = resp.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("")
    .trim();
  const parsed = safeJsonParse<RewriteResponse>(text);

  if (!parsed) {
    // eslint-disable-next-line no-console
    console.log(
      `[scan] rewrite-unparsable bullet=${args.bullet.lineStart} raw=${text.slice(0, 200).replace(/\n/g, " ")}`
    );
    return {
      bullet: args.bullet,
      reframed: null,
      sourceSpanStart: args.bullet.lineStart,
      sourceSpanEnd: args.bullet.lineEnd,
      confidence: 0,
      rejected: true,
      rejectionReason: "rewrite_unparsable",
    };
  }

  if (parsed.reframed === null) {
    // eslint-disable-next-line no-console
    console.log(
      `[scan] rewrite-declined bullet=${args.bullet.lineStart} reason=${parsed.reason ?? "no_reason"}`
    );
    return {
      bullet: args.bullet,
      reframed: null,
      sourceSpanStart: parsed.source_span_start,
      sourceSpanEnd: parsed.source_span_end,
      confidence: 0,
      rejected: true,
      rejectionReason: `model_declined:${parsed.reason ?? "no_reason"}`,
    };
  }

  // eslint-disable-next-line no-console
  console.log(
    `[scan] rewrite-ok bullet=${args.bullet.lineStart} span=${parsed.source_span_start}-${parsed.source_span_end} text="${parsed.reframed.slice(0, 80)}..."`
  );

  // Layer 1: deterministic gate.
  const det = runDeterministicGate({
    resumeText: args.resumeText,
    reframed: parsed.reframed,
    sourceSpanStart: parsed.source_span_start,
    sourceSpanEnd: parsed.source_span_end,
  });
  if (!det.ok) {
    // eslint-disable-next-line no-console
    console.log(
      `[scan] det-gate REJECT bullet=${args.bullet.lineStart} reason=${det.reason} offending=${det.offending.join("|")}`
    );
    return {
      bullet: args.bullet,
      reframed: parsed.reframed,
      sourceSpanStart: parsed.source_span_start,
      sourceSpanEnd: parsed.source_span_end,
      confidence: 0,
      rejected: true,
      rejectionReason: `${det.reason}:${det.offending.join(",")}`,
    };
  }

  // Layer 2: LLM grader REMOVED (2026-05-03). The deterministic gate above
  // already enforces noun/number/proper-noun containment against the whole
  // resume — the LLM grader was a redundant second judgment that doubled
  // per-scan cost (~$0.04/bullet) without measurable false-positive savings
  // in the 30-app eval. Anything the deterministic gate accepts ships with
  // confidence 0.9. If field signal shows fabrications slipping through,
  // tighten the deterministic gate, do not reintroduce a per-bullet LLM call.
  return {
    bullet: args.bullet,
    reframed: parsed.reframed,
    sourceSpanStart: parsed.source_span_start,
    sourceSpanEnd: parsed.source_span_end,
    confidence: 0.9,
    rejected: false,
  };
}

/**
 * LLM-graded score. Replaces the naive token-overlap heuristic that
 * undershot Alex's hand grades by ~50 points across 40 archived apps.
 *
 * Six axes (mirrors Alex's hand rubric per style_preferences.md):
 *   titleAnchoring, keywordSaturation, skillsStrength, yearsExperience,
 *   formatReadability, education
 *
 * Returns each axis (0-10) with a one-line rationale, plus a composite
 * (also 0-10) and a Hanus-voice verdict. The route handler scales the
 * composite to 0-100 for the diagnosis UI.
 */
export type AxisScore = { score: number; rationale: string };
export type ScoreBreakdown = {
  axes: {
    titleAnchoring: AxisScore;
    keywordSaturation: AxisScore;
    skillsStrength: AxisScore;
    yearsExperience: AxisScore;
    formatReadability: AxisScore;
    education: AxisScore;
  };
  composite: number; // 0-10
  verdict: string;
};

export async function scoreResume(args: {
  resumeText: string;
  jobDescription: string;
}): Promise<ScoreBreakdown> {
  const prompt = await loadPrompt("score");
  const userMsg = [
    prompt,
    "",
    "---",
    "RESUME:",
    args.resumeText,
    "---",
    "JOB DESCRIPTION:",
    args.jobDescription,
  ].join("\n");

  // eslint-disable-next-line no-console
  console.log(`[scan] score-start model=${REWRITE_MODEL}`);

  const resp = await anthropic.messages.create({
    model: REWRITE_MODEL,
    max_tokens: 1000,
    temperature: 0,
    messages: [{ role: "user", content: userMsg }],
  });
  const text = resp.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
  const parsed = safeJsonParse<ScoreBreakdown>(text);

  if (!parsed) {
    // eslint-disable-next-line no-console
    console.log(`[scan] score-unparsable raw=${text.slice(0, 200).replace(/\n/g, " ")}`);
    return fallbackScore(args.resumeText, args.jobDescription);
  }

  // Clamp + recompute composite from axes (defensive).
  const axisKeys = [
    "titleAnchoring",
    "keywordSaturation",
    "skillsStrength",
    "yearsExperience",
    "formatReadability",
    "education",
  ] as const;
  let sum = 0;
  let count = 0;
  for (const k of axisKeys) {
    const a = parsed.axes?.[k];
    if (a && typeof a.score === "number") {
      a.score = Math.max(0, Math.min(10, a.score));
      sum += a.score;
      count++;
    }
  }
  const composite = count > 0 ? Number((sum / count).toFixed(2)) : 0;
  parsed.composite = composite;
  // eslint-disable-next-line no-console
  console.log(
    `[scan] score-ok composite=${composite.toFixed(1)} title=${parsed.axes.titleAnchoring?.score ?? "?"} kw=${parsed.axes.keywordSaturation?.score ?? "?"} skills=${parsed.axes.skillsStrength?.score ?? "?"} years=${parsed.axes.yearsExperience?.score ?? "?"}`
  );
  return parsed;
}

/**
 * Fallback score if the LLM fails to return parseable JSON. Returns the
 * old token-overlap heuristic so the pipeline degrades gracefully rather
 * than failing closed.
 */
function fallbackScore(resumeText: string, jobDescription: string): ScoreBreakdown {
  const stop = new Set(["the","and","for","with","from","that","this","you","your","our","are","will","have","has","not","but","all","any","can","into","they","them","their","these","those","about","across","such","more","most","some","each","other","than","then","what","when","which","while","also","over","its","its","based","work","team","role","job","day","year","years","using","use","like","make","made"]);
  const tokenize = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9+#./\s-]/g, " ").split(/\s+/).filter((w) => w.length >= 4 && !stop.has(w));
  const jd = new Set(tokenize(jobDescription));
  const r = new Set(tokenize(resumeText));
  const matched = [...jd].filter((t) => r.has(t));
  const ratio = matched.length / (jd.size || 1);
  const composite = Number((2.5 + ratio * 7.5).toFixed(2));
  const stub = (rationale: string): AxisScore => ({ score: composite, rationale });
  return {
    axes: {
      titleAnchoring: stub("fallback (token overlap)"),
      keywordSaturation: stub("fallback (token overlap)"),
      skillsStrength: stub("fallback (token overlap)"),
      yearsExperience: stub("fallback (token overlap)"),
      formatReadability: stub("fallback (token overlap)"),
      education: stub("fallback (token overlap)"),
    },
    composite,
    verdict: "Couldn't grade properly. The work is here; let's try again.",
  };
}

/**
 * Lightweight keyword extraction used by the UI to highlight matched/missing
 * terms in the breakdown. Independent of scoring.
 */
export function extractKeywordSignals(resumeText: string, jobDescription: string): {
  matched: string[];
  missing: string[];
} {
  const stop = new Set(["the","and","for","with","from","that","this","you","your","our","are","will","have","has","not","but","all","any","can","into","they","them","their","these","those","about","across","such","more","most","some","each","other","than","then","what","when","which","while","also","over","its","based","work","team","role","job","day","year","years","using","use","like","make","made"]);
  const tokenize = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9+#./\s-]/g, " ").split(/\s+/).filter((w) => w.length >= 4 && !stop.has(w));
  const jd = new Set(tokenize(jobDescription));
  const r = new Set(tokenize(resumeText));
  const matched: string[] = [];
  const missing: string[] = [];
  for (const t of jd) {
    if (r.has(t)) matched.push(t);
    else missing.push(t);
  }
  return { matched: matched.slice(0, 25), missing: missing.slice(0, 15) };
}

// Backward-compat shim: existing callers still import computeMatchScore.
// Returns synchronous token-overlap score (used by route handler today;
// will be replaced with scoreResume() callsite-by-callsite).
export function computeMatchScore(resumeText: string, jobDescription: string): {
  score: number;
  matched: string[];
  missing: string[];
} {
  const sig = extractKeywordSignals(resumeText, jobDescription);
  const ratio = sig.matched.length / (sig.matched.length + sig.missing.length || 1);
  const score = Math.round(25 + ratio * 75);
  return { score, ...sig };
}

export { extractBullets };
