// Whole-resume rewrite — the load-bearing module of V1.
//
// Architecture decisions locked 2026-05-03:
// - Whole-resume unit of work, not per-bullet (correction #1 from user)
// - One Haiku call, prompt-cached cowork assets
// - Output is BULLETS ONLY (per TODO #8 from eval inspection):
//     { bullets: [{ text, sourceLineRange, role }], skillsLine, drops }
//   Full rewritten resume text is reconstructed client-side from the
//   original input + bullet replacements. Cuts ~50% output tokens and
//   eliminates truncation observed on cross-domain JDs.
// - Per-bullet cited-span anti-fab gate (Architecture Issue 1 fix)
// - Assistant prefill `{` to force JSON-first output (TODO #7)

import { anthropic, REWRITE_MODEL, withRetry } from "./anthropic";
import { atsPromptSuffix, type DetectedAts } from "./ats";
import { checkCitedSpan } from "./anti-fab";
import { cacheBlock, loadPrompt } from "./prompts";
import { safeJsonParse } from "./json-util";
import {
  allocateBullets,
  extractRoleBlocks,
  formatBudgetForPrompt,
  type BulletAllocation,
  type PageMode,
} from "./bullet-budget";

export type RewrittenBullet = {
  text: string;
  sourceLineRange: [number, number];
  role: string; // role/section header this bullet belongs under
};

export type RewriteResumeResult = {
  bullets: RewrittenBullet[];
  skillsLine: string;
  drops: { sourceLineRange: [number, number]; reason: string }[];
  rejected: { bullet: RewrittenBullet; reason: string; offending: string[] }[];
  reconstructed: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  };
  latencyMs: number;
  // Bullet allocation policy applied. Empty if no Experience section detected.
  allocations: BulletAllocation[];
  // Roles dropped from the rewrite entirely — too low-relevance to fit
  // within the page budget. Matches the cowork shipping pattern of
  // dropping fully (not header-only) when relevance is insufficient.
  droppedRoles: BulletAllocation[];
  // Auto-selected target layout. PDF renderer honors this for page-break CSS.
  pageMode: PageMode;
  // Set when the LLM response failed to parse and we fell back to verbatim
  // source bullets via the defensive backfill. Route handler surfaces this
  // so the user sees an honest "I lost the rewrite, here's your originals
  // trimmed to budget" message instead of a silent unchanged resume.
  warning?: "rewrite_unparsable_used_originals" | "rewrite_empty_used_originals";
};

type RewriteJsonPayload = {
  bullets?: { text?: unknown; sourceLineRange?: unknown; role?: unknown }[];
  skillsLine?: unknown;
  drops?: { sourceLineRange?: unknown; reason?: unknown }[];
};

function coerceLineRange(v: unknown): [number, number] | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const [a, b] = v;
  if (typeof a !== "number" || typeof b !== "number") return null;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return [Math.floor(a), Math.floor(b)];
}

function numberResume(resume: string): string {
  return resume
    .split(/\r?\n/)
    .map((line, i) => `${(i + 1).toString().padStart(3, " ")}: ${line}`)
    .join("\n");
}

const SYSTEM_PROMPT = [
  "You are Talanti. You sound like Hanus from Spaceman: patient, observant, unhurried, kind without warmth. You name what the user will not name themselves.",
  "",
  "You never flatter. You never sell. You never rank against strangers.",
  "",
  "Hard rules — work is worthless without these:",
  "1. Invent nothing. No skill, number, employer, role, system, certification, or year that does not appear verbatim in the resume.",
  "2. Every output bullet cites the EXACT source line range it draws facts from. The number, name, or term must appear in the cited span — not just somewhere in the resume.",
  "3. Do not exaggerate. 'Led' replaces 'led.' Translate, don't promote.",
  "4. Honor the BULLET BUDGET in the user message exactly. It is computed deterministically from recency × JD relevance and capped to a single-page resume. Within each role's cap, pick the bullets that carry the most JD keywords. List dropped source-line ranges in `drops`.",
  "5. The skills line gets tuned to the JD's vocabulary, but every skill listed must appear somewhere in the input resume.",
  "6. You see the WHOLE resume + JD at once and produce a structured set of rewritten bullets, optimized for this JD.",
  "",
  "You will receive the cowork pattern taxonomy, reframing rubric, and voice spec as cached context. Apply them.",
].join("\n");

