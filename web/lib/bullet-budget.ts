// Deterministic bullet allocation for ATS-optimized rewrites.
//
// The rewrite LLM used to decide bullet counts per role from a vague
// prompt instruction ("a focused 4-bullet role beats a sprawling
// 7-bullet role"). That made allocation opaque and inconsistent.
//
// This module replaces the vibe-based allocation with a deterministic
// policy:
//
//   target_bullets(role) = min(MAX_PER_ROLE[recency_rank],
//                              relevance_adjustment(score))
//
// Total budget is capped at PAGE_BUDGET (12 bullets — single-page
// resume floor). When the sum of role targets exceeds 12, we trim from
// the bottom (lowest recency × relevance) until we fit. Trimmed roles
// keep their header line so the career timeline stays intact, but emit
// zero bullets — the role-line itself encodes the years and title.
//
// Relevance is scored from JD keyword overlap with each role's text.
// "High" = top tertile of relevance scores, "medium" = middle,
// "low" = bottom. Each tier maps to a numeric adjustment.

import { extractKeywordSignals } from "./scan";

// Most-recent role first. Index 0 = current role.
const RECENCY_WEIGHTS = [1.0, 0.85, 0.7, 0.55, 0.4];
const MAX_PER_ROLE = [5, 4, 3, 2, 2]; // hard caps before relevance adjustment
const MIN_BULLETS_HIGH_RELEVANCE = 2;

// Page-budget tiers — empirically calibrated for our typography
// (10.5pt Helvetica, 0.5" margins, ~13.65pt line height).
//
// 10 bullets ≈ 9-10 wrapped lines + 5 role headers (2 lines each) +
// skills line + tagline + contact + 3 section titles ≈ 38-40 lines,
// inside the ~52-line page-1 capacity. Reliable single-page fit.
//
// 18 bullets ≈ 30 wrapped lines + same scaffolding ≈ 60 lines → fills
// ~115% of one page → ~half of page 2 → comfortably 2 pages with a
// page break before EDUCATION.
//
// MIN_2PAGE = 14 prevents the "1.x pages" failure mode: if we can't
// hit 14 bullets honestly, we collapse back to single-page mode.
const PAGE_BUDGET_1 = 10;
const PAGE_BUDGET_2 = 18;
const MIN_2PAGE = 14;

// Auto-trigger thresholds for 2-page mode. If the user has ≥ 6 roles
// OR the natural (un-capped) budget would exceed NATURAL_TRIGGER_2,
// we switch to 2-page mode.
const ROLES_TRIGGER_2 = 6;
const NATURAL_TRIGGER_2 = 14;

export type PageMode = "1page" | "2page";

const BULLET_LINE_RE = /^\s*[-•*·▪◦]\s+/;
const SECTION_HEADER_RE = /^[A-Z][A-Z\s&]{3,}\s*:?\s*$/;

export type RoleBlock = {
  index: number; // 0 = most recent
  headerStartLine: number; // 1-indexed
  headerEndLine: number; // 1-indexed (last header line before bullets)
  bulletStartLine: number; // 1-indexed; equal to bulletEndLine+1 if no bullets
  bulletEndLine: number;
  originalBulletCount: number;
  headerText: string;
  bulletText: string;
};

export type BulletAllocation = RoleBlock & {
  recencyWeight: number;
  relevanceScore: number; // 0..1
  relevanceTier: "high" | "medium" | "low";
  targetBullets: number;
};

