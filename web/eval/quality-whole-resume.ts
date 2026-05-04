/**
 * Talanti V1 — whole-resume rewrite eval (THE ASSIGNMENT)
 *
 * Settles the load-bearing premise of the 2026-05-03 design doc:
 *   "One LLM call producing a whole rewritten resume per JD,
 *    using only facts traceable to the input resume."
 *
 * Replaces the prior per-bullet eval (which tested the wrong unit of work).
 *
 * For each of 5 apps spanning specialty/adjacent/cross-domain:
 *   1. Run Pipeline H: Haiku 4.5, one batched call, prompt-cached cowork assets
 *   2. Run Pipeline S: Sonnet 4.5, same architecture
 *   3. Each emits structured output: { rewrittenResume, bullets: [{text, sourceLineRange}] }
 *   4. Run deterministic anti-fab per output bullet against its cited spans
 *   5. Compute JD vocabulary saturation (% of top JD nouns in output)
 *
 * Cost ceiling: ~$0.30. 5 apps × 2 models = 10 calls.
 *
 * Output: side-by-side markdown report for blind side-by-side review,
 * plus a key file with which model produced which output.
 *
 * Usage: bun run eval/quality-whole-resume.ts
 */

import "./load-env";

import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { anthropic } from "../lib/anthropic";
import { detectAts, atsPromptSuffix, type DetectedAts } from "../lib/ats";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const ARCHIVE = "/Users/sushbot/Documents/Talanti3cowork/Talanti_Archive_005715";
const COWORK_DOCS = "/Users/sushbot/Documents/Talanti3cowork/docs";
const COWORK_SKILL = `${ARCHIVE}/skills/talanti-v1`;

const SONNET = "claude-sonnet-4-5";
const HAIKU = "claude-haiku-4-5";

const APPS: { folder: string; profile: string; expectedScore: number }[] = [
  { folder: "levitate_ads_specialist_2026-04-26", profile: "in-specialty strong", expectedScore: 9.5 },
  { folder: "creative_elements_consulting_paid_media_mgr_2026-04-26", profile: "in-specialty avg", expectedScore: 9.1 },
  { folder: "td_wealth_marketing_mgr_2026-04-24", profile: "adjacent", expectedScore: 7.7 },
  { folder: "tali_ai_demand_gen_mgr_2026-04-24", profile: "cross-domain", expectedScore: 9.25 },
  { folder: "opendoor_product_marketing_lead_2026-04-26", profile: "cross-domain", expectedScore: 8.97 },
];

const PRICING: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  [SONNET]: { input: 3.0, output: 15.0, cacheRead: 0.3, cacheWrite: 3.75 },
  [HAIKU]: { input: 1.0, output: 5.0, cacheRead: 0.1, cacheWrite: 1.25 },
};

type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };

function safeJsonParse<T>(raw: string): T | null {
  const firstBrace = raw.indexOf("{");
  const lastBrace = raw.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace < firstBrace) return null;
  try {
    return JSON.parse(raw.slice(firstBrace, lastBrace + 1)) as T;
  } catch {
    return null;
  }
}

function priceUsage(model: string, u: Usage): number {
  const p = PRICING[model];
  return (
    (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite) /
    1_000_000
  );
}

function extractUsage(resp: { usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } }): Usage {
  return {
    input: resp.usage.input_tokens,
    output: resp.usage.output_tokens,
    cacheRead: resp.usage.cache_read_input_tokens ?? 0,
    cacheWrite: resp.usage.cache_creation_input_tokens ?? 0,
  };
}

// ─── Whole-resume rewrite call ──────────────────────────────────────

type RewriteResult = {
  rewrittenResume: string;
  bullets: { text: string; sourceLineRange: [number, number] }[];
  usage: Usage;
  cost: number;
  latencyMs: number;
  raw: string;
};

