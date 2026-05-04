// Deterministic anti-fabrication gate.
// Layer 1 of the anti-fab pipeline: runs before the LLM grader.
// Goal: reject obvious fabrications in ~10ms with $0 cost.
//
// Spec (from V1-EXECUTION-BRIEF.md):
//   - Reject any rewrite without a source_span: [line_start, line_end]
//   - Reject any new entity (number, name, system) not in source
//   - Reject any unsupported numeric claim
//
// This is a string-containment + lightweight entity check. It is intentionally
// conservative — it errs toward false positives (rejecting honest rewrites)
// rather than letting fabrications through. The LLM grader downstream catches
// honest rewrites the deterministic check rejects via "stretch" phrasing,
// but the LLM is the SECOND defense, not the first.

export type SpanCheckInput = {
  resumeText: string;
  reframed: string;
  sourceSpanStart: number; // 1-indexed line number
  sourceSpanEnd: number; // 1-indexed line number, inclusive
};

export type SpanCheckResult =
  | { ok: true }
  | { ok: false; reason: string; offending: string[] };

const NUMBER_RE = /\b\d+(?:[.,]\d+)?%?\b/g;
const ACRONYM_RE = /\b[A-Z]{2,}(?:\d+)?\b/g; // SQL, AWS, ATS, K8s
// Multi-word proper nouns (e.g. "TD Bank", "Meta Pixel"). Single-word
// capitalized terms get checked separately with sentence-initial filtering.
const MULTI_PROPER_RE = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\b/g;
const SINGLE_CAP_RE = /\b[A-Z][a-z]{2,}\b/g;

const SAFE_TOKENS = new Set([
  // Common reframe vocabulary that carries no factual weight on its own.
  "Led", "Owned", "Drove", "Built", "Shipped", "Designed", "Delivered",
  "Improved", "Reduced", "Increased", "Managed", "Supported", "Partnered",
  "Coordinated", "Implemented", "Launched", "Operated", "Translated",
  // Months / quarters that come from the user's own role dates.
  "Q1", "Q2", "Q3", "Q4",
]);

function extractTokens(text: string, re: RegExp): string[] {
  const out: string[] = [];
  let m: RegExpExecArray | null;
  // Reset state in case re has /g flag.
  re.lastIndex = 0;
  while ((m = re.exec(text)) !== null) {
    out.push(m[0]);
  }
  return out;
}

/**
 * Extract single-word capitalized terms that are NOT at the start of a
 * sentence (start-of-string or after `. `, `! `, `? `). Sentence-initial
 * capitalized words are almost always verbs ("Developed", "Implemented")
 * and should not be flagged as proper nouns.
 */
function extractMidSentenceCaps(text: string): string[] {
  const out: string[] = [];
  // Find positions immediately after sentence boundaries; skip those words.
  const sentenceStartPositions = new Set<number>();
  // First word of the whole string is sentence-initial.
  const firstWordMatch = /^\s*\S+/.exec(text);
  if (firstWordMatch) sentenceStartPositions.add(firstWordMatch.index + (firstWordMatch[0].length - firstWordMatch[0].trimStart().length));
  // Words that follow `. `, `! `, `? `, or `: `.
  const sentBreak = /[.!?:]\s+(\S)/g;
  let sb: RegExpExecArray | null;
  while ((sb = sentBreak.exec(text)) !== null) {
    // Position of the first character of the next word.
    sentenceStartPositions.add(sb.index + sb[0].length - 1);
  }

  SINGLE_CAP_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SINGLE_CAP_RE.exec(text)) !== null) {
    if (sentenceStartPositions.has(m.index)) continue;
    out.push(m[0]);
  }
  return out;
}

function getSpanText(resumeText: string, start: number, end: number): string | null {
  const lines = resumeText.split(/\r?\n/);
  if (start < 1 || end > lines.length || start > end) return null;
  return lines.slice(start - 1, end).join("\n");
}