// Find role blocks inside the resume's experience section. A role is a
// run of one or more non-bullet header lines followed by a bullet block.
// Section headers (ALL CAPS) terminate role scanning.
export function extractRoleBlocks(resumeText: string): RoleBlock[] {
  const lines = resumeText.split(/\r?\n/);

  // Locate the EXPERIENCE section's range.
  let expStart = -1;
  let expEnd = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]!.trim();
    if (
      /^(experience|work\s+experience|professional\s+experience|employment)\s*:?\s*$/i.test(
        t,
      )
    ) {
      expStart = i + 1; // start AFTER the header line
    } else if (expStart >= 0 && SECTION_HEADER_RE.test(t)) {
      expEnd = i;
      break;
    }
  }
  if (expStart < 0) return []; // no EXPERIENCE section detected

  const roles: RoleBlock[] = [];
  let i = expStart;

  while (i < expEnd) {
    // Skip blank lines.
    while (i < expEnd && lines[i]!.trim().length === 0) i++;
    if (i >= expEnd) break;

    // Collect header lines (1 or more non-bullet, non-blank lines).
    const headerStart = i + 1; // 1-indexed
    const headerStartIdx = i;
    while (
      i < expEnd &&
      lines[i]!.trim().length > 0 &&
      !BULLET_LINE_RE.test(lines[i]!)
    ) {
      i++;
    }
    const headerEnd = i; // exclusive
    if (headerStartIdx === headerEnd) {
      i++; // shouldn't happen, defensive
      continue;
    }

    // Collect bullet block.
    const bulletStartIdx = i;
    while (
      i < expEnd &&
      (BULLET_LINE_RE.test(lines[i]!) || lines[i]!.trim().length === 0)
    ) {
      // Stop if blank line is followed by a non-bullet (next role).
      if (
        lines[i]!.trim().length === 0 &&
        i + 1 < expEnd &&
        lines[i + 1]!.trim().length > 0 &&
        !BULLET_LINE_RE.test(lines[i + 1]!)
      ) {
        break;
      }
      i++;
    }
    const bulletEndIdx = i;

    const bulletLines = lines
      .slice(bulletStartIdx, bulletEndIdx)
      .filter((l) => BULLET_LINE_RE.test(l));

    roles.push({
      index: roles.length, // assigned by appearance — most recent is first
      headerStartLine: headerStart,
      headerEndLine: headerEnd, // 1-indexed inclusive end
      bulletStartLine: bulletStartIdx + 1,
      bulletEndLine: bulletEndIdx, // 1-indexed inclusive
      originalBulletCount: bulletLines.length,
      headerText: lines.slice(headerStartIdx, headerEnd).join(" ").trim(),
      bulletText: bulletLines.join(" ").replace(BULLET_LINE_RE, ""),
    });
  }

  return roles;
}

// Score how relevant a role is to the JD. Returns a normalized 0..1.
// We use the existing keyword signal extractor: matched JD keywords in
// the role text divided by total JD keywords seen.
export function scoreRoleRelevance(roleText: string, jd: string): number {
  const sig = extractKeywordSignals(roleText, jd);
  const total = sig.matched.length + sig.missing.length;
  if (total === 0) return 0;
  return sig.matched.length / total;
}

// Map relevance score to tier using tertile split across the role set.
// If we have <3 roles, fall back to absolute thresholds.
function tierize(scores: number[]): ("high" | "medium" | "low")[] {
  if (scores.length === 0) return [];
  if (scores.length < 3) {
    return scores.map((s) =>
      s >= 0.4 ? "high" : s >= 0.2 ? "medium" : "low",
    );
  }
  const sorted = [...scores].sort((a, b) => b - a);
  const t1 = sorted[Math.floor(sorted.length / 3)]!;
  const t2 = sorted[Math.floor((2 * sorted.length) / 3)]!;
  return scores.map((s) => (s >= t1 ? "high" : s >= t2 ? "medium" : "low"));
}