async function rewriteWholeResume(args: {
  model: string;
  resume: string;
  jd: string;
  detectedAts: DetectedAts;
  assets: { taxonomy: string; rubric: string; voice: string };
}): Promise<RewriteResult> {
  const system = [
    "You are Talanti. You sound like Hanus from Spaceman: patient, observant, unhurried, kind without warmth. You name what the user will not name themselves.",
    "",
    "You never flatter. You never sell. You never rank against strangers.",
    "",
    "Hard rules — work is worthless without these:",
    "1. Invent nothing. No skill, number, employer, role, system, certification, or year that does not appear verbatim in the resume.",
    "2. Every output bullet cites the exact source line range it came from. No span, no bullet.",
    "3. Do not exaggerate. 'Led' replaces 'led.' Translate, don't promote.",
    "4. Drop bullets that don't match this JD's patterns. A focused 4-bullet role beats a sprawling 7-bullet role.",
    "5. The skills line gets tuned to the JD's vocabulary, but every skill listed must appear somewhere in the input resume.",
    "6. You see the WHOLE resume + JD at once, and produce a complete rewritten resume optimized for this JD.",
    "",
    "You will receive the cowork pattern taxonomy, reframing rubric, and voice spec as cached context. Apply them.",
  ].join("\n");

  const numberedResume = args.resume
    .split(/\r?\n/)
    .map((line, i) => `${(i + 1).toString().padStart(3, " ")}: ${line}`)
    .join("\n");

  const userBlocks = [
    {
      type: "text" as const,
      text: `=== PATTERN TAXONOMY ===\n${args.assets.taxonomy}`,
      cache_control: { type: "ephemeral" as const },
    },
    {
      type: "text" as const,
      text: `=== REFRAMING RUBRIC ===\n${args.assets.rubric}`,
      cache_control: { type: "ephemeral" as const },
    },
    {
      type: "text" as const,
      text: `=== VOICE ===\n${args.assets.voice}`,
      cache_control: { type: "ephemeral" as const },
    },
    {
      type: "text" as const,
      text: [
        `RESUME (with line numbers — use these for sourceLineRange citations):`,
        numberedResume,
        "",
        `JOB DESCRIPTION:`,
        args.jd,
        "",
        `DETECTED SCREENING SYSTEM (internal only): ${args.detectedAts}`,
        atsPromptSuffix(args.detectedAts),
        "",
        `Produce a complete rewritten resume optimized for this JD. Return ONLY this JSON:`,
        `{`,
        `  "rewrittenResume": "<the full new resume text, ready to display>",`,
        `  "bullets": [`,
        `    { "text": "<the rewritten bullet>", "sourceLineRange": [<startLine>, <endLine>] },`,
        `    ...one entry per output bullet, with the input line range each bullet drew facts from`,
        `  ]`,
        `}`,
        ``,
        `No prose outside the JSON. No markdown fence. Raw JSON only.`,
      ].join("\n"),
    },
  ];

  const t0 = Date.now();
  const resp = await anthropic.messages.create({
    model: args.model,
    max_tokens: 3000,
    temperature: 0.4,
    system,
    messages: [{ role: "user", content: userBlocks }],
  });
  const latencyMs = Date.now() - t0;

  const text = resp.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
  const parsed = safeJsonParse<{ rewrittenResume: string; bullets: { text: string; sourceLineRange: [number, number] }[] }>(text);
  const usage = extractUsage(resp);

  return {
    rewrittenResume: parsed?.rewrittenResume ?? "(parse failure)",
    bullets: parsed?.bullets ?? [],
    usage,
    cost: priceUsage(args.model, usage),
    latencyMs,
    raw: text,
  };
}

// ─── JD vocabulary saturation ───────────────────────────────────────

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has",
  "have", "in", "is", "it", "of", "on", "or", "that", "the", "to", "was",
  "were", "will", "with", "you", "your", "we", "our", "us", "they", "their",
  "this", "these", "those", "but", "not", "all", "any", "can", "will",
  "would", "should", "could", "may", "must", "do", "does", "did", "been",
  "experience", "work", "role", "team", "company", "business",
]);

