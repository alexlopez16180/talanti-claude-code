/**
 * Talanti V1 — eval harness
 *
 * Runs the scan pipeline against ~30 hand-graded applications from the
 * Talanti3cowork archive and compares Talanti's output to ground truth.
 *
 * Ground truth lives in:
 *   - jobs_tracker.csv           (per-application talanti_score, ats_score, ats_platform)
 *   - <app>/ats_report.md         (per-axis scoring, Greenhouse/Lever/Workday/etc rubric)
 *   - <app>/jd_body.md            (verbatim JD)
 *   - <app>/resume.tex            (Alex's hand-tailored final)
 *   - user_library/anti_fab_log.md (labeled fabrication fixtures)
 *
 * Test input for every run: the canonical resume at
 *   eval/fixtures/canonical-resume.txt
 * (Alex's general-marketing resume, NOT pre-tailored to any specific JD.)
 *
 * Output: a markdown report at eval/results/eval-{timestamp}.md
 *
 * Usage: bun run eval (or directly: bun run eval/run.ts)
 *
 * No DB writes. No HTTP. Pure in-process import of the scan logic.
 */

// MUST be first — loads .env.local into process.env before any module that
// reads env vars at load time (e.g. lib/anthropic.ts) is imported.
import "./load-env";

import { readFile, readdir, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { detectAts, type DetectedAts } from "../lib/ats";
import { extractBullets, extractKeywordSignals, rewriteBullet, scoreResume, type ScoreBreakdown } from "../lib/scan";

// __dirname compat for ESM (Bun runs run.ts as ESM).
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const ARCHIVE = "/Users/sushbot/Documents/Talanti3cowork/Talanti_Archive_005715";
const APPS_DIR = path.join(ARCHIVE, "applications");
const TRACKER = path.join(ARCHIVE, "jobs_tracker.csv");

type TrackerRow = {
  id: string;
  company: string;
  role: string;
  status: string;
  ats_platform: string;
  talanti_score: string;
  ats_score: string;
  jd_url: string;
  application_folder: string;
  notes: string;
};

type EvalResult = {
  app: string;
  jdLength: number;
  resumeLength: number;
  // Talanti output
  talantiScore: number;
  talantiVerdict: string;
  talantiAts: DetectedAts;
  bulletsExtracted: number;
  bulletsAttempted: number;
  bulletsAccepted: number;
  bulletsRejectedByGate: number;
  bulletsRejectedByGrader: number;
  bulletsModelDeclined: number;
  bulletsUnparsable: number;
  avgConfidence: number | null;
  axes: ScoreBreakdown["axes"] | null;
  durationMs: number;
  // Ground truth
  expectedScore: number | null;        // talanti_score from tracker (0-10 → ×10 to compare)
  expectedAts: string | null;          // ats_platform from tracker
  expectedAtsScore: number | null;     // recruiter-facing estimate
  // Diff
  scoreDelta: number | null;           // talanti - expected (both on 0-100)
  atsMatch: boolean | "partial" | null;
  // Sample reframes
  sampleReframes: Array<{
    original: string;
    reframed: string | null;
    confidence: number;
    rejected: boolean;
  }>;
  errors: string[];
};

// ---------------------------------------------------------------------------
// CSV parser. Handles quoted fields and embedded commas/newlines.
// ---------------------------------------------------------------------------
function parseCsv(text: string): TrackerRow[] {
  const rows: string[][] = [];
  let cur: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else {
      if (c === '"') {
        inQuotes = true;
      } else if (c === ",") {
        cur.push(field);
        field = "";
      } else if (c === "\n") {
        cur.push(field);
        rows.push(cur);
        cur = [];
        field = "";
      } else if (c === "\r") {
        // skip
      } else {
        field += c;
      }
    }
  }
  if (field.length > 0 || cur.length > 0) {
    cur.push(field);
    rows.push(cur);
  }
  if (rows.length === 0) return [];
  const header = rows[0];
  return rows.slice(1).map((row) => {
    const obj: Record<string, string> = {};
    header.forEach((h, i) => {
      obj[h] = row[i] ?? "";
    });
    return obj as unknown as TrackerRow;
  });
}

