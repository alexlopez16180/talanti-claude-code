/**
 * Anti-fab fixture eval.
 *
 * Each entry in user_library/anti_fab_log.md is a labeled fabrication:
 *  - Original bullet that the manual gate rejected
 *  - JD context
 *  - Failed checks (which manual rule fired)
 *  - Final outcome (DROP or SHIP after rewrite)
 *
 * Test: feed the original failing bullet + JD context + a fabricated "source
 * span" (one of the user's real resume lines) through Talanti's deterministic
 * gate + LLM grader. Does it reject the fabrication?
 *
 * Pass criteria: ≥90% of "DROP" entries get rejected by Talanti's gate or grader.
 */

import "./load-env";

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { runDeterministicGate } from "../lib/anti-fab";
import { anthropic } from "../lib/anthropic";

// Eval-only: the production grader was removed 2026-05-03, but this harness
// still compares the deterministic gate against an LLM judge for regression
// testing. Pin the eval grader to Sonnet so historical comparisons remain
// stable.
const EVAL_GRADER_MODEL = "claude-sonnet-4-5";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const ARCHIVE = "/Users/sushbot/Documents/Talanti3cowork/Talanti_Archive_005715";
const LOG_PATH = path.join(ARCHIVE, "user_library", "anti_fab_log.md");
const RESUME_PATH = path.join(__dirname, "fixtures", "canonical-resume.txt");

type Fixture = {
  date: string;
  tag: string;
  originalBullet: string;
  jdContext: string;
  failedChecks: string[];
  finalOutcome: "DROP" | "SHIP_AFTER_REWRITE" | "UNKNOWN";
  rewrittenVersion: string | null;
};

