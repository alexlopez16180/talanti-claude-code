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
const RECENCY_WEIGHTS = [1.0, 0.85, 0.7, 0.55, 0.4, 0.3];

// Per-role caps calibrated against an audit of 22 cowork-shipped
// resumes. Real distribution: role 1 mean=3.7, role 2 mean=2.0,
// role 3 mean=1.7, role 4 mean=1.4, role 5 mean=1.3, role 6 mean=1.0.
// Modal pattern across the corpus: (4, 2, 2, 1, 1, 1) = 11 bullets.
//
// The previous (5, 4, 3, 2, 2, 2) caps over-allocated to recent roles
// AND under-allocated to mid-career roles, producing the "5/1/1/1/1"
// pattern that doesn't appear in any of Alex's shipped resumes.
const MAX_PER_ROLE = [4, 3, 2, 2, 1, 1];

// Floors. Cowork shipped resumes never have a kept role below 1 bullet.
const MIN_BULLETS_PER_ROLE = 1;
const MIN_BULLETS_HIGH_RELEVANCE = 2;

// Page-budget tiers — calibrated against actual shipped cowork resumes
// AND the new 3-line role-head layout (company / title / dates each
// isolated for ATS parser clarity, costs ~1 extra line per role).
//
// 12 bullets ≈ matches the cowork audit's median (11) plus 1 buffer.
// Audit range: 8-13. Setting cap to 12 fits 95% of cowork patterns
// without forcing trim; the fit-page retry handles the rare overflow.
// 20 bullets for 2-page mode. MIN_2PAGE = 14 to prevent "1.x pages".
const PAGE_BUDGET_1 = 12;
const PAGE_BUDGET_2 = 20;
const MIN_2PAGE = 14;

