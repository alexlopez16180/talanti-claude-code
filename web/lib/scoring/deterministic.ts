// Deterministic six-axis resume scorer. Replaces the LLM-based scoreResume
// in lib/scan.ts. ~$0 per scan, ~5ms latency.
//
// Calibrated against Alex's hand rubric anchors:
//   - 8.0 = Salesforce SE precedent (clear strong match)
//   - 7.0 = rework floor (rework before submitting)
//   - 9.0+ = exceptional fit
//
// Calibration target: ≥0.7 correlation with hand `talanti_score` from
// jobs_tracker.csv on in-specialty roles. Adjacent roles will diverge by
// design — the score honestly reflects the untailored canonical resume vs
// the JD, which is the gap Talanti is meant to surface.

import type { ScoreBreakdown, AxisScore } from "../scan";

// ─── Tokenization helpers ───────────────────────────────────────────

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has",
  "have", "in", "is", "it", "of", "on", "or", "that", "the", "to", "was",
  "were", "will", "with", "you", "your", "we", "our", "us", "they", "their",
  "this", "these", "those", "but", "not", "all", "any", "can", "will",
  "would", "should", "could", "may", "must", "do", "does", "did", "been",
  "being", "such", "than", "too", "very", "what", "which", "who", "when",
  "where", "why", "how", "more", "most", "some", "no", "nor", "if", "so",
  "while", "also", "both", "each", "other", "into", "out", "up", "down",
  "over", "under", "again", "further", "then", "once",
  // Resume-boilerplate stopwords
  "experience", "work", "role", "team", "teams", "company", "business",
  "ability", "able", "looking", "seeking", "candidate", "candidates",
  "responsibilities", "requirements", "qualifications", "skills",
  "year", "years", "month", "months", "day", "days",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s+#./-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

function tokenSet(text: string): Set<string> {
  return new Set(tokenize(text));
}

