// Enrich rewrite bullets with the verbatim "as written" text they cite.
//
// The whole-resume rewrite returns each bullet with a sourceLineRange
// [start, end] (1-indexed, inclusive) pointing into the user's original
// resume. The UI's review cards need to show the original alongside the
// rewrite so the user can see the diff and decide whether to accept.
//
// This module owns the slice + cleanup logic so the /api/scan and
// /api/scan/answer routes stay consistent.

import type { RewrittenBullet } from "./rewrite-resume";

export type BulletWithOriginal = RewrittenBullet & { originalText: string };

export function enrichBulletsWithOriginal(
  bullets: RewrittenBullet[],
  resumeText: string,
): BulletWithOriginal[] {
  const lines = resumeText.split(/\r?\n/);
  return bullets.map((b) => ({
    ...b,
    originalText: sliceLines(lines, b.sourceLineRange),
  }));
}

function sliceLines(
  lines: string[],
  range: [number, number],
): string {
  const [a, b] = range;
  const start = Math.max(1, Math.min(a, b));
  const end = Math.max(start, Math.max(a, b));
  return lines
    .slice(start - 1, end)
    .map((l) => l.replace(/^\s*[-•*·▪◦]\s+/, "").trim())
    .filter(Boolean)
    .join(" ");
}