// ---------------------------------------------------------------------------
// Map an application folder name to a tracker row. Folder slugs and tracker
// IDs differ subtly (date suffixes, company shorthand). Match on substring of
// company + role tokens.
// ---------------------------------------------------------------------------
function findTrackerRow(folder: string, rows: TrackerRow[]): TrackerRow | null {
  // Direct: folder name appears in either id or application_folder column.
  for (const r of rows) {
    if (r.id === folder) return r;
    if (r.application_folder === folder) return r;
    if (r.application_folder?.endsWith(`/${folder}`)) return r;
  }
  // Loose match: shared first token (company slug).
  const companyKey = folder.split("_")[0];
  for (const r of rows) {
    if (r.id?.startsWith(companyKey) && r.application_folder?.includes(folder.split("_").slice(0, 2).join("_"))) {
      return r;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Run scan in-process. Mirrors the logic in app/api/scan/route.ts but without
// SSE streaming or DB writes.
// ---------------------------------------------------------------------------
async function runScan(resumeText: string, jobDescription: string, jobUrl: string | null) {
  const start = Date.now();
  // Use the URL when present — most reliable ATS signal. Falls back to body
  // text sniffing when missing or unrecognized.
  const detectionInput = jobUrl ? `${jobUrl}\n${jobDescription}` : jobDescription;
  const detectedAts = detectAts(detectionInput);
  const bullets = extractBullets(resumeText);
  const target = bullets.slice(0, 8);
  const [candidates, breakdown] = await Promise.all([
    Promise.all(
      target.map((bullet) =>
        rewriteBullet({
          resumeText,
          jobDescription,
          detectedAts,
          bullet,
        }).catch((err) => ({
          bullet,
          reframed: null as string | null,
          sourceSpanStart: bullet.lineStart,
          sourceSpanEnd: bullet.lineEnd,
          confidence: 0,
          rejected: true,
          rejectionReason: `error:${err instanceof Error ? err.message : "unknown"}`,
        }))
      )
    ),
    scoreResume({ resumeText, jobDescription }).catch((err) => {
      console.log(`[eval] score-error ${err instanceof Error ? err.message : "unknown"}`);
      return null;
    }),
  ]);
  const sig = extractKeywordSignals(resumeText, jobDescription);
  const durationMs = Date.now() - start;
  return { detectedAts, bullets, candidates, breakdown, sig, durationMs };
}

// ---------------------------------------------------------------------------
// Verdict copy mirrors the route handler.
// ---------------------------------------------------------------------------
function verdictFor(score: number): string {
  if (score >= 85) return "Strong match. The vocabulary already lines up.";
  if (score >= 70) return "Solid foundation. A handful of bullets need re-pointing.";
  if (score >= 55) return "The work is here. The vocabulary isn't, yet.";
  if (score >= 40) return "Wider gap than usual. Worth doing the rewrite.";
  return "The screening software won't see what you've actually done. Let's fix that.";
}

async function evalApp(folder: string, resumeText: string, tracker: TrackerRow[]): Promise<EvalResult> {
  const errors: string[] = [];
  const folderPath = path.join(APPS_DIR, folder);

  // Load JD body.
  let jobDescription = "";
  try {
    jobDescription = await readFile(path.join(folderPath, "jd_body.md"), "utf8");
  } catch {
    errors.push("missing_jd_body");
  }

  const trackerRow = findTrackerRow(folder, tracker);

  // Defaults if scan fails.
  const result: EvalResult = {
    app: folder,
    jdLength: jobDescription.length,
    resumeLength: resumeText.length,
    talantiScore: 0,
    talantiVerdict: "",
    talantiAts: "generic",
    bulletsExtracted: 0,
    bulletsAttempted: 0,
    bulletsAccepted: 0,
    bulletsRejectedByGate: 0,
    bulletsRejectedByGrader: 0,
    bulletsModelDeclined: 0,
    bulletsUnparsable: 0,
    avgConfidence: null,
    axes: null,
    durationMs: 0,
    expectedScore: trackerRow?.talanti_score ? parseFloat(trackerRow.talanti_score) * 10 : null,
    expectedAts: trackerRow?.ats_platform ?? null,
    expectedAtsScore: trackerRow?.ats_score ? parseFloat(trackerRow.ats_score) * 10 : null,
    scoreDelta: null,
    atsMatch: null,
    sampleReframes: [],
    errors,
  };

  if (!jobDescription) return result;

  try {
    const jobUrl = trackerRow?.jd_url || null;
    const scan = await runScan(resumeText, jobDescription, jobUrl);
    // LLM scorer returns 0-10 composite; UI scale is 0-100.
    const compositeOnHundred = scan.breakdown ? Math.round(scan.breakdown.composite * 10) : 50;
    result.talantiScore = compositeOnHundred;
    result.talantiVerdict = scan.breakdown?.verdict ?? verdictFor(compositeOnHundred);
    result.talantiAts = scan.detectedAts;
    result.bulletsExtracted = scan.bullets.length;
    result.bulletsAttempted = scan.candidates.length;
    result.axes = scan.breakdown?.axes ?? null;
    result.durationMs = scan.durationMs;

    let confSum = 0;
    let confCount = 0;
    for (const c of scan.candidates) {
      const reason = c.rejectionReason ?? "";
      if (!c.rejected && c.reframed !== null) {
        result.bulletsAccepted++;
        confSum += c.confidence;
        confCount++;
      } else if (reason.startsWith("grader_")) {
        result.bulletsRejectedByGrader++;
      } else if (reason.startsWith("model_declined") || reason.includes("decline")) {
        result.bulletsModelDeclined++;
      } else if (reason === "rewrite_unparsable" || reason === "grader_unparsable") {
        result.bulletsUnparsable++;
      } else if (c.rejected) {
        result.bulletsRejectedByGate++;
      }
    }
    result.avgConfidence = confCount > 0 ? confSum / confCount : null;

    // Sample first 3 candidates for the report.
    result.sampleReframes = scan.candidates.slice(0, 3).map((c) => ({
      original: c.bullet.text.slice(0, 120),
      reframed: c.reframed ? c.reframed.slice(0, 200) : null,
      confidence: c.confidence,
      rejected: c.rejected,
    }));

    if (result.expectedScore !== null) {
      result.scoreDelta = result.talantiScore - result.expectedScore;
    }

    if (result.expectedAts) {
      const expected = result.expectedAts.toLowerCase();
      const got = result.talantiAts.toLowerCase();
      if (expected.includes(got) || got.includes(expected.split(" ")[0])) {
        result.atsMatch = true;
      } else if (
        // generic JD with platform we don't auto-detect (Ashby, JazzHR, Oracle, Gem, etc.)
        got === "generic" &&
        !["workday", "lever", "greenhouse"].some((p) => expected.includes(p))
      ) {
        result.atsMatch = "partial";
      } else {
        result.atsMatch = false;
      }
    }
  } catch (err) {
    errors.push(`scan_error:${err instanceof Error ? err.message : "unknown"}`);
  }

  return result;
}

// ---------------------------------------------------------------------------
// Markdown report writer.
// ---------------------------------------------------------------------------
function writeReport(results: EvalResult[]): string {
  const valid = results.filter((r) => r.errors.length === 0 && r.bulletsAttempted > 0);
  const withScore = valid.filter((r) => r.expectedScore !== null);
  const withAts = valid.filter((r) => r.expectedAts && r.atsMatch !== null);

  const avgScoreDelta =
    withScore.length > 0
      ? withScore.reduce((s, r) => s + (r.scoreDelta ?? 0), 0) / withScore.length
      : 0;
  const within15 = withScore.filter((r) => Math.abs(r.scoreDelta ?? 0) <= 15).length;
  const atsHits = withAts.filter((r) => r.atsMatch === true).length;
  const atsPartial = withAts.filter((r) => r.atsMatch === "partial").length;
  const totalBulletsAttempted = valid.reduce((s, r) => s + r.bulletsAttempted, 0);
  const totalBulletsAccepted = valid.reduce((s, r) => s + r.bulletsAccepted, 0);
  const acceptRate = totalBulletsAttempted > 0 ? totalBulletsAccepted / totalBulletsAttempted : 0;
  const avgConf = (() => {
    const xs = valid.map((r) => r.avgConfidence).filter((c): c is number => c !== null);
    return xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
  })();

  const lines: string[] = [];
  lines.push("# Talanti V1 — Eval Report");
  lines.push("");
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push(`Apps evaluated: ${results.length} (${valid.length} succeeded, ${results.length - valid.length} failed)`);
  lines.push("");

  lines.push("## Aggregate signals");
  lines.push("");
  lines.push("| Metric | Value | Pass criteria | Status |");
  lines.push("|---|---|---|---|");
  lines.push(`| Score within ±15 of hand-grade | ${within15}/${withScore.length} (${withScore.length > 0 ? Math.round((within15 / withScore.length) * 100) : 0}%) | ≥80% | ${withScore.length > 0 && within15 / withScore.length >= 0.8 ? "✅" : "❌"} |`);
  lines.push(`| Avg score delta (Talanti − hand) | ${avgScoreDelta.toFixed(1)} pts | within ±5 | ${Math.abs(avgScoreDelta) <= 5 ? "✅" : "❌"} |`);
  lines.push(`| ATS detection exact match | ${atsHits}/${withAts.length} (${withAts.length > 0 ? Math.round((atsHits / withAts.length) * 100) : 0}%) | ≥80% on Workday/Lever/Greenhouse | manual review |`);
  lines.push(`| ATS detection partial (generic on unknown ATS) | ${atsPartial}/${withAts.length} | n/a | informational |`);
  lines.push(`| Bullets accepted / attempted | ${totalBulletsAccepted}/${totalBulletsAttempted} (${Math.round(acceptRate * 100)}%) | ≥70% | ${acceptRate >= 0.7 ? "✅" : "❌"} |`);
  lines.push(`| Avg grader confidence (accepted) | ${avgConf.toFixed(2)} | ≥0.80 | ${avgConf >= 0.8 ? "✅" : "❌"} |`);
  lines.push("");

  // Per-app table
  lines.push("## Per-application results");
  lines.push("");
  lines.push("| App | Talanti score | Hand score | Delta | ATS detected | ATS expected | ATS match | Accepted | Rejected (gate / grader / declined / unparsable) | Avg conf | Latency |");
  lines.push("|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of results) {
    const deltaStr =
      r.scoreDelta !== null ? (r.scoreDelta > 0 ? `+${r.scoreDelta.toFixed(0)}` : r.scoreDelta.toFixed(0)) : "—";
    const expectedStr = r.expectedScore !== null ? r.expectedScore.toFixed(0) : "—";
    const atsStr = r.atsMatch === true ? "✅" : r.atsMatch === "partial" ? "≈" : r.atsMatch === false ? "❌" : "—";
    const confStr = r.avgConfidence !== null ? r.avgConfidence.toFixed(2) : "—";
    lines.push(
      `| ${r.app.slice(0, 40)} | ${r.talantiScore} | ${expectedStr} | ${deltaStr} | ${r.talantiAts} | ${r.expectedAts ?? "—"} | ${atsStr} | ${r.bulletsAccepted}/${r.bulletsAttempted} | ${r.bulletsRejectedByGate} / ${r.bulletsRejectedByGrader} / ${r.bulletsModelDeclined} / ${r.bulletsUnparsable} | ${confStr} | ${(r.durationMs / 1000).toFixed(1)}s |`
    );
  }
  lines.push("");

  // Worst score deltas (where Talanti diverged most from hand grade)
  const ranked = [...withScore].sort(
    (a, b) => Math.abs(b.scoreDelta ?? 0) - Math.abs(a.scoreDelta ?? 0)
  );
  lines.push("## Worst score divergences");
  lines.push("");
  for (const r of ranked.slice(0, 8)) {
    lines.push(
      `- **${r.app}**: Talanti ${r.talantiScore}, hand ${r.expectedScore?.toFixed(0)} → delta ${
        r.scoreDelta! > 0 ? "+" : ""
      }${r.scoreDelta?.toFixed(0)}`
    );
  }
  lines.push("");

  // Sample reframes
  lines.push("## Sample reframes (3 from each of the first 5 apps)");
  lines.push("");
  for (const r of results.slice(0, 5)) {
    lines.push(`### ${r.app}`);
    lines.push("");
    for (const sr of r.sampleReframes) {
      lines.push(`- **Original:** ${sr.original}${sr.original.length >= 120 ? "…" : ""}`);
      if (sr.reframed) {
        lines.push(`  **Reframed (conf ${sr.confidence.toFixed(2)}, ${sr.rejected ? "REJECTED" : "accepted"}):** ${sr.reframed}${sr.reframed.length >= 200 ? "…" : ""}`);
      } else {
        lines.push(`  **Reframed:** _none_ (rejected upstream)`);
      }
      lines.push("");
    }
  }

  // Errors
  const errored = results.filter((r) => r.errors.length > 0);
  if (errored.length > 0) {
    lines.push("## Errors");
    lines.push("");
    for (const r of errored) {
      lines.push(`- **${r.app}**: ${r.errors.join(", ")}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------
async function main() {
  const onlyArg = process.argv.find((a) => a.startsWith("--only="));
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  const only = onlyArg ? onlyArg.slice("--only=".length).split(",") : null;
  const limit = limitArg ? parseInt(limitArg.slice("--limit=".length), 10) : null;

  console.log("[eval] reading canonical resume...");
  const resumeText = await readFile(
    path.join(__dirname, "fixtures", "canonical-resume.txt"),
    "utf8"
  );

  console.log("[eval] reading jobs_tracker.csv...");
  const trackerCsv = await readFile(TRACKER, "utf8");
  const tracker = parseCsv(trackerCsv);
  console.log(`[eval] tracker has ${tracker.length} rows`);

  console.log("[eval] enumerating application folders...");
  const entries = await readdir(APPS_DIR);
  const folders: string[] = [];
  for (const e of entries) {
    if (e.startsWith(".") || e.startsWith("_")) continue;
    const stats = await stat(path.join(APPS_DIR, e));
    if (!stats.isDirectory()) continue;
    // Only include folders with a jd_body.md
    try {
      await stat(path.join(APPS_DIR, e, "jd_body.md"));
      folders.push(e);
    } catch {
      // skip
    }
  }

  let toRun = folders;
  if (only) toRun = folders.filter((f) => only.some((o) => f.includes(o)));
  if (limit) toRun = toRun.slice(0, limit);

  console.log(`[eval] running ${toRun.length} apps (of ${folders.length} discovered)`);
  console.log("");

  const results: EvalResult[] = [];
  for (let i = 0; i < toRun.length; i++) {
    const folder = toRun[i];
    process.stdout.write(`[eval] [${i + 1}/${toRun.length}] ${folder}... `);
    const result = await evalApp(folder, resumeText, tracker);
    results.push(result);
    console.log(
      `score=${result.talantiScore} delta=${result.scoreDelta?.toFixed(0) ?? "—"} accepted=${result.bulletsAccepted}/${result.bulletsAttempted} ats=${result.talantiAts}${result.atsMatch === false ? "(MISS)" : ""} ${(result.durationMs / 1000).toFixed(1)}s`
    );
  }

  console.log("");
  console.log("[eval] writing report...");
  const report = writeReport(results);
  const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outPath = path.join(__dirname, "results", `eval-${ts}.md`);
  await writeFile(outPath, report, "utf8");
  console.log(`[eval] report → ${outPath}`);
  console.log("");
  console.log(report.split("\n").slice(0, 30).join("\n"));
}

main().catch((err) => {
  console.error("[eval] fatal:", err);
  process.exit(1);
});
