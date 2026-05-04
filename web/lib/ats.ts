// Per-ATS detection. URL regex against the JD's hosting domain.
// V1 covers Workday, Greenhouse, Lever. Anything else falls back to generic.
//
// IMPORTANT (DESIGN.md / brief): the user-facing UI never names the ATS.
// This function exists for internal prompt steering only.

export type DetectedAts = "workday" | "greenhouse" | "lever" | "generic";

const PATTERNS: Array<{ ats: DetectedAts; re: RegExp }> = [
  { ats: "workday", re: /\bmyworkdayjobs\.com\b/i },
  { ats: "greenhouse", re: /\bboards\.greenhouse\.io\b/i },
  { ats: "lever", re: /\bjobs\.lever\.co\b/i },
];

/**
 * Try to detect the screening system from any URL pasted into the JD.
 * Falls back to keyword sniffing in the body, then 'generic'.
 */
export function detectAts(jobDescription: string): DetectedAts {
  for (const { ats, re } of PATTERNS) {
    if (re.test(jobDescription)) return ats;
  }
  // Soft fallback: keyword sniff. Greenhouse and Lever often add boilerplate
  // about their hosting; Workday job posts often include "myworkday" ID strings.
  if (/\bworkday\b/i.test(jobDescription)) return "workday";
  if (/\bgreenhouse\b/i.test(jobDescription)) return "greenhouse";
  if (/\blever\b/i.test(jobDescription)) return "lever";
  return "generic";
}

/**
 * Internal-only prompt suffix per detected system.
 * Tuning notes live in the eval suite (per-ats-tuning.eval.jsonl, Phase 3).
 */
export function atsPromptSuffix(ats: DetectedAts): string {
  switch (ats) {
    case "workday":
      return [
        "This job is screened by Workday Illuminate.",
        "Workday rewards: standard section headers (Experience, Education, Skills),",
        "literal keyword matches over synonyms, and explicit years-of-experience phrasing.",
        "Workday penalizes: nested bullets, headers in tables, decorative characters.",
      ].join(" ");
    case "greenhouse":
      return [
        "This job is screened by Greenhouse.",
        "Greenhouse rewards: clean section structure and recognizable role titles.",
        "Greenhouse is more forgiving on formatting but still parses bullets line-by-line.",
        "Match the role title in the user's most recent bullet to the posting where honest.",
      ].join(" ");
    case "lever":
      return [
        "This job is screened by Lever.",
        "Lever rewards: concise bullets and explicit impact verbs.",
        "Lever is friendly to varied formatting but heavily weights the top third of the resume.",
        "Lead with the strongest match in each role.",
      ].join(" ");
    case "generic":
    default:
      return [
        "This job is screened by an unknown system. Default to conservative formatting:",
        "standard headers, plain bullets, no tables, explicit role titles, and",
        "literal keyword matches where the user's source text supports them.",
      ].join(" ");
  }
}
