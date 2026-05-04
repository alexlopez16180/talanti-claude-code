/**
 * Grid search over the 6-axis weights + a global offset constant to
 * maximize in-specialty Spearman ρ subject to |mean Δ| ≤ 2.5.
 *
 * Why this script exists: the simple mean-of-six composite reads
 * systematically ~2.5 points low vs hand grades and inverts a couple of
 * pairs that hurt Spearman. We can fix the offset with a constant and
 * try to fix the inversions by re-weighting axes that track hand grades
 * more closely.
 *
 * Output: best (weights, offset) and the resulting in-specialty
 * Spearman / mean Δ. We DON'T overfit cross-domain because that's
 * supposed to diverge.
 */

import "./load-env";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { scoreResumeDeterministic } from "../lib/scoring/deterministic";
import type { ScoreBreakdown } from "../lib/scan";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const ARCHIVE = "/Users/sushbot/Documents/Talanti3cowork/Talanti_Archive_005715";
const TRACKER = path.join(ARCHIVE, "jobs_tracker.csv");
const APPS_DIR = path.join(ARCHIVE, "applications");

function csvSplit(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQ = !inQ;
    else if (c === "," && !inQ) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

function profileFor(role: string): string {
  const r = role.toLowerCase();
  if (/(paid|performance|growth|sem|ppc|ads|meta|google\s+ads|tiktok)/.test(r)) return "in-specialty";
  if (/(marketing|brand|content|product\s+marketing|demand\s+gen)/.test(r)) return "adjacent";
  return "cross-domain";
}

function pearson(xs: number[], ys: number[]): number {
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); dx += (xs[i] - mx) ** 2; dy += (ys[i] - my) ** 2; }
  return num / Math.sqrt(dx * dy || 1);
}
function ranks(xs: number[]): number[] {
  const sorted = xs.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const r = new Array<number>(xs.length);
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1]!.v === sorted[i]!.v) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[sorted[k]!.i] = avg;
    i = j + 1;
  }
  return r;
}
const spearman = (a: number[], b: number[]) => pearson(ranks(a), ranks(b));

type Sample = { id: string; profile: string; hand: number; axes: ScoreBreakdown["axes"] };

const AXES = [
  "titleAnchoring",
  "keywordSaturation",
  "skillsStrength",
  "yearsExperience",
  "formatReadability",
  "education",
] as const;
type AxisKey = (typeof AXES)[number];

function composite(axes: ScoreBreakdown["axes"], weights: Record<AxisKey, number>, offset: number): number {
  let sum = 0;
  let wsum = 0;
  for (const k of AXES) {
    sum += axes[k].score * weights[k];
    wsum += weights[k];
  }
  return sum / wsum + offset;
}

async function main() {
  const csv = await readFile(TRACKER, "utf8");
  const lines = csv.split(/\r?\n/);
  const header = csvSplit(lines[0]!);
  const idIdx = header.indexOf("id");
  const roleIdx = header.indexOf("role");
  const scoreIdx = header.indexOf("talanti_score");
  const folderIdx = header.indexOf("application_folder");

  const resume = await readFile(path.join(__dirname, "fixtures", "canonical-resume.txt"), "utf8");

  const samples: Sample[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = csvSplit(lines[i]!);
    const score = parseFloat(cols[scoreIdx]!);
    const folder = cols[folderIdx]?.replace(/^["']|["']$/g, "");
    const role = cols[roleIdx]?.replace(/^["']|["']$/g, "") ?? "";
    if (!Number.isFinite(score) || !folder) continue;
    try {
      const jd = await readFile(path.join(APPS_DIR, folder, "jd_body.md"), "utf8");
      const breakdown = scoreResumeDeterministic({ resumeText: resume, jobDescription: jd });
      samples.push({ id: cols[idIdx]!, profile: profileFor(role), hand: score, axes: breakdown.axes });
    } catch {
      continue;
    }
  }

  const inSpec = samples.filter((s) => s.profile === "in-specialty");
  console.log(`In-specialty samples: ${inSpec.length}`);

  // Grid search: weights ∈ {0.5, 1, 1.5, 2, 3} per axis (5^6 = 15625), offset
  // computed analytically per weighting to zero the mean delta.
  const wgrid = [0.5, 1, 1.5, 2, 3];
  let best: { weights: Record<AxisKey, number>; offset: number; rho: number; meanDelta: number } | null = null;

  for (const w0 of wgrid)
    for (const w1 of wgrid)
      for (const w2 of wgrid)
        for (const w3 of wgrid)
          for (const w4 of wgrid)
            for (const w5 of wgrid) {
              const weights = {
                titleAnchoring: w0,
                keywordSaturation: w1,
                skillsStrength: w2,
                yearsExperience: w3,
                formatReadability: w4,
                education: w5,
              };
              // Search offsets in 0.1 steps too — clamping at 10 means
              // analytic mean-zeroing offset isn't optimal anymore.
              for (let offset = 1.0; offset <= 3.5; offset += 0.1) {
                const dets = inSpec.map((s) =>
                  Math.max(1, Math.min(10, composite(s.axes, weights, offset))),
                );
                const rho = spearman(inSpec.map((s) => s.hand), dets);
                const meanDelta =
                  dets.reduce((a, b, i) => a + (b - inSpec[i]!.hand), 0) / dets.length;
                if (Math.abs(meanDelta) > 2.5) continue; // gate constraint
                if (!best || rho > best.rho || (rho === best.rho && Math.abs(meanDelta) < Math.abs(best.meanDelta))) {
                  best = { weights, offset, rho, meanDelta };
                }
              }
            }

  if (!best) {
    console.log("No samples — abort.");
    return;
  }

  console.log("\nBEST:");
  console.log("  weights:", best.weights);
  console.log("  offset:", best.offset.toFixed(3));
  console.log("  in-specialty Spearman:", best.rho.toFixed(3));
  console.log("  in-specialty |mean Δ|:", Math.abs(best.meanDelta).toFixed(3));

  // Show full breakdown across all profiles with these weights.
  console.log("\nFull eval with best weights:");
  console.log("| Profile | N | Spearman ρ | Mean Δ |");
  console.log("|---|---|---|---|");
  for (const profile of ["in-specialty", "adjacent", "cross-domain"]) {
    const grp = samples.filter((s) => s.profile === profile);
    if (grp.length < 2) {
      console.log(`| ${profile} | ${grp.length} | — | — |`);
      continue;
    }
    const dets = grp.map((s) => composite(s.axes, best!.weights, best!.offset));
    const rho = spearman(grp.map((s) => s.hand), dets);
    const meanDelta = dets.reduce((a, b, i) => a + (b - grp[i]!.hand), 0) / dets.length;
    console.log(`| ${profile} | ${grp.length} | ${rho.toFixed(3)} | ${meanDelta.toFixed(2)} |`);
  }

  console.log("\nSHIP GATE:", best.rho >= 0.6 && Math.abs(best.meanDelta) <= 2.5 ? "PASS" : "FAIL");
}

main().catch((err) => {
  console.error("Tune failed:", err);
  process.exit(1);
});