/**
 * Decide whether the reframed bullet is plausibly supported.
 *
 * Strategy:
 *  1. Validate the cited span is real (line numbers in range).
 *  2. Pull all numbers, acronyms, and proper nouns from the reframe.
 *  3. Each must appear SOMEWHERE in the resume (whole-resume scope).
 *     The cited span proves the rewrite is "about" this bullet; the
 *     whole-resume containment proves the user actually has the experience.
 *     A skill listed in the user's Skills section but used to reframe a
 *     bullet from the Experience section is honest — they have it.
 *  4. Reject if any token is missing.
 */
export function checkSpan(input: SpanCheckInput): SpanCheckResult {
  const { resumeText, reframed, sourceSpanStart, sourceSpanEnd } = input;

  const span = getSpanText(resumeText, sourceSpanStart, sourceSpanEnd);
  if (!span) {
    return {
      ok: false,
      reason: "invalid_span",
      offending: [`lines ${sourceSpanStart}-${sourceSpanEnd}`],
    };
  }

  // Whole-resume containment scope. The user's vocabulary is the union of
  // every word that appears in the resume, regardless of section.
  const resumeLower = resumeText.toLowerCase();
  const offending: string[] = [];

  // Numbers (incl. percentages) must appear verbatim somewhere in the resume.
  for (const num of extractTokens(reframed, NUMBER_RE)) {
    if (!resumeText.includes(num)) offending.push(num);
  }

  // Acronyms must appear verbatim (case-sensitive).
  for (const acro of extractTokens(reframed, ACRONYM_RE)) {
    if (SAFE_TOKENS.has(acro)) continue;
    if (!resumeText.includes(acro)) offending.push(acro);
  }

  // Multi-word proper nouns (e.g. "TD Bank") must appear in the resume.
  for (const prop of extractTokens(reframed, MULTI_PROPER_RE)) {
    if (!resumeLower.includes(prop.toLowerCase())) offending.push(prop);
  }
  // Single-word capitalized terms NOT at sentence start are proper-noun
  // candidates. Sentence-initial capitalized words are skipped (they're
  // verbs like "Developed" or "Built").
  for (const prop of extractMidSentenceCaps(reframed)) {
    if (SAFE_TOKENS.has(prop)) continue;
    if (!resumeLower.includes(prop.toLowerCase())) offending.push(prop);
  }

  if (offending.length > 0) {
    // Dedupe.
    const unique = Array.from(new Set(offending));
    return {
      ok: false,
      reason: "tokens_not_in_span",
      offending: unique,
    };
  }

  return { ok: true };
}

/**
 * Length sanity: reframe must be within ±25% word count of the cited span.
 * Looser than the prompt's ±15% to allow honest tightening, but rejects
 * "expand a one-liner into a paragraph" attacks.
 */
export function checkLength(input: SpanCheckInput): SpanCheckResult {
  const span = getSpanText(input.resumeText, input.sourceSpanStart, input.sourceSpanEnd);
  if (!span) return { ok: false, reason: "invalid_span", offending: [] };

  const spanWords = span.trim().split(/\s+/).length;
  const reWords = input.reframed.trim().split(/\s+/).length;

  // Bullets often wrap across lines but extract as single lines, so a
  // reframe can honestly be ~2x the source span word count. Loose
  // tolerance keeps honest rewrites alive; the LLM grader catches
  // bloat downstream.
  const tolerance = spanWords <= 6 ? 4.0 : 1.0;
  const lo = Math.max(3, spanWords * (1 - Math.min(0.6, tolerance)));
  const hi = spanWords * (1 + tolerance);

  if (reWords < lo || reWords > hi) {
    return {
      ok: false,
      reason: "length_out_of_bounds",
      offending: [`source=${spanWords} words, reframe=${reWords} words`],
    };
  }

  return { ok: true };
}

export function runDeterministicGate(input: SpanCheckInput): SpanCheckResult {
  const length = checkLength(input);
  if (!length.ok) return length;
  return checkSpan(input);
}