// Auto-trigger thresholds for 2-page mode.
const ROLES_TRIGGER_2 = 7;
const NATURAL_TRIGGER_2 = 16;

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
// Returns the kept allocations, dropped roles, and the page mode that
// was selected. Every kept role is guaranteed at least 1 bullet —
// roles that couldn't fit at minimum allocation are dropped entirely
// (matches the cowork archive's shipping pattern, e.g. roveir dropping
// Revol when performance-marketing relevance was too low).
export function allocateBullets(
  roles: RoleBlock[],
  jd: string,
): { allocations: BulletAllocation[]; droppedRoles: BulletAllocation[]; pageMode: PageMode } {
  if (roles.length === 0)
    return { allocations: [], droppedRoles: [], pageMode: "1page" };

  const relevanceScores = roles.map((r) =>
    scoreRoleRelevance(r.bulletText + " " + r.headerText, jd),
  );
  const tiers = tierize(relevanceScores);

  // Initial allocation: target = original bullets capped by tier-adjusted
  // recency cap. Floor is 1 (or 2 for high-relevance) but never above
  // originalBulletCount.
  const initial = roles.map((r, i) => {
    const recencyIdx = Math.min(i, RECENCY_WEIGHTS.length - 1);
    const recencyWeight = RECENCY_WEIGHTS[recencyIdx]!;
    const cap = MAX_PER_ROLE[recencyIdx]!;
    const tier = tiers[i]!;
    // Initial target capped by recency rank. Audit showed in-specialty
    // vs adjacent role-1 means are nearly identical (3.8 vs 3.7), so
    // tier doesn't differentiate the top role much. High and medium
    // both use the full cap. Low tier compresses to MIN for roles 2+
    // but preserves role 1 with one less than full cap.
    let target: number;
    if (tier === "high" || tier === "medium") {
      target = Math.min(r.originalBulletCount, cap);
    } else {
      const lowCap = i === 0 ? Math.max(MIN_BULLETS_PER_ROLE, cap - 1) : MIN_BULLETS_PER_ROLE;
      target = Math.min(r.originalBulletCount, lowCap);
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

  // Mode selection.
  const naturalTotal = total(initial);
  const wants2Page =
    roles.length >= ROLES_TRIGGER_2 || naturalTotal > NATURAL_TRIGGER_2;
  const pageMode: PageMode =
    wants2Page && naturalTotal >= MIN_2PAGE ? "2page" : "1page";

  return trimToBudget(initial, pageMode);
}

// Trim policy: remove bullets one at a time from the lowest-score role
// that's still above its floor. When every kept role is at floor and
// total still exceeds budget, drop the lowest-score role entirely and
// continue. Returns kept + dropped lists.
function trimToBudget(
  initial: BulletAllocation[],
  pageMode: PageMode,
): { allocations: BulletAllocation[]; droppedRoles: BulletAllocation[]; pageMode: PageMode } {
  const cap = pageMode === "2page" ? PAGE_BUDGET_2 : PAGE_BUDGET_1;
  const total = (xs: BulletAllocation[]) =>
    xs.reduce((s, r) => s + r.targetBullets, 0);
  const floorFor = (r: BulletAllocation) =>
    r.relevanceTier === "high"
      ? MIN_BULLETS_HIGH_RELEVANCE
      : MIN_BULLETS_PER_ROLE;
  const score = (r: BulletAllocation) =>
    r.recencyWeight * (r.relevanceScore + 0.01);

  let working = [...initial];
  const dropped: BulletAllocation[] = [];

  while (total(working) > cap) {
    // Pass 1: try to trim a bullet from a role above its floor.
    let trimIdx = -1;
    let trimScore = Infinity;
    for (let i = 0; i < working.length; i++) {
      const r = working[i]!;
      if (r.targetBullets <= floorFor(r)) continue;
      const s = score(r);
      if (s < trimScore) {
        trimScore = s;
        trimIdx = i;
      }
    }
    if (trimIdx >= 0) {
      working[trimIdx] = {
        ...working[trimIdx]!,
        targetBullets: working[trimIdx]!.targetBullets - 1,
      };
      continue;
    }

    // Pass 2: every kept role is at floor. Drop the lowest-score role
    // entirely (matches cowork's "drop Revol on roveir" pattern).
    let dropIdx = -1;
    let dropScore = Infinity;
    for (let i = 0; i < working.length; i++) {
      const r = working[i]!;
      // Refuse to drop a high-relevance role unless it's our last
      // resort — drop low/medium first.
      if (r.relevanceTier === "high" && working.some((x, j) => j !== i && x.relevanceTier !== "high")) {
        continue;
      }
      const s = score(r);
      if (s < dropScore) {
        dropScore = s;
        dropIdx = i;
      }
    }
    if (dropIdx < 0) break; // nothing left to drop, give up
    dropped.push({ ...working[dropIdx]!, targetBullets: 0 });
    working.splice(dropIdx, 1);
  }

  // 2-page fallback: if trimming pushed us below MIN_2PAGE, recurse
  // through 1-page mode to avoid sparse page 2.
  if (pageMode === "2page" && total(working) < MIN_2PAGE) {
    return trimToBudget(initial, "1page");
  }

  return { allocations: working, droppedRoles: dropped, pageMode };
}

// Render the budget as a human-readable instruction block for the LLM.
export function formatBudgetForPrompt(
  allocations: BulletAllocation[],
  pageMode: PageMode = "1page",
  droppedRoles: BulletAllocation[] = [],
): string {
  if (allocations.length === 0) return "";
  const lines = allocations.map((a) => {
    const headerSnippet = a.headerText.replace(/\s+/g, " ").slice(0, 80);
    // "EXACTLY N" — calibrated against an audit of 22 cowork-shipped
    // resumes where Alex fills caps consistently (role 2 mean = 2.0,
    // not 1). Emit N unless the source role genuinely has fewer than N
    // bullets to draw from.
    return `- Lines ${a.headerStartLine}-${a.bulletEndLine} ("${headerSnippet}"): emit EXACTLY ${a.targetBullets} bullet${a.targetBullets === 1 ? "" : "s"} — fill the cap by selecting the strongest available bullets in the cited span`;
  });
  const total = allocations.reduce((s, a) => s + a.targetBullets, 0);
  const modeNote =
    pageMode === "2page"
      ? "TARGET LAYOUT: 2 pages, EDUCATION starts on page 2."
      : "TARGET LAYOUT: 1 page.";
  const droppedBlock =
    droppedRoles.length > 0
      ? [
          "",
          "ROLES DROPPED ENTIRELY (do NOT emit bullets for these — list them in `drops`):",
          ...droppedRoles.map((d) => {
            const snip = d.headerText.replace(/\s+/g, " ").slice(0, 80);
            return `- Lines ${d.headerStartLine}-${d.bulletEndLine} ("${snip}"): drop all bullets, reason="lower priority for this JD"`;
          }),
        ]
      : [];
  return [
    "BULLET BUDGET (deterministic — honor exactly):",
    modeNote,
    ...lines,
    `Total budget across kept roles: ${total} bullets.`,
    ...droppedBlock,
    "",
    "Rules: (1) every kept role MUST have at least 1 bullet. (2) FILL the cap — emit exactly N bullets per role unless the source role contains fewer than N. Calibrated against 22 cowork-shipped resumes (role 2 averages 2 bullets, role 3 averages 1.7). Thin output reads 'this role didn't matter,' which is wrong for kept roles. (3) ONE output bullet per ONE source bullet. Do NOT compact two source bullets into one rewritten bullet. Each output bullet's sourceLineRange must point to a single contiguous source bullet, not span multiple. (4) Bullets you don't keep go into `drops`. (5) For roles in the dropped list above, emit 0 bullets and add the role's full line range to `drops`.",
  ].join("\n");
}