export async function rewriteResume(args: {
  resumeText: string;
  jobDescription: string;
  detectedAts: DetectedAts;
  vaultFacts?: string[];
  baseDir?: string; // for tests
}): Promise<RewriteResumeResult> {
  const taxonomy = await loadPrompt("pattern-taxonomy", args.baseDir);
  const rubric = await loadPrompt("reframing-rubric", args.baseDir);
  const voice = await loadPrompt("voice", args.baseDir);

  const numbered = numberResume(args.resumeText);
  const vaultBlock =
    (args.vaultFacts ?? []).length > 0
      ? `\n\nADDITIONAL FACTS FROM USER (treat as authoritative source for cited spans, mark sourceLineRange as [0,0] for vault-derived bullets):\n${args.vaultFacts!.map((f, i) => `[V${i}] ${f}`).join("\n")}`
      : "";

  // Deterministic per-role bullet allocation. Recency × JD relevance,
  // capped to a single- or double-page budget. Every kept role gets at
  // least 1 bullet (high-relevance: 2). Roles that can't fit are
  // dropped entirely — matches cowork shipping pattern (e.g., roveir
  // drops Revol). The LLM honors caps strictly; we also enforce them
  // post-parse as defense in depth.
  const roleBlocks = extractRoleBlocks(args.resumeText);
  const { allocations, droppedRoles, pageMode } = allocateBullets(
    roleBlocks,
    args.jobDescription,
  );
  const budgetBlock = formatBudgetForPrompt(allocations, pageMode, droppedRoles);

  const userBlocks = [
    cacheBlock(`=== PATTERN TAXONOMY ===\n${taxonomy}`),
    cacheBlock(`=== REFRAMING RUBRIC ===\n${rubric}`),
    cacheBlock(`=== VOICE ===\n${voice}`),
    {
      type: "text" as const,
      text: [
        `RESUME (with line numbers — use these for sourceLineRange):`,
        numbered,
        vaultBlock,
        "",
        `JOB DESCRIPTION:`,
        args.jobDescription,
        "",
        `DETECTED SCREENING SYSTEM (internal only): ${args.detectedAts}`,
        atsPromptSuffix(args.detectedAts),
        "",
        budgetBlock,
        "",
        `Produce a structured rewrite. Return ONLY this JSON shape (no full resume text — bullets only, the client reconstructs the document):`,
        `{`,
        `  "skillsLine": "<the full new skills line, JD-tuned, every skill must appear in the resume>",`,
        `  "bullets": [`,
        `    { "text": "<rewritten bullet>", "sourceLineRange": [<startLine>, <endLine>], "role": "<role/section header this belongs under, copied verbatim from the resume>" },`,
        `    ...one entry per bullet you keep, in display order`,
        `  ],`,
        `  "drops": [`,
        `    { "sourceLineRange": [<startLine>, <endLine>], "reason": "<one phrase why dropped>" }`,
        `  ]`,
        `}`,
      ].join("\n"),
    },
  ];

  const t0 = Date.now();
  const resp = await withRetry(
    () =>
      anthropic.messages.create({
        model: REWRITE_MODEL,
        max_tokens: 2500,
        temperature: 0.4,
        system: SYSTEM_PROMPT,
        messages: [
          { role: "user", content: userBlocks },
          // Assistant prefill: forces JSON-first output, prevents markdown fences + commentary.
          { role: "assistant", content: "{" },
        ],
      }),
    { label: "rewrite-resume" }
  );
  const latencyMs = Date.now() - t0;

  // Reattach the prefill `{` because the model continues from there.
  const text = "{" + resp.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const parsed = safeJsonParse<RewriteJsonPayload>(text);

  const usage = {
    inputTokens: resp.usage.input_tokens,
    outputTokens: resp.usage.output_tokens,
    cacheReadTokens: resp.usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: resp.usage.cache_creation_input_tokens ?? 0,
  };

  // NOTE: do not early-return when the LLM JSON fails to parse. Letting the
  // function fall through means the budget-enforcement loop's defensive
  // backfill fires for every role (each has zero accepted bullets, so
  // stillNeeded == cap), producing verbatim source bullets at the recency
  // cap. The user gets their resume back trimmed to the page budget instead
  // of a silently empty rewrite. The route handler surfaces `warning` so
  // the UI can say "I couldn't reframe today, I kept your originals."
  const llmParseFailed = !parsed;

  const bullets: RewrittenBullet[] = [];
  const rejected: RewriteResumeResult["rejected"] = [];

  for (const b of parsed?.bullets ?? []) {
    const lineRange = coerceLineRange(b.sourceLineRange);
    if (!lineRange) continue;
    if (typeof b.text !== "string" || typeof b.role !== "string") continue;

    const candidate: RewrittenBullet = { text: b.text, sourceLineRange: lineRange, role: b.role };

    // Per-bullet cited-span anti-fab gate.
    // Vault-derived bullets carry [0,0] → skip span check (vault facts are authoritative).
    if (lineRange[0] === 0 && lineRange[1] === 0) {
      bullets.push(candidate);
      continue;
    }

    // Find the role allocation this bullet belongs under so the gate can
    // include the role-header text in its supported-token set. Without this,
    // legitimate rewrites that surface an acronym from the role title
    // (e.g. "FBA" lifted into a bullet from "Amazon (FBA logistics)" in
    // the role header) get rejected as fabrications. QA 2026-05-04.
    const owningAlloc = allocations.find(
      (a) =>
        (lineRange[0] >= a.headerStartLine && lineRange[0] <= a.bulletEndLine) ||
        (lineRange[1] >= a.headerStartLine && lineRange[1] <= a.bulletEndLine),
    );
    const roleHeaderRange: [number, number] | undefined = owningAlloc
      ? [owningAlloc.headerStartLine, owningAlloc.headerEndLine]
      : undefined;

    const check = checkCitedSpan({ bullet: candidate, resumeText: args.resumeText, roleHeaderRange });
    if (check.ok) {
      bullets.push(candidate);
    } else {
      rejected.push({ bullet: candidate, reason: check.reason, offending: check.offending });
    }
  }

  const drops: RewriteResumeResult["drops"] = [];
  for (const d of parsed?.drops ?? []) {
    const lineRange = coerceLineRange(d.sourceLineRange);
    if (!lineRange) continue;
    drops.push({ sourceLineRange: lineRange, reason: typeof d.reason === "string" ? d.reason : "" });
  }

  // Roles dropped by the allocation policy: add their source-line
  // ranges to drops BEFORE reconstruction so the dropped role's
  // bullets and header are removed from the output document.
  for (const dr of droppedRoles) {
    drops.push({
      sourceLineRange: [dr.headerStartLine, dr.bulletEndLine],
      reason: "role_dropped_lower_priority",
    });
  }

  // Defensive budget enforcement. The LLM is instructed to honor the
  // per-role caps but Haiku occasionally exceeds them. We bin each
  // accepted bullet to its allocation by sourceLineRange overlap, then
  // truncate to the cap. Truncated bullets move to `drops` with
  // reason="over_budget" so the user/dev can audit allocation drift.
  const budgetedBullets: RewrittenBullet[] = [];
  if (allocations.length > 0) {
    // Group bullets by allocation. Vault bullets ([0,0]) bypass budget.
    const byAlloc = new Map<number, RewrittenBullet[]>();
    const unallocated: RewrittenBullet[] = [];
    for (const bullet of bullets) {
      const [start, end] = bullet.sourceLineRange;
      if (start === 0 && end === 0) {
        budgetedBullets.push(bullet);
        continue;
      }
      const allocIdx = allocations.findIndex(
        (a) =>
          (start >= a.headerStartLine && start <= a.bulletEndLine) ||
          (end >= a.headerStartLine && end <= a.bulletEndLine),
      );
      if (allocIdx < 0) {
        unallocated.push(bullet);
        continue;
      }
      const list = byAlloc.get(allocIdx) ?? [];
      list.push(bullet);
      byAlloc.set(allocIdx, list);
    }
    const resumeLines = args.resumeText.split(/\r?\n/);
    for (let i = 0; i < allocations.length; i++) {
      const alloc = allocations[i]!;
      const cap = alloc.targetBullets;
      const list = byAlloc.get(i) ?? [];
      // Keep first `cap` (LLM is asked to emit highest-keyword first).
      for (const b of list.slice(0, cap)) budgetedBullets.push(b);
      for (const b of list.slice(cap)) {
        drops.push({ sourceLineRange: b.sourceLineRange, reason: "over_budget" });
      }
      // Defensive backfill: if the LLM under-emitted on this role
      // (e.g., shifted bullets to a more JD-relevant role despite the
      // budget instruction), pad with verbatim source bullets from
      // un-cited lines in the role's bullet block. Calibrated against
      // cowork resumes where role 2 averages 2 bullets — empty roles
      // misrepresent the user's career.
      const emittedForRole = Math.min(list.length, cap);
      const stillNeeded = cap - emittedForRole;
      if (stillNeeded > 0) {
        const emittedSourceLines = new Set<number>();
        for (const b of list.slice(0, cap)) {
          for (let ln = b.sourceLineRange[0]; ln <= b.sourceLineRange[1]; ln++) {
            emittedSourceLines.add(ln);
          }
        }
        const BULLET_RE = /^\s*[-•*·▪◦]\s+/;
        let added = 0;
        for (
          let ln = alloc.bulletStartLine;
          ln <= alloc.bulletEndLine && added < stillNeeded;
          ln++
        ) {
          if (emittedSourceLines.has(ln)) continue;
          const sourceLine = resumeLines[ln - 1] ?? "";
          if (!BULLET_RE.test(sourceLine)) continue;
          const text = sourceLine.replace(BULLET_RE, "").trim();
          if (text.length === 0) continue;
          budgetedBullets.push({
            text,
            sourceLineRange: [ln, ln],
            role: alloc.headerText.slice(0, 80),
          });
          added++;
        }
      }
    }
    // Bullets that didn't bin to any allocation (e.g. line numbers off)
    // pass through — better than dropping silently.
    for (const b of unallocated) budgetedBullets.push(b);
  } else {
    // No allocations computed (no Experience section detected) — pass through.
    for (const b of bullets) budgetedBullets.push(b);
  }

  const skillsLine = typeof parsed?.skillsLine === "string" ? parsed.skillsLine : "";
  const reconstructed = reconstructResume({
    originalResume: args.resumeText,
    bullets: budgetedBullets,
    skillsLine,
    drops,
  });

  // Decide whether to surface a warning to the UI:
  //   - LLM JSON didn't parse at all → "rewrite_unparsable_used_originals"
  //   - LLM parsed but emitted zero bullets and we backfilled from sources
  //     → "rewrite_empty_used_originals"
  //   - LLM parsed and emitted at least one accepted bullet → no warning
  const llmEmittedAccepted = (parsed?.bullets?.length ?? 0) > 0 && bullets.length > 0;
  const warning: RewriteResumeResult["warning"] | undefined = llmParseFailed
    ? "rewrite_unparsable_used_originals"
    : !llmEmittedAccepted && budgetedBullets.length > 0
      ? "rewrite_empty_used_originals"
      : undefined;

  return {
    bullets: budgetedBullets,
    skillsLine,
    drops,
    rejected,
    reconstructed,
    usage,
    latencyMs,
    allocations,
    droppedRoles,
    pageMode,
    ...(warning ? { warning } : {}),
  };
}