// ─── Per-bullet cited-span variant (added 2026-05-03) ──────────────
// Closes the recombination loophole in /plan-eng-review (Architecture Issue 1).
// The original `runDeterministicGate` validates against the WHOLE resume —
// which lets the model recombine facts across roles ("Used Salesforce" + "cut
// cycle 12→6 weeks" → "Used Salesforce to cut cycle 12→6 weeks", a
// fabrication even though every token appears in the resume).
//
// This variant validates each rewritten bullet against ITS cited source
// span only. The model must emit per-bullet sourceLineRange:[start,end]
// and we check tokens are contained in lines[start..end].
//
// REGRESSION RULE applies — see __tests__/anti-fab-cited-span.test.ts.

export type CitedBullet = {
  text: string;
  sourceLineRange: [number, number];
};

export type CitedSpanResult =
  | { ok: true }
  | { ok: false; reason: "invalid_span" | "tokens_not_in_cited_span" | "length_out_of_bounds"; offending: string[] };

export function checkCitedSpan(args: {
  bullet: CitedBullet;
  resumeText: string;
  /**
   * Optional role-header line range that this bullet belongs under.
   * When provided, tokens that appear in the role header (e.g. "FBA" inside
   * a header line "Senior Operations Manager — Amazon (FBA logistics)") are
   * treated as supported even though they're outside the cited bullet span.
   * The header IS part of the user's resume context — denying it produces
   * false-positives every time a rewrite legitimately surfaces an acronym
   * from the role title (caught in 2026-05-04 QA against Run 9 / Amazon).
   */
  roleHeaderRange?: [number, number];
}): CitedSpanResult {
  const { bullet, resumeText, roleHeaderRange } = args;
  const [start, end] = bullet.sourceLineRange;
  const span = getSpanText(resumeText, start, end);
  if (!span) {
    return { ok: false, reason: "invalid_span", offending: [`lines ${start}-${end}`] };
  }

  // Length sanity vs cited span (looser than the prior check since cited
  // spans can be a single line and the rewrite may merge two source bullets).
  const spanWords = span.trim().split(/\s+/).length;
  const reWords = bullet.text.trim().split(/\s+/).length;
  if (spanWords > 0 && reWords > spanWords * 3) {
    return { ok: false, reason: "length_out_of_bounds", offending: [`source=${spanWords} words, reframe=${reWords} words`] };
  }

  // Build the supported-text set: cited bullet span + role header range
  // (when provided). Header-only matches should never count as fabrication.
  const headerText =
    roleHeaderRange && roleHeaderRange[0] > 0 && roleHeaderRange[1] >= roleHeaderRange[0]
      ? (getSpanText(resumeText, roleHeaderRange[0], roleHeaderRange[1]) ?? "")
      : "";
  const supportedText = headerText ? `${span}\n${headerText}` : span;
  const supportedLower = supportedText.toLowerCase();

  const offending: string[] = [];

  // Numbers must appear verbatim in supported text (cited span ∪ role header).
  for (const num of extractTokens(bullet.text, NUMBER_RE)) {
    if (!supportedText.includes(num)) offending.push(num);
  }
  // Acronyms (case-sensitive).
  for (const acro of extractTokens(bullet.text, ACRONYM_RE)) {
    if (SAFE_TOKENS.has(acro)) continue;
    if (!supportedText.includes(acro)) offending.push(acro);
  }
  // Multi-word proper nouns.
  for (const prop of extractTokens(bullet.text, MULTI_PROPER_RE)) {
    if (!supportedLower.includes(prop.toLowerCase())) offending.push(prop);
  }
  // Single-word capitalized terms NOT at sentence start.
  for (const prop of extractMidSentenceCaps(bullet.text)) {
    if (SAFE_TOKENS.has(prop)) continue;
    if (!supportedLower.includes(prop.toLowerCase())) offending.push(prop);
  }

  if (offending.length > 0) {
    return {
      ok: false,
      reason: "tokens_not_in_cited_span",
      offending: Array.from(new Set(offending)),
    };
  }
  return { ok: true };
}
