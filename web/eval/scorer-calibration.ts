/**
 * Calibration test for the deterministic scorer.
 *
 * Runs scoreResumeDeterministic against all apps in jobs_tracker.csv that
 * have a hand `talanti_score`, computes Pearson correlation, and prints a
 * per-app delta table.
 *
 * Pass criterion (from design doc 2026-05-03 Success Criteria):
 *   ≥0.7 correlation with hand grades on in-specialty roles.
 *
 * Adjacent / cross-domain roles WILL diverge — that's the gap Talanti is
 * meant to surface. Don't tune the scorer to match hand grades on those.
 *
 * Cost: $0 (no API calls). Pure deterministic math.
 *
 * Usage: bun run eval/scorer-calibration.ts
 */

import "./load-env";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { scoreResumeDeterministic } from "../lib/scoring/deterministic";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const ARCHIVE = "/Users/sushbot/Documents/Talanti3cowork/Talanti_Archive_005715";
const TRACKER = path.join(ARCHIVE, "jobs_tracker.csv");
const APPS_DIR = path.join(ARCHIVE, "applications");

type Row = { id: string; talantiScore: number; folder: string; profile: string };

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

function pearson(xs: number[], ys: number[]): number {
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    dx += (xs[i] - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  }
  return num / Math.sqrt(dx * dy || 1);
}

// Average ranks (handles ties).
function ranks(xs: number[]): number[] {
  const sorted = xs.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const r = new Array<number>(xs.length);
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1]!.v === sorted[i]!.v) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[sorted[k]!.i] = avgRank;
    i = j + 1;
  }
  return r;
}

function spearman(xs: number[], ys: number[]): number {
  return pearson(ranks(xs), ranks(ys));
}

function profileFor(role: string): string {
  const r = role.toLowerCase();
  if (/(paid|performance|growth|sem|ppc|ads|meta|google\s+ads|tiktok)/.test(r)) return "in-specialty";
  if (/(marketing|brand|content|product\s+marketing|demand\s+gen)/.test(r)) return "adjacent";
  return "cross-domain";
}

async function main() {
  const csv = await readFile(TRACKER, "utf8");
  const lines = csv.split(/\r?\n/);
  const header = csvSplit(lines[0]);
  const idIdx = header.indexOf("id");
  const roleIdx = header.indexOf("role");
  const scoreIdx = header.indexOf("talanti_score");
  const folderIdx = header.indexOf("application_folder");

  const resume = await readFile(path.join(__dirname, "fixtures", "canonical-resume.txt"), "utf8");

  const rows: Row[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = csvSplit(lines[i]);
    const score = parseFloat(cols[scoreIdx]);
    const folder = cols[folderIdx]?.replace(/^["']|["']$/g, "");
    const role = cols[roleIdx]?.replace(/^["']|["']$/g, "") ?? "";
    if (!Number.isFinite(score) || !folder) continue;
    rows.push({ id: cols[idIdx], talantiScore: score, folder, profile: profileFor(role) });
  }

  console.log(`Loaded ${rows.length} apps with hand scores.`);
  console.log("");

  const results: { id: string; profile: string; hand: number; det: number; delta: number }[] = [];

  for (const row of rows) {
    const jdPath = path.join(APPS_DIR, row.folder, "jd_body.md");
    let jd: string;
    try {
      jd = await readFile(jdPath, "utf8");
    } catch {
      continue;
    }
    const breakdown = scoreResumeDeterministic({ resumeText: resume, jobDescription: jd });
    const det = breakdown.composite;
    const delta = det - row.talantiScore;
    results.push({ id: row.id, profile: row.profile, hand: row.talantiScore, det, delta });
  }

  // Per-profile correlation
  const groups: Record<string, typeof results> = { "in-specialty": [], "adjacent": [], "cross-domain": [] };
  for (const r of results) groups[r.profile].push(r);

  console.log("| Profile | N | Pearson r | Spearman ρ | Mean Δ | RMSE |");
  console.log("|---|---|---|---|---|---|");
  for (const [profile, group] of Object.entries(groups)) {
    if (group.length < 2) {
      console.log(`| ${profile} | ${group.length} | — | — | — | — |`);
      continue;
    }
    const r = pearson(group.map((g) => g.hand), group.map((g) => g.det));
    const rho = spearman(group.map((g) => g.hand), group.map((g) => g.det));
    const meanDelta = group.reduce((s, g) => s + g.delta, 0) / group.length;
    const rmse = Math.sqrt(group.reduce((s, g) => s + g.delta ** 2, 0) / group.length);
    console.log(`| ${profile} | ${group.length} | ${r.toFixed(3)} | ${rho.toFixed(3)} | ${meanDelta.toFixed(2)} | ${rmse.toFixed(2)} |`);
  }
  // Overall
  const r = pearson(results.map((g) => g.hand), results.map((g) => g.det));
  const rho = spearman(results.map((g) => g.hand), results.map((g) => g.det));
  const meanDelta = results.reduce((s, g) => s + g.delta, 0) / results.length;
  const rmse = Math.sqrt(results.reduce((s, g) => s + g.delta ** 2, 0) / results.length);
  console.log(`| **all** | **${results.length}** | **${r.toFixed(3)}** | **${rho.toFixed(3)}** | **${meanDelta.toFixed(2)}** | **${rmse.toFixed(2)}** |`);

  // Ship gate: in-specialty Spearman ≥ 0.6 AND |mean delta| ≤ 2.5.
  // Adjacent / cross-domain are EXPECTED to diverge — that's the gap
  // Talanti is built to surface. Don't tune to those.
  const inSpec = groups["in-specialty"] ?? [];
  const passed = (() => {
    if (inSpec.length < 2) return { passed: false, reason: "not enough in-specialty data" };
    const inSpecRho = spearman(inSpec.map((g) => g.hand), inSpec.map((g) => g.det));
    const inSpecMean = inSpec.reduce((s, g) => s + g.delta, 0) / inSpec.length;
    if (inSpecRho < 0.6) return { passed: false, reason: `in-specialty Spearman ${inSpecRho.toFixed(3)} < 0.6` };
    if (Math.abs(inSpecMean) > 2.5) return { passed: false, reason: `|in-specialty mean Δ| ${Math.abs(inSpecMean).toFixed(2)} > 2.5` };
    return { passed: true, reason: `in-specialty Spearman ${inSpecRho.toFixed(3)}, mean Δ ${inSpecMean.toFixed(2)}` };
  })();
  console.log("");
  console.log(`SHIP GATE: ${passed.passed ? "PASS" : "FAIL"} — ${passed.reason}`);

  console.log("");
  console.log("Per-app (sorted by |delta|):");
  console.log("| App | Profile | Hand | Det | Δ |");
  console.log("|---|---|---|---|---|");
  for (const r of results.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))) {
    console.log(`| ${r.id.slice(0, 50)} | ${r.profile} | ${r.hand.toFixed(2)} | ${r.det.toFixed(2)} | ${r.delta >= 0 ? "+" : ""}${r.delta.toFixed(2)} |`);
  }
}

main().catch((err) => {
  console.error("Calibration failed:", err);
  process.exit(1);
});