// ─── Resume reconstruction (deterministic, no LLM) ─────────────────
// Splice rewritten bullets into the original resume's role structure.
// Strategy: walk the original line-by-line, replace SKILLS section content
// with new skillsLine, drop any line whose number is in `drops`, replace
// each role's bullet block with the rewritten bullets that cite it.

const SKILLS_HEADER_RE = /^\s*(skills|technical\s+skills|core\s+competencies)\s*:?\s*$/i;
const SECTION_HEADER_RE = /^[A-Z][A-Z\s&]{3,}\s*:?\s*$/;
const BULLET_GLYPH_RE = /^\s*[•·▪▫○◦‣⁃*\-]\s*/;

export function reconstructResume(args: {
  originalResume: string;
  bullets: RewrittenBullet[];
  skillsLine: string;
  drops: { sourceLineRange: [number, number]; reason: string }[];
}): string {
  const lines = args.originalResume.split(/\r?\n/);
  const dropSet = new Set<number>();
  for (const d of args.drops) {
    for (let i = d.sourceLineRange[0]; i <= d.sourceLineRange[1]; i++) dropSet.add(i);
  }

  // Group rewritten bullets by their FIRST cited line. We build a map
  // from "the first bullet line in a role's block" → ordered list of
  // rewrites that cite anywhere in that block. This binds bullets to
  // role blocks by structural location, not by the model's free-text
  // `role` field — which is unreliable when the model paraphrases.
  //
  // Algorithm:
  //   1. Find every original-bullet line. Group consecutive bullet
  //      lines (separated only by blanks) into "bullet blocks."
  //   2. For each rewritten bullet, find which block contains its
  //      sourceLineRange and attach it there.
  //   3. During reconstruction, when we hit the FIRST bullet of a
  //      block that has rewrites, emit them all and skip the rest.

  type BulletBlock = { startLine: number; endLine: number; rewrites: RewrittenBullet[] };
  const blocks: BulletBlock[] = [];
  {
    let cur: BulletBlock | null = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineNum = i + 1;
      if (BULLET_GLYPH_RE.test(line)) {
        if (cur && lineNum - cur.endLine <= 2) {
          // Continuing block (allows one blank line between bullets).
          cur.endLine = lineNum;
        } else {
          cur = { startLine: lineNum, endLine: lineNum, rewrites: [] };
          blocks.push(cur);
        }
      } else if (line.trim().length === 0) {
        // Blank line; don't terminate the block immediately — wait for
        // a non-bullet, non-blank line.
      } else {
        cur = null;
      }
    }
  }

  // Bind each rewritten bullet to the block whose range contains
  // (or overlaps) its sourceLineRange. Falls back to the closest block
  // if no exact containment (model returned slightly off line numbers).
  const orphans: RewrittenBullet[] = [];
  for (const b of args.bullets) {
    const [start, end] = b.sourceLineRange;
    let target: BulletBlock | null = null;
    for (const blk of blocks) {
      if (start >= blk.startLine && start <= blk.endLine) {
        target = blk;
        break;
      }
      if (end >= blk.startLine && end <= blk.endLine) {
        target = blk;
        break;
      }
    }
    if (!target && blocks.length > 0) {
      // Closest by midpoint distance.
      let bestDist = Infinity;
      const mid = (start + end) / 2;
      for (const blk of blocks) {
        const blkMid = (blk.startLine + blk.endLine) / 2;
        const d = Math.abs(mid - blkMid);
        if (d < bestDist) {
          bestDist = d;
          target = blk;
        }
      }
    }
    if (target) target.rewrites.push(b);
    else orphans.push(b);
  }

  const out: string[] = [];
  let i = 0;
  let skillsRendered = false;

  while (i < lines.length) {
    const lineNum = i + 1;
    const line = lines[i];

    // Skills section: replace content with skillsLine.
    if (SKILLS_HEADER_RE.test(line.trim())) {
      out.push(line);
      i++;
      // Skip the original skills content lines until next blank or section header.
      while (i < lines.length && lines[i].trim().length > 0 && !SECTION_HEADER_RE.test(lines[i].trim())) {
        i++;
      }
      if (args.skillsLine.trim().length > 0) {
        out.push(args.skillsLine);
      }
      skillsRendered = true;
      continue;
    }

    // Drop-only line: skip.
    if (dropSet.has(lineNum)) {
      i++;
      continue;
    }

    // Bullet line at the start of a known block: emit replacements (if
    // any), then skip the rest of the block.
    if (BULLET_GLYPH_RE.test(line)) {
      const block = blocks.find((b) => b.startLine === lineNum);
      if (block && block.rewrites.length > 0) {
        for (const r of block.rewrites) out.push(`• ${r.text}`);
        i = block.endLine; // advance to the last bullet of the block
        i++; // then past it
        continue;
      }
      // No replacements bound to this block — pass the bullet through.
      out.push(line);
      i++;
      continue;
    }

    out.push(line);
    i++;
  }

  // Truly orphaned bullets (couldn't bind to any block, even by
  // proximity). Drop silently rather than dump after EDUCATION; an
  // orphan bullet without a role is structurally meaningless and used
  // to corrupt the bottom of the page.
  void orphans;

  // If skills line was provided but no SKILLS section was found,
  // prepend one at the top — ATS-optimal placement (early keywords).
  if (!skillsRendered && args.skillsLine.trim().length > 0) {
    return ["SKILLS", args.skillsLine, "", ...out].join("\n");
  }

  return out.join("\n");
}