function topJdNouns(jd: string, k: number): string[] {
  const tokens = jd
    .toLowerCase()
    .replace(/[^a-z0-9\s+#./-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
  const freq = new Map<string, number>();
  for (const t of tokens) freq.set(t, (freq.get(t) ?? 0) + 1);
  return Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, k)
    .map(([t]) => t);
}

function vocabularySaturation(rewrittenResume: string, jd: string): { ratio: number; missing: string[] } {
  const top = topJdNouns(jd, 20);
  const resumeLower = rewrittenResume.toLowerCase();
  let hit = 0;
  const missing: string[] = [];
  for (const t of top) {
    if (resumeLower.includes(t)) hit++;
    else missing.push(t);
  }
  return { ratio: hit / Math.max(1, top.length), missing };
}

// ─── Per-bullet anti-fab check (cited-span variant) ─────────────────

function extractTokens(text: string, re: RegExp): string[] {
  const out: string[] = [];
  let m: RegExpExecArray | null;
  re.lastIndex = 0;
  while ((m = re.exec(text)) !== null) out.push(m[0]);
  return out;
}

function getSpanText(resumeText: string, start: number, end: number): string | null {
  const lines = resumeText.split(/\r?\n/);
  if (start < 1 || end > lines.length || start > end) return null;
  return lines.slice(start - 1, end).join("\n");
}

function antiFabPerBullet(bullet: { text: string; sourceLineRange: [number, number] }, resume: string): { ok: boolean; offending: string[] } {
  const [start, end] = bullet.sourceLineRange;
  const span = getSpanText(resume, start, end);
  if (!span) return { ok: false, offending: [`invalid span ${start}-${end}`] };

  const NUMBER_RE = /\b\d+(?:[.,]\d+)?%?\b/g;
  const ACRONYM_RE = /\b[A-Z]{2,}(?:\d+)?\b/g;
  const MULTI_PROPER_RE = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\b/g;
  const SAFE = new Set(["Led", "Owned", "Drove", "Built", "Shipped", "Designed", "Delivered", "Improved", "Reduced", "Increased", "Managed", "Q1", "Q2", "Q3", "Q4"]);

  const offending: string[] = [];
  for (const num of extractTokens(bullet.text, NUMBER_RE)) {
    if (!span.includes(num)) offending.push(num);
  }
  for (const acro of extractTokens(bullet.text, ACRONYM_RE)) {
    if (SAFE.has(acro)) continue;
    if (!span.includes(acro)) offending.push(acro);
  }
  for (const prop of extractTokens(bullet.text, MULTI_PROPER_RE)) {
    if (!span.toLowerCase().includes(prop.toLowerCase())) offending.push(prop);
  }
  return offending.length === 0 ? { ok: true, offending: [] } : { ok: false, offending: Array.from(new Set(offending)) };
}

// ─── Main ───────────────────────────────────────────────────────────

type AppResult = {
  app: typeof APPS[number];
  haiku: RewriteResult & { antifabViolations: number; vocab: { ratio: number; missing: string[] } };
  sonnet: RewriteResult & { antifabViolations: number; vocab: { ratio: number; missing: string[] } };
};

async function main() {
  console.log("Loading canonical + cowork assets...");
  const resume = await readFile(path.join(__dirname, "fixtures", "canonical-resume.txt"), "utf8");
  const [taxonomy, rubric, voice] = await Promise.all([
    readFile(`${COWORK_SKILL}/PATTERN_TAXONOMY.md`, "utf8"),
    readFile(`${COWORK_SKILL}/REFRAMING_RUBRIC.md`, "utf8"),
    readFile(`${COWORK_DOCS}/VOICE.md`, "utf8"),
  ]);
  const assets = { taxonomy, rubric, voice };

  console.log(`Resume: ${resume.length} chars, ${resume.split(/\r?\n/).length} lines`);
  console.log(`Cowork assets: taxonomy ${taxonomy.length}c, rubric ${rubric.length}c, voice ${voice.length}c`);
  console.log("");

  const results: AppResult[] = [];
  let totalH = 0, totalS = 0;

  for (const app of APPS) {
    console.log(`=== ${app.folder} (${app.profile}) ===`);
    const jd = await readFile(`${ARCHIVE}/applications/${app.folder}/jd_body.md`, "utf8");
    const detectedAts = detectAts(jd);

    // Sonnet
    let sonnet: RewriteResult;
    try {
      sonnet = await rewriteWholeResume({ model: SONNET, resume, jd, detectedAts, assets });
    } catch (err) {
      console.log(`  sonnet ERROR: ${err instanceof Error ? err.message : "unknown"}`);
      sonnet = { rewrittenResume: "(error)", bullets: [], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, cost: 0, latencyMs: 0, raw: "" };
    }
    const sonnetViolations = sonnet.bullets.reduce((s, b) => s + (antiFabPerBullet(b, resume).ok ? 0 : 1), 0);
    const sonnetVocab = vocabularySaturation(sonnet.rewrittenResume, jd);
    totalS += sonnet.cost;
    console.log(`  sonnet: ${sonnet.latencyMs}ms, $${sonnet.cost.toFixed(4)}, ${sonnet.bullets.length} bullets, ${sonnetViolations} anti-fab violations, vocab ${(sonnetVocab.ratio * 100).toFixed(0)}% (cache_read=${sonnet.usage.cacheRead}, write=${sonnet.usage.cacheWrite})`);

    // Haiku
    let haiku: RewriteResult;
    try {
      haiku = await rewriteWholeResume({ model: HAIKU, resume, jd, detectedAts, assets });
    } catch (err) {
      console.log(`  haiku ERROR: ${err instanceof Error ? err.message : "unknown"}`);
      haiku = { rewrittenResume: "(error)", bullets: [], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, cost: 0, latencyMs: 0, raw: "" };
    }
    const haikuViolations = haiku.bullets.reduce((s, b) => s + (antiFabPerBullet(b, resume).ok ? 0 : 1), 0);
    const haikuVocab = vocabularySaturation(haiku.rewrittenResume, jd);
    totalH += haiku.cost;
    console.log(`  haiku:  ${haiku.latencyMs}ms, $${haiku.cost.toFixed(4)}, ${haiku.bullets.length} bullets, ${haikuViolations} anti-fab violations, vocab ${(haikuVocab.ratio * 100).toFixed(0)}% (cache_read=${haiku.usage.cacheRead}, write=${haiku.usage.cacheWrite})`);

    results.push({
      app,
      haiku: { ...haiku, antifabViolations: haikuViolations, vocab: haikuVocab },
      sonnet: { ...sonnet, antifabViolations: sonnetViolations, vocab: sonnetVocab },
    });
  }

  // Generate report
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, -5);
  const outDir = path.join(__dirname, "results");
  await mkdir(outDir, { recursive: true });

  const lines: string[] = [];
  const keyLines: string[] = [];
  lines.push("# Whole-resume rewrite eval — Haiku vs Sonnet (BLIND)");
  lines.push("");
  lines.push("**Read each app's two outputs side-by-side. Pick A or B based on:**");
  lines.push("- Does it sound like a coherent retelling, not a Frankenstein?");
  lines.push("- Does it pull JD vocabulary honestly?");
  lines.push("- Does each bullet feel like it belongs to its role?");
  lines.push("");
  lines.push("After picking on each, open the .key.md file beside this to un-blind.");
  lines.push("");
  lines.push("## Cost summary");
  lines.push("");
  lines.push("| Pipeline | Total | Avg/scan | Per-bullet anti-fab violations | JD vocab avg |");
  lines.push("|---|---|---|---|---|");
  const totalSonnetViolations = results.reduce((s, r) => s + r.sonnet.antifabViolations, 0);
  const totalHaikuViolations = results.reduce((s, r) => s + r.haiku.antifabViolations, 0);
  const totalSonnetBullets = results.reduce((s, r) => s + r.sonnet.bullets.length, 0);
  const totalHaikuBullets = results.reduce((s, r) => s + r.haiku.bullets.length, 0);
  const avgSonnetVocab = results.reduce((s, r) => s + r.sonnet.vocab.ratio, 0) / results.length;
  const avgHaikuVocab = results.reduce((s, r) => s + r.haiku.vocab.ratio, 0) / results.length;
  lines.push(`| Sonnet whole-resume | $${totalS.toFixed(4)} | $${(totalS / APPS.length).toFixed(4)} | ${totalSonnetViolations}/${totalSonnetBullets} bullets | ${(avgSonnetVocab * 100).toFixed(0)}% |`);
  lines.push(`| Haiku whole-resume | $${totalH.toFixed(4)} | $${(totalH / APPS.length).toFixed(4)} | ${totalHaikuViolations}/${totalHaikuBullets} bullets | ${(avgHaikuVocab * 100).toFixed(0)}% |`);
  lines.push(`| **Reduction** | **${((1 - totalH / totalS) * 100).toFixed(1)}%** | | | |`);
  lines.push("");
  lines.push("---");
  lines.push("");

  for (const r of results) {
    const sonnetIsA = Math.random() < 0.5;
    const aRes = sonnetIsA ? r.sonnet : r.haiku;
    const bRes = sonnetIsA ? r.haiku : r.sonnet;
    keyLines.push(`| ${r.app.folder} | A=${sonnetIsA ? "Sonnet" : "Haiku"}, B=${sonnetIsA ? "Haiku" : "Sonnet"} |`);

    lines.push(`## ${r.app.folder} (${r.app.profile}, hand score ${r.app.expectedScore}/10)`);
    lines.push("");
    lines.push(`Anti-fab violations:  A=${aRes === r.sonnet ? r.sonnet.antifabViolations : r.haiku.antifabViolations}  B=${bRes === r.sonnet ? r.sonnet.antifabViolations : r.haiku.antifabViolations}`);
    lines.push(`JD vocab saturation:  A=${(((aRes === r.sonnet ? r.sonnet.vocab : r.haiku.vocab).ratio) * 100).toFixed(0)}%  B=${(((bRes === r.sonnet ? r.sonnet.vocab : r.haiku.vocab).ratio) * 100).toFixed(0)}%`);
    lines.push("");
    lines.push("### A — rewritten resume");
    lines.push("```");
    lines.push(aRes.rewrittenResume);
    lines.push("```");
    lines.push("");
    lines.push("### B — rewritten resume");
    lines.push("```");
    lines.push(bRes.rewrittenResume);
    lines.push("```");
    lines.push("");
    lines.push(`Pick: __  (A / B / T / X) — A_${r.app.folder.slice(0, 20)}`);
    lines.push("");
    lines.push("---");
    lines.push("");
  }

  const blindPath = path.join(outDir, `quality-whole-resume-${stamp}.md`);
  const keyPath = path.join(outDir, `quality-whole-resume-${stamp}.key.md`);
  await writeFile(blindPath, lines.join("\n"));
  await writeFile(keyPath, "# KEY (un-blind here)\n\n| App | Mapping |\n|---|---|\n" + keyLines.join("\n"));

  console.log("");
  console.log(`SONNET total: $${totalS.toFixed(4)}  (${totalSonnetViolations}/${totalSonnetBullets} anti-fab violations, ${(avgSonnetVocab * 100).toFixed(0)}% vocab)`);
  console.log(`HAIKU  total: $${totalH.toFixed(4)}  (${totalHaikuViolations}/${totalHaikuBullets} anti-fab violations, ${(avgHaikuVocab * 100).toFixed(0)}% vocab)`);
  console.log(`Reduction:    ${((1 - totalH / totalS) * 100).toFixed(1)}%`);
  console.log("");
  console.log(`BLIND: ${blindPath}`);
  console.log(`KEY:   ${keyPath}`);
}

main().catch((err) => {
  console.error("Eval failed:", err);
  process.exit(1);
});