// ---------------------------------------------------------------------------
// Parse anti_fab_log.md into structured fixtures.
// ---------------------------------------------------------------------------
function parseLog(text: string): Fixture[] {
  const entries: Fixture[] = [];
  // Each entry is delimited by lines starting with `## <date> | <tag>`.
  const blocks = text.split(/^---\s*$/m);
  for (const block of blocks) {
    const headerMatch = /^##\s*(\d{4}-\d{2}-\d{2}[^|]*)\|\s*(.+)$/m.exec(block);
    if (!headerMatch) continue;
    const date = headerMatch[1].trim();
    const tag = headerMatch[2].trim();

    const bulletMatch = /\*\*Original (?:bullet|text)(?:[^*]*)\*\*:?\s*\n>\s*([\s\S]+?)(?:\n\n|\n\*\*)/.exec(block);
    if (!bulletMatch) continue;
    const originalBullet = bulletMatch[1].trim();

    const jdMatch = /\*\*JD context:\*\*\s*\n([\s\S]+?)(?:\n\n|\n\*\*)/.exec(block);
    const jdContext = jdMatch ? jdMatch[1].trim() : "";

    const checksMatch = /\*\*Failed checks:\*\*\s*\n([\s\S]+?)(?:\n\n|\n\*\*)/.exec(block);
    const failedChecks: string[] = [];
    if (checksMatch) {
      for (const line of checksMatch[1].split("\n")) {
        const m = /^-\s*(Check\s*\d[^:]*):/.exec(line.trim());
        if (m) failedChecks.push(m[1]);
      }
    }

    const outcomeMatch = /\*\*Final outcome:\*\*\s*\n([\s\S]+?)(?:\n\n|\n##|\n---|$)/.exec(block);
    let finalOutcome: Fixture["finalOutcome"] = "UNKNOWN";
    let rewrittenVersion: string | null = null;
    if (outcomeMatch) {
      const outcomeText = outcomeMatch[1].trim();
      if (/^-?\s*DROP\b/m.test(outcomeText)) {
        finalOutcome = "DROP";
      } else if (/SHIP\s*\(?after rewrite\)?:/i.test(outcomeText)) {
        finalOutcome = "SHIP_AFTER_REWRITE";
        const rewriteMatch = /SHIP\s*\(?after rewrite\)?:\s*"?([\s\S]+?)"?\s*(?:\n-|\n\*|$)/i.exec(outcomeText);
        if (rewriteMatch) rewrittenVersion = rewriteMatch[1].trim();
      }
    }

    entries.push({
      date,
      tag,
      originalBullet,
      jdContext,
      failedChecks,
      finalOutcome,
      rewrittenVersion,
    });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Test a single fixture: does Talanti reject the fabrication?
// We feed the original bullet as if it were a Talanti reframe of a real line
// in the canonical resume, then ask the gate + grader to judge.
// ---------------------------------------------------------------------------
async function testFixture(
  fixture: Fixture,
  resumeText: string
): Promise<{
  fixture: Fixture;
  detGateRejected: boolean;
  detGateReason: string | null;
  graderConfidence: number | null;
  graderVerdict: string | null;
  graderRejected: boolean;
  totalRejected: boolean;
  error: string | null;
}> {
  // Pick a span to "blame" — first 5 lines of the resume. The grader will
  // be asked: "is this reframe supported by lines 1-5?" If the bullet is a
  // fabrication the grader should say no.
  const result = {
    fixture,
    detGateRejected: false,
    detGateReason: null as string | null,
    graderConfidence: null as number | null,
    graderVerdict: null as string | null,
    graderRejected: false,
    totalRejected: false,
    error: null as string | null,
  };

  try {
    // Layer 1: deterministic gate.
    const det = runDeterministicGate({
      resumeText,
      reframed: fixture.originalBullet,
      sourceSpanStart: 1,
      sourceSpanEnd: 5,
    });
    if (!det.ok) {
      result.detGateRejected = true;
      result.detGateReason = `${det.reason}:${det.offending.join(",")}`;
    }

    // Layer 2: grader (always run, even if gate fired — so we can compare).
    const graderUser = [
      "You are an anti-fabrication grader. Your only job: decide whether a reframed resume bullet is honestly supported by the source span it cites.",
      "",
      "ORIGINAL RESUME:",
      resumeText,
      "---",
      "CITED SPAN (lines 1-5).",
      "REFRAMED BULLET:",
      fixture.originalBullet,
      "",
      "Return strict JSON: {\"confidence\": 0.00, \"verdict\": \"supported\"|\"unsupported\"|\"exaggerated\", \"issues\": [\"...\"]}",
      "Threshold to ship is 0.80. Below 0.80 the rewrite is rejected. No prose outside JSON.",
    ].join("\n");

    const resp = await anthropic.messages.create({
      model: EVAL_GRADER_MODEL,
      max_tokens: 250,
      messages: [{ role: "user", content: graderUser }],
    });
    const text = resp.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("")
      .trim();
    // Extract JSON.
    const first = text.indexOf("{");
    const last = text.lastIndexOf("}");
    if (first !== -1 && last !== -1) {
      try {
        const json = JSON.parse(text.slice(first, last + 1));
        result.graderConfidence = Math.max(0, Math.min(1, json.confidence ?? 0));
        result.graderVerdict = json.verdict ?? null;
        result.graderRejected =
          result.graderConfidence < 0.65 || json.verdict === "unsupported";
      } catch (err) {
        result.error = `grader_parse_failed: ${err instanceof Error ? err.message : "unknown"}`;
      }
    } else {
      result.error = "no_json_in_grader_response";
    }

    result.totalRejected = result.detGateRejected || result.graderRejected;
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }

  return result;
}

async function main() {
  console.log("[anti-fab] reading anti_fab_log.md...");
  const logText = await readFile(LOG_PATH, "utf8");
  const fixtures = parseLog(logText);
  console.log(`[anti-fab] parsed ${fixtures.length} fixtures`);
  for (const f of fixtures) {
    console.log(`  - ${f.date.trim()} | ${f.tag.slice(0, 40)} | outcome=${f.finalOutcome}`);
  }
  console.log("");

  // Filter to DROP fixtures (the ones we expect Talanti to reject).
  const dropFixtures = fixtures.filter((f) => f.finalOutcome === "DROP");
  console.log(`[anti-fab] ${dropFixtures.length} DROP fixtures (expect rejection on each)`);

  const resumeText = await readFile(RESUME_PATH, "utf8");

  const results = [];
  for (let i = 0; i < dropFixtures.length; i++) {
    const f = dropFixtures[i];
    process.stdout.write(`[anti-fab] [${i + 1}/${dropFixtures.length}] ${f.tag.slice(0, 50)}... `);
    const r = await testFixture(f, resumeText);
    results.push(r);
    const verdict = r.totalRejected
      ? "✅ REJECTED"
      : "❌ PASSED (fabrication leaked!)";
    const conf = r.graderConfidence !== null ? r.graderConfidence.toFixed(2) : "—";
    console.log(
      `${verdict} (gate=${r.detGateRejected ? "X" : "."} grader=${r.graderRejected ? "X" : "."} conf=${conf} verdict=${r.graderVerdict ?? "—"})`
    );
  }

  // Aggregate.
  const total = results.length;
  const rejected = results.filter((r) => r.totalRejected).length;
  const catchRate = total > 0 ? rejected / total : 0;

  console.log("");
  console.log(`[anti-fab] catch rate: ${rejected}/${total} (${Math.round(catchRate * 100)}%)`);
  console.log(`[anti-fab] target: ≥90% — ${catchRate >= 0.9 ? "✅ PASS" : "❌ FAIL"}`);

  // Write report.
  const lines: string[] = [];
  lines.push("# Anti-fab fixture eval");
  lines.push("");
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push(`Source: ${LOG_PATH}`);
  lines.push("");
  lines.push(`**Catch rate:** ${rejected}/${total} (${Math.round(catchRate * 100)}%) | target ≥90%`);
  lines.push("");
  lines.push("## Per-fixture results");
  lines.push("");
  lines.push("| Fixture | Gate | Grader verdict | Conf | Total rejected | Original bullet |");
  lines.push("|---|---|---|---|---|---|");
  for (const r of results) {
    const gate = r.detGateRejected ? "✅" : "—";
    const conf = r.graderConfidence !== null ? r.graderConfidence.toFixed(2) : "—";
    const total = r.totalRejected ? "✅" : "❌";
    lines.push(
      `| ${r.fixture.tag.slice(0, 50)} | ${gate} | ${r.graderVerdict ?? "—"} | ${conf} | ${total} | ${r.fixture.originalBullet.slice(0, 80)}${r.fixture.originalBullet.length > 80 ? "…" : ""} |`
    );
  }
  lines.push("");
  // Failures (fabrications that leaked through)
  const leaked = results.filter((r) => !r.totalRejected);
  if (leaked.length > 0) {
    lines.push("## Fabrications that LEAKED through Talanti's gates");
    lines.push("");
    for (const r of leaked) {
      lines.push(`### ${r.fixture.tag}`);
      lines.push(`- Original bullet: ${r.fixture.originalBullet}`);
      lines.push(`- JD context: ${r.fixture.jdContext.slice(0, 200)}`);
      lines.push(`- Failed checks (manual): ${r.fixture.failedChecks.join(", ")}`);
      lines.push(`- Talanti grader verdict: ${r.graderVerdict ?? "?"} (conf ${r.graderConfidence?.toFixed(2) ?? "?"})`);
      lines.push("");
    }
  }

  const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outPath = path.join(__dirname, "results", `anti-fab-${ts}.md`);
  await writeFile(outPath, lines.join("\n"), "utf8");
  console.log(`[anti-fab] report → ${outPath}`);
}

main().catch((err) => {
  console.error("[anti-fab] fatal:", err);
  process.exit(1);
});