// Apply the recency × relevance × max_per_role policy + page budget.
// Returns the allocation list AND the page mode that was selected.
export function allocateBullets(
  roles: RoleBlock[],
  jd: string,
): { allocations: BulletAllocation[]; pageMode: PageMode } {
  if (roles.length === 0) return { allocations: [], pageMode: "1page" };

  const relevanceScores = roles.map((r) => scoreRoleRelevance(r.bulletText + " " + r.headerText, jd));
  const tiers = tierize(relevanceScores);

  // First pass: target = min(originalBulletCount, max_per_role × tier_adj).
  // Tier multiplier: high keeps cap, medium rounds down by 1, low forces 1.
  const initial = roles.map((r, i) => {
    const recencyIdx = Math.min(i, RECENCY_WEIGHTS.length - 1);
    const recencyWeight = RECENCY_WEIGHTS[recencyIdx]!;
    const cap = MAX_PER_ROLE[recencyIdx]!;
    const tier = tiers[i]!;
    // Initial target = role's original bullets capped by recency-tier max.
    // MIN_BULLETS_HIGH_RELEVANCE is a TRIM floor (used below), not an
    // initial inflation — never claim more bullets than the role has.
    let target: number;
    if (tier === "high") {
      target = Math.min(r.originalBulletCount, cap);
    } else if (tier === "medium") {
      target = Math.min(r.originalBulletCount, Math.max(1, cap - 1));
    } else {
      target = Math.min(r.originalBulletCount, 1);
    }
    return {
      ...r,
      recencyWeight,
      relevanceScore: relevanceScores[i]!,
      relevanceTier: tier,
      targetBullets: target,
    };
  });

  const total = (xs: BulletAllocation[]) =>
    xs.reduce((s, r) => s + r.targetBullets, 0);

  // Mode selection: 2-page mode triggers when natural content is too
  // large to fit comfortably on 1 page. Single-page mode otherwise.
  const naturalTotal = total(initial);
  const wants2Page =
    roles.length >= ROLES_TRIGGER_2 || naturalTotal > NATURAL_TRIGGER_2;

  // Edge case: if we'd be in 2-page mode but the natural total is
  // below MIN_2PAGE (e.g., user has 6 roles each with 1-2 thin
  // bullets), collapse back to single-page rather than ship a
  // half-empty page 2.
  const pageMode: PageMode =
    wants2Page && naturalTotal >= MIN_2PAGE ? "2page" : "1page";
  const cap = pageMode === "2page" ? PAGE_BUDGET_2 : PAGE_BUDGET_1;

  // Trim from bottom (lowest recency × relevance) until total ≤ cap.
  let working = [...initial];
  while (total(working) > cap) {
    let trimIdx = -1;
    let trimScore = Infinity;
    for (let i = 0; i < working.length; i++) {
      const r = working[i]!;
      const minForRole = r.relevanceTier === "high" ? MIN_BULLETS_HIGH_RELEVANCE : 0;
      if (r.targetBullets <= minForRole) continue;
      const score = r.recencyWeight * (r.relevanceScore + 0.01);
      if (score < trimScore) {
        trimScore = score;
        trimIdx = i;
      }
    }
    if (trimIdx < 0) break;
    working[trimIdx] = {
      ...working[trimIdx]!,
      targetBullets: working[trimIdx]!.targetBullets - 1,
    };
  }

  // If we landed in 2-page mode but trimming pushed us below MIN_2PAGE
  // (rare — only if all roles hit their floors), retroactively flip
  // to 1-page mode and re-cap so we don't ship a sparse page 2.
  if (pageMode === "2page" && total(working) < MIN_2PAGE) {
    return allocateBulletsAtMode(initial, "1page");
  }

  return { allocations: working, pageMode };
}

// Internal helper: re-run the trim step at a forced mode. Used when the
// auto-decision needs to fall back from 2-page to 1-page.
function allocateBulletsAtMode(
  initial: BulletAllocation[],
  pageMode: PageMode,
): { allocations: BulletAllocation[]; pageMode: PageMode } {
  const cap = pageMode === "2page" ? PAGE_BUDGET_2 : PAGE_BUDGET_1;
  const total = (xs: BulletAllocation[]) =>
    xs.reduce((s, r) => s + r.targetBullets, 0);
  let working = [...initial];
  while (total(working) > cap) {
    let trimIdx = -1;
    let trimScore = Infinity;
    for (let i = 0; i < working.length; i++) {
      const r = working[i]!;
      const minForRole = r.relevanceTier === "high" ? MIN_BULLETS_HIGH_RELEVANCE : 0;
      if (r.targetBullets <= minForRole) continue;
      const score = r.recencyWeight * (r.relevanceScore + 0.01);
      if (score < trimScore) {
        trimScore = score;
        trimIdx = i;
      }
    }
    if (trimIdx < 0) break;
    working[trimIdx] = {
      ...working[trimIdx]!,
      targetBullets: working[trimIdx]!.targetBullets - 1,
    };
  }
  return { allocations: working, pageMode };
}

// Render the budget as a human-readable instruction block for the LLM.
export function formatBudgetForPrompt(
  allocations: BulletAllocation[],
  pageMode: PageMode = "1page",
): string {
  if (allocations.length === 0) return "";
  const lines = allocations.map((a) => {
    const headerSnippet = a.headerText.replace(/\s+/g, " ").slice(0, 80);
    return `- Lines ${a.headerStartLine}-${a.bulletEndLine} ("${headerSnippet}"): emit AT MOST ${a.targetBullets} bullet${a.targetBullets === 1 ? "" : "s"}`;
  });
  const total = allocations.reduce((s, a) => s + a.targetBullets, 0);
  const modeNote =
    pageMode === "2page"
      ? "TARGET LAYOUT: 2 pages, EDUCATION starts on page 2."
      : "TARGET LAYOUT: 1 page.";
  return [
    "BULLET BUDGET (deterministic — honor exactly):",
    modeNote,
    ...lines,
    `Total budget across all roles: ${total} bullets.`,
    "",
    "Within each role's cap, choose the bullets that carry the most JD keywords. Drop the rest into `drops` with a one-phrase reason. If a role's cap is 0, drop ALL its bullets — the role-header still appears in the rewrite via the timeline, but emits no bullets.",
  ].join("\n");
}
