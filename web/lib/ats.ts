// Per-ATS detection. URL regex against the JD's hosting domain, with
// keyword fallback. V1 covers the systems that account for ~80% of
// posted jobs in 2026 in the user's archive: Workday, Greenhouse, Lever,
// Ashby, iCIMS, SmartRecruiters, BambooHR, Workable, JazzHR, Jobvite.
// Anything else falls back to generic.
//
// IMPORTANT (DESIGN.md / brief): the user-facing UI never names the ATS.
// This function exists for internal prompt steering only.

export type DetectedAts =
  | "workday"
  | "greenhouse"
  | "lever"
  | "ashby"
  | "icims"
  | "smartrecruiters"
  | "bamboohr"
  | "workable"
  | "jazzhr"
  | "jobvite"
  | "generic";

const PATTERNS: Array<{ ats: DetectedAts; re: RegExp }> = [
  // Strict URL/domain matches first — highest signal.
  { ats: "workday", re: /\bmyworkdayjobs\.com\b/i },
  { ats: "greenhouse", re: /\b(?:boards|job-boards)\.greenhouse\.io\b/i },
  { ats: "lever", re: /\bjobs\.lever\.co\b/i },
  { ats: "ashby", re: /\bjobs\.ashbyhq\.com\b/i },
  { ats: "icims", re: /\b[a-z0-9-]+\.icims\.com\b/i },
  { ats: "smartrecruiters", re: /\b(?:jobs|careers)\.smartrecruiters\.com\b/i },
  { ats: "bamboohr", re: /\b[a-z0-9-]+\.bamboohr\.com\b/i },
  { ats: "workable", re: /\bapply\.workable\.com\b/i },
  { ats: "jazzhr", re: /\b[a-z0-9-]+\.applytojob\.com\b/i },
  { ats: "jobvite", re: /\bjobs\.jobvite\.com\b/i },
];

// Soft keyword fallbacks — fire when the URL isn't pasted but the JD body
// names the system explicitly (e.g. "Submit your application via Greenhouse").
// Ordered most-specific to least-specific so e.g. "iCIMS" beats "icims" inside
// a longer word boundary collision.
const KEYWORD_FALLBACKS: Array<{ ats: DetectedAts; re: RegExp }> = [
  { ats: "workday", re: /\bworkday\b/i },
  { ats: "greenhouse", re: /\bgreenhouse(?:\.io)?\b/i },
  { ats: "lever", re: /\blever\.co\b|\bvia\s+lever\b/i },
  { ats: "ashby", re: /\bashby(?:hq)?\b/i },
  { ats: "icims", re: /\bicims\b/i },
  { ats: "smartrecruiters", re: /\bsmartrecruiters\b/i },
  { ats: "bamboohr", re: /\bbamboohr\b|\bbamboo\s*hr\b/i },
  { ats: "workable", re: /\bworkable\b/i },
  { ats: "jazzhr", re: /\bjazzhr\b/i },
  { ats: "jobvite", re: /\bjobvite\b/i },
];

/**
 * Try to detect the screening system from any URL pasted into the JD.
 * Falls back to keyword sniffing in the body, then 'generic'.
 */
export function detectAts(jobDescription: string): DetectedAts {
  for (const { ats, re } of PATTERNS) {
    if (re.test(jobDescription)) return ats;
  }
  for (const { ats, re } of KEYWORD_FALLBACKS) {
    if (re.test(jobDescription)) return ats;
  }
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
    case "ashby":
      return [
        "This job is screened by Ashby.",
        "Ashby parses cleanly but recruiters often filter by skill tags inside the platform.",
        "Place the strongest JD-matched skills in a dedicated Skills line near the top.",
        "Use exact-match phrasing for technical terms in the JD.",
      ].join(" ");
    case "icims":
      return [
        "This job is screened by iCIMS.",
        "iCIMS rewards: traditional resume structure (Summary, Experience, Skills, Education in that order).",
        "iCIMS penalizes: special characters in section headers, columns, text inside images.",
        "Match the JD's job title near the top of Experience exactly when the user's history supports it.",
      ].join(" ");
    case "smartrecruiters":
      return [
        "This job is screened by SmartRecruiters.",
        "SmartRecruiters is forgiving on format but its skill-matching is literal.",
        "Mirror JD vocabulary verbatim where the user's source supports it (synonyms underweight).",
      ].join(" ");
    case "bamboohr":
      return [
        "This job is screened by BambooHR.",
        "BambooHR is a small-business ATS — hiring manager reads the resume directly more than the parser does.",
        "Lead bullets with outcome and number; resist filler. Recruiter-readable beats parser-readable here.",
      ].join(" ");
    case "workable":
      return [
        "This job is screened by Workable.",
        "Workable parses well but penalizes nested bullets and decorative characters.",
        "Use plain hyphen or bullet glyphs only; flat bullet structure.",
      ].join(" ");
    case "jazzhr":
      return [
        "This job is screened by JazzHR.",
        "JazzHR is a small-business ATS with simple keyword matching.",
        "Mirror exact JD phrases for required skills where the resume supports it.",
      ].join(" ");
    case "jobvite":
      return [
        "This job is screened by Jobvite.",
        "Jobvite weights the most recent role and the top of the document heavily.",
        "Lead the most recent role's bullets with the strongest JD match.",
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