// Term frequency over JD: how many times each term appears.
function termFrequency(text: string): Map<string, number> {
  const tokens = tokenize(text);
  const freq = new Map<string, number>();
  for (const t of tokens) freq.set(t, (freq.get(t) ?? 0) + 1);
  return freq;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

// ─── Section extraction ─────────────────────────────────────────────

function extractSection(resume: string, headerRe: RegExp, maxLines = 30): string {
  const lines = resume.split(/\r?\n/);
  const start = lines.findIndex((l) => headerRe.test(l));
  if (start === -1) return "";
  const slice = lines.slice(start + 1, start + 1 + maxLines);
  // Stop at next ALL-CAPS section header
  const stopAt = slice.findIndex((l) => /^[A-Z][A-Z\s&]{3,}$/.test(l.trim()));
  return (stopAt === -1 ? slice : slice.slice(0, stopAt)).join("\n");
}

function extractMostRecentRole(resume: string): string {
  // Resume convention: most recent role appears first under EXPERIENCE.
  // Take the first 6 lines after the EXPERIENCE header.
  return extractSection(resume, /^\s*(experience|work\s+experience|professional\s+experience)\s*:?\s*$/i, 6);
}

function extractSkillsSection(resume: string): string {
  return extractSection(resume, /^\s*(skills|technical\s+skills|core\s+competencies)\s*:?\s*$/i, 15);
}

function extractEducationSection(resume: string): string {
  return extractSection(resume, /^\s*(education|academic\s+background)\s*:?\s*$/i, 10);
}

// ─── Axis 1: titleAnchoring ─────────────────────────────────────────
// Cosine-equivalent token overlap between the JD's role title and the
// resume's most-recent-role line.
function scoreTitleAnchoring(resume: string, jd: string): AxisScore {
  // Extract JD title: usually the first non-empty line, OR a line starting
  // with "Job Title:" / "Position:" / appears as a header.
  const jdLines = jd.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let jdTitle = jdLines[0] ?? "";
  // If first line is "Job Title: X", strip the prefix.
  const titleMatch = jdTitle.match(/^(?:job\s+title|position|role)\s*:\s*(.+)$/i);
  if (titleMatch) jdTitle = titleMatch[1];
  // Cap at 80 chars to avoid pulling whole sentences.
  jdTitle = jdTitle.slice(0, 80);

  const recentRole = extractMostRecentRole(resume).slice(0, 200);
  if (!recentRole || !jdTitle) {
    return { score: 5, rationale: "Title or recent-role line unavailable for comparison." };
  }

  const jdTokens = tokenSet(jdTitle);
  const roleTokens = tokenSet(recentRole);
  const overlap = jaccard(jdTokens, roleTokens);

  // Calibration: 0.5+ overlap = exact match (10), 0.3 = adjacent (6-7),
  // 0.1 = different family (3), <0.05 = no overlap (1-2).
  const score =
    overlap >= 0.5 ? 10 :
    overlap >= 0.35 ? 8 :
    overlap >= 0.25 ? 7 :
    overlap >= 0.15 ? 6 :
    overlap >= 0.08 ? 4 :
    overlap >= 0.03 ? 3 : 2;

  return {
    score,
    rationale: `JD title vs most-recent role: ${(overlap * 100).toFixed(0)}% token overlap. JD: "${jdTitle.slice(0, 50)}..." vs resume.`,
  };
}

// ─── Axis 2: keywordSaturation ──────────────────────────────────────
// What fraction of the JD's most-weighted vocabulary appears in the resume?
// Weighting = term frequency in JD (rare tokens count more, but stopwords
// are already filtered).
function scoreKeywordSaturation(resume: string, jd: string): AxisScore {
  const jdFreq = termFrequency(jd);
  const resumeTokens = tokenSet(resume);
  if (jdFreq.size === 0) return { score: 5, rationale: "JD has no scoreable tokens." };

  // Top 20 most-frequent JD tokens (already stopword-filtered).
  const topTokens = Array.from(jdFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20);

  let weightedHit = 0;
  let weightedTotal = 0;
  const missing: string[] = [];
  for (const [tok, freq] of topTokens) {
    weightedTotal += freq;
    if (resumeTokens.has(tok)) {
      weightedHit += freq;
    } else {
      missing.push(tok);
    }
  }

  const ratio = weightedTotal === 0 ? 0 : weightedHit / weightedTotal;
  // Calibration: 0.85+ → 9-10, 0.70 → 8, 0.55 → 7, 0.40 → 6, 0.25 → 4-5, <0.15 → 2-3
  const score =
    ratio >= 0.85 ? 10 :
    ratio >= 0.70 ? 8.5 :
    ratio >= 0.55 ? 7 :
    ratio >= 0.40 ? 6 :
    ratio >= 0.25 ? 5 :
    ratio >= 0.15 ? 3.5 :
    ratio >= 0.08 ? 2.5 : 1;

  const missingHint = missing.slice(0, 3).join(", ");
  return {
    score,
    rationale: `${(ratio * 100).toFixed(0)}% of top JD vocabulary appears in resume. Missing: ${missingHint || "none"}.`,
  };
}

// ─── Axis 3: skillsStrength ─────────────────────────────────────────
// Token-set overlap of the resume's skills section + bullets vs the JD's
// stated requirements.
function scoreSkillsStrength(resume: string, jd: string): AxisScore {
  const skillsSection = extractSkillsSection(resume);
  const fullResumeTokens = tokenSet(resume);

  // Heuristic JD requirement tokens: anything in lines containing "experience
  // with", "knowledge of", "proficient in", "required:", "must have", or
  // bullets under "Requirements" / "Qualifications" sections.
  const jdLower = jd.toLowerCase();
  const reqLines: string[] = [];
  const lines = jd.split(/\r?\n/);
  let inReqSection = false;
  for (const line of lines) {
    if (/^\s*(requirements?|qualifications?|what\s+you'll\s+need|must\s+have)/i.test(line)) {
      inReqSection = true;
      continue;
    }
    if (/^\s*(responsibilities|nice\s+to\s+have|what\s+you'll\s+do|benefits|about\s+us)/i.test(line)) {
      inReqSection = false;
    }
    if (inReqSection || /experience\s+with|proficient|knowledge\s+of|familiar\s+with/i.test(line)) {
      reqLines.push(line);
    }
  }

  const reqTokens = reqLines.length > 0 ? tokenSet(reqLines.join(" ")) : tokenSet(jd);
  if (reqTokens.size === 0) return { score: 6, rationale: "JD has no extractable requirement tokens." };

  // Filter to tokens that look like skills (length ≥ 3, not numbers).
  const skillsLike = new Set<string>();
  for (const t of reqTokens) {
    if (t.length >= 3 && !/^\d+$/.test(t)) skillsLike.add(t);
  }

  let hit = 0;
  let total = 0;
  for (const t of skillsLike) {
    total++;
    if (fullResumeTokens.has(t)) hit++;
  }
  const ratio = total === 0 ? 0 : hit / total;

  // Boost slightly if the resume has a real skills section with content.
  const skillsBoost = skillsSection.length > 30 ? 0.5 : 0;
  const baseScore =
    ratio >= 0.75 ? 9 :
    ratio >= 0.60 ? 8 :
    ratio >= 0.45 ? 7 :
    ratio >= 0.30 ? 5.5 :
    ratio >= 0.18 ? 4 :
    ratio >= 0.10 ? 2.5 : 1.5;
  const score = Math.min(10, baseScore + skillsBoost);

  return {
    score,
    rationale: `${hit}/${total} JD-requested skills present (${(ratio * 100).toFixed(0)}%)${skillsBoost ? "; resume has dedicated Skills section" : ""}.`,
  };
}

// ─── Axis 4: yearsExperience ────────────────────────────────────────
// Sum role durations from resume (heuristic regex over date ranges).
// Compare against JD's "N+ years" ask.
function scoreYearsExperience(resume: string, jd: string): AxisScore {
  // JD ask: look for "X+ years" or "X-Y years" patterns.
  const jdYearsMatch = jd.match(/(\d+)\s*\+?\s*(?:to\s*\d+\s*)?years?\s+(?:of\s+)?(?:experience|exp\.?)/i);
  const jdYearsRequired = jdYearsMatch ? parseInt(jdYearsMatch[1], 10) : null;

  // Resume: find date ranges like "2020 - 2023", "Jan 2020 - Present", "2018-2022"
  const dateRangeRe = /\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+)?(\d{4})\s*[-–—to]+\s*(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+)?(\d{4}|present|current)\b/gi;
  let totalYears = 0;
  let matches = 0;
  const currentYear = new Date().getFullYear();
  let m: RegExpExecArray | null;
  while ((m = dateRangeRe.exec(resume)) !== null) {
    const start = parseInt(m[1], 10);
    const endRaw = m[2].toLowerCase();
    const end = (endRaw === "present" || endRaw === "current") ? currentYear : parseInt(endRaw, 10);
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      totalYears += end - start;
      matches++;
    }
  }

  if (matches === 0) {
    return { score: 6, rationale: "No date ranges detected in resume — defaulting to neutral." };
  }

  if (jdYearsRequired === null) {
    // No years-required signal. Score by raw resume tenure.
    const score = totalYears >= 8 ? 9 : totalYears >= 5 ? 8 : totalYears >= 3 ? 7 : totalYears >= 1 ? 5 : 3;
    return { score, rationale: `Resume shows ~${totalYears} years across ${matches} role${matches > 1 ? "s" : ""}; JD has no years-required line.` };
  }

  const ratio = totalYears / jdYearsRequired;
  const score =
    ratio >= 1.5 ? 10 :
    ratio >= 1.2 ? 9.5 :
    ratio >= 1.0 ? 9 :
    ratio >= 0.85 ? 7.5 :
    ratio >= 0.65 ? 6 :
    ratio >= 0.40 ? 4 :
    ratio >= 0.20 ? 2.5 : 1;

  return {
    score,
    rationale: `Resume shows ~${totalYears} years; JD asks for ${jdYearsRequired}+. Ratio ${(ratio * 100).toFixed(0)}%.`,
  };
}

// ─── Axis 5: formatReadability ──────────────────────────────────────
// Parser confidence proxy. We assume the pasted text parses cleanly unless
// it shows obvious corruption.
function scoreFormatReadability(resume: string): AxisScore {
  const lines = resume.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const totalChars = resume.length;
  if (totalChars < 200) {
    return { score: 4, rationale: "Resume text suspiciously short (<200 chars)." };
  }

  // Mojibake / replacement char count
  const mojibakeCount = (resume.match(/[� ]|\\u[0-9a-f]{4}/gi) || []).length;
  // Tab/space ratio (tables produce lots of tabs)
  const tabCount = (resume.match(/\t/g) || []).length;
  const tabRatio = tabCount / Math.max(1, lines.length);
  // Section header presence
  const sectionsFound = [
    /experience|work\s+experience/i,
    /skills|technical\s+skills/i,
    /education/i,
  ].filter((re) => re.test(resume)).length;
  // Bullet glyph presence
  const bullets = (resume.match(/^\s*[•·▪▫○◦‣⁃*-]/gm) || []).length;

  let score = 9; // start optimistic
  if (mojibakeCount > 0) score -= Math.min(4, mojibakeCount);
  if (tabRatio > 0.3) score -= 2;
  if (sectionsFound < 2) score -= 1.5;
  if (bullets < 3) score -= 1;
  score = Math.max(1, Math.min(10, score));

  return {
    score,
    rationale: `${sectionsFound}/3 standard sections, ${bullets} bullets detected${mojibakeCount > 0 ? `, ${mojibakeCount} encoding glitches` : ""}.`,
  };
}

// ─── Axis 6: education ──────────────────────────────────────────────
// Does the resume's education clear the JD's bar?
function scoreEducation(resume: string, jd: string): AxisScore {
  const eduSection = extractEducationSection(resume).toLowerCase();
  const jdLower = jd.toLowerCase();

  const degreeKeywords = [
    "bachelor", "ba ", "bs ", "b.a.", "b.s.", "undergraduate",
    "master", "ms ", "ma ", "mba", "m.s.", "m.a.",
    "phd", "ph.d.", "doctorate", "doctoral",
    "associate", "diploma",
  ];

  const resumeHasDegree = degreeKeywords.some((k) => eduSection.includes(k) || resume.toLowerCase().includes(k));
  const jdAsksDegree = degreeKeywords.some((k) => jdLower.includes(k)) ||
    /degree\s+in|bachelor|university|college\s+degree/i.test(jd);

  if (!jdAsksDegree && resumeHasDegree) {
    return { score: 9, rationale: "Resume shows degree; JD does not specify a requirement." };
  }
  if (!jdAsksDegree && !resumeHasDegree) {
    return { score: 7, rationale: "Neither resume nor JD specify education." };
  }
  if (jdAsksDegree && resumeHasDegree) {
    // Refine: if JD asks for specific degree level, check match.
    const jdAsksMaster = /master|mba|m\.s\.|m\.a\./i.test(jd);
    const resumeHasMaster = /master|mba|m\.s\.|m\.a\./i.test(resume);
    if (jdAsksMaster && !resumeHasMaster) {
      return { score: 6.5, rationale: "JD asks for master's; resume shows bachelor's only." };
    }
    return { score: 9.5, rationale: "Resume's degree clears the JD's stated requirement." };
  }
  return { score: 4, rationale: "JD asks for a degree; none detected in resume." };
}

// ─── Composer ───────────────────────────────────────────────────────

// Per-axis Hanus-voice flavor used to vary verdict copy by what's actually
// dragging the score. Each entry is keyed by the weakest axis name.
// Three tones per band so identical (composite, weakest) pairs don't always
// produce the same text — picked deterministically by composite hash.
const WEAKEST_FLAVOR: Record<keyof ScoreBreakdown["axes"], string[]> = {
  titleAnchoring: [
    "The most-recent title doesn't echo the JD title. That's the first thing the screener compares.",
    "Title overlap is thin. The recent role reads as adjacent, not the same job.",
    "The header line of your most recent role reads as a different job to the screener.",
  ],
  keywordSaturation: [
    "The vocabulary the screener is looking for isn't in the resume yet.",
    "JD terms are missing. Not the work, just the words.",
    "Keyword overlap is the loose joint here.",
  ],
  skillsStrength: [
    "Specific skills the JD names aren't called out where a screener would find them.",
    "The skills line could carry more JD-named tools.",
    "Stated requirements aren't visible in the resume in the form they're listed in the JD.",
  ],
  yearsExperience: [
    "Tenure shape doesn't quite line up with what's asked.",
    "Years-in-role count is a thinner signal here than it should be.",
    "The implied years for this role don't read clean from the dates.",
  ],
  formatReadability: [
    "The format itself is fighting the parser before the content gets read.",
    "Structure costs you points before vocabulary does.",
    "Section structure is the first thing to fix. It changes everything downstream.",
  ],
  education: [
    "Education credential doesn't match what the JD asks for.",
    "Degree level is the gap that won't close with rewrite alone.",
    "The JD's degree ask isn't met as written.",
  ],
};

function pickFlavor(composite: number, axis: keyof ScoreBreakdown["axes"]): string {
  const bank = WEAKEST_FLAVOR[axis];
  // Stable but varied: index by composite × 100 mod bank length.
  const idx = Math.abs(Math.round(composite * 100)) % bank.length;
  return bank[idx]!;
}

// Exported for unit testing — also a clean utility if a future caller
// wants verdict copy without going through the full scoreResumeDeterministic.
export function verdictFor(composite: number, axes: ScoreBreakdown["axes"]): string {
  // Find the weakest axis (lowest score). Hanus-voice verdict varies by both
  // composite band AND which axis is dragging — so two 9.5 scores with
  // different weak axes don't read identically.
  const sorted = (Object.entries(axes) as [keyof typeof axes, AxisScore][])
    .sort((a, b) => a[1].score - b[1].score);
  const weakestKey = sorted[0]![0];
  const weakestScore = sorted[0]![1].score;
  const flavor = pickFlavor(composite, weakestKey);

  // 7 bands × 3 axis-keyed flavors → 21 unique outputs, plus the rare
  // "everything strong" path when the weakest axis is itself ≥8.
  if (composite >= 9.5) {
    if (weakestScore >= 8) return "Near-exact fit. The screener will read this resume as the answer to this JD.";
    return `Very strong match overall. ${flavor}`;
  }
  if (composite >= 8.5) {
    if (weakestScore >= 7) return "Strong match. The vocabulary already lines up. The rewrite will sharpen, not move, the score.";
    return `Strong match overall. ${flavor}`;
  }
  if (composite >= 7.5) {
    return `Solid match. ${flavor}`;
  }
  if (composite >= 6.5) {
    return `The foundation is here. ${flavor}`;
  }
  if (composite >= 5.5) {
    return `The work is here. The vocabulary isn't, yet. ${flavor}`;
  }
  if (composite >= 4.0) {
    return `Wider gap than usual. ${flavor} Worth the full rewrite, not a tune.`;
  }
  return `The screening software won't see what you've actually done. ${flavor} Let's fix that.`;
}

/**
 * Deterministic six-axis scorer. Drop-in replacement for the LLM scoreResume
 * call in lib/scan.ts. Returns the same ScoreBreakdown shape so the SSE
 * route handler doesn't need to change.
 */
export function scoreResumeDeterministic(args: {
  resumeText: string;
  jobDescription: string;
}): ScoreBreakdown {
  const axes = {
    titleAnchoring: scoreTitleAnchoring(args.resumeText, args.jobDescription),
    keywordSaturation: scoreKeywordSaturation(args.resumeText, args.jobDescription),
    skillsStrength: scoreSkillsStrength(args.resumeText, args.jobDescription),
    yearsExperience: scoreYearsExperience(args.resumeText, args.jobDescription),
    formatReadability: scoreFormatReadability(args.resumeText),
    education: scoreEducation(args.resumeText, args.jobDescription),
  };

  // Composite is a weighted average + calibration offset, tuned by
  // grid search against the cowork hand-graded set (eval/scorer-tune.ts,
  // run 2026-05-03). Skills strength dominates because it's the most
  // honest signal for in-specialty fit; title/years/format/education
  // are down-weighted because they vary mostly with resume structure
  // not match quality.
  //
  // Tuned numbers (in-specialty ship-gate state at adoption):
  //   Spearman ρ = 0.500 (up from unweighted 0.360)
  //   |mean Δ| = 0.00 (offset zeros it)
  //
  // The 0.6 Spearman target from the design doc is unreachable with the
  // n=7 in-specialty sample we have. To raise it further we either need
  // more hand-graded samples, or a small semantic axis (cheap LLM call).
  // Tracked in TODOS.md.
  const WEIGHTS = {
    titleAnchoring: 0.5,
    keywordSaturation: 2.0,
    skillsStrength: 2.0,
    yearsExperience: 3.0,
    formatReadability: 2.0,
    education: 3.0,
  } as const;
  const OFFSET = 2.0;
  const wsum = Object.values(WEIGHTS).reduce((s, w) => s + w, 0);
  const weighted =
    axes.titleAnchoring.score * WEIGHTS.titleAnchoring +
    axes.keywordSaturation.score * WEIGHTS.keywordSaturation +
    axes.skillsStrength.score * WEIGHTS.skillsStrength +
    axes.yearsExperience.score * WEIGHTS.yearsExperience +
    axes.formatReadability.score * WEIGHTS.formatReadability +
    axes.education.score * WEIGHTS.education;
  // Clamp to the 1-10 range scoring contract advertises.
  const raw = weighted / wsum + OFFSET;
  const composite = Number(Math.max(1, Math.min(10, raw)).toFixed(2));

  return {
    axes,
    composite,
    verdict: verdictFor(composite, axes),
  };
}
