/**
 * Talanti V1 — Haiku batched vs Sonnet per-bullet, blind A/B
 *
 * Settles the load-bearing premise of the 2026-05-03 design doc:
 *   "Haiku 4.5 with prompt-cached cowork assets produces rewrites
 *    at acceptable quality vs Sonnet per-bullet."
 *
 * Picks 5 representative apps from the cowork archive, runs each
 * through both pipelines on the canonical (untailored) resume,
 * outputs a blind side-by-side report and a separate key file.
 *
 * Cost ceiling: ~$1.20. 30 Sonnet calls + 5 Haiku batched calls.
 *
 * Usage: bun run eval/quality-haiku-vs-sonnet.ts
 */

import "./load-env";

import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { anthropic } from "../lib/anthropic";
import { detectAts, atsPromptSuffix, type DetectedAts } from "../lib/ats";
import { extractBullets, type ExtractedBullet } from "../lib/bullets";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const ARCHIVE = "/Users/sushbot/Documents/Talanti3cowork/Talanti_Archive_005715";
const COWORK_DOCS = "/Users/sushbot/Documents/Talanti3cowork/docs";
const COWORK_SKILL = `${ARCHIVE}/skills/talanti-v1`;

const SONNET = "claude-sonnet-4-5";
const HAIKU = "claude-haiku-4-5";

// 5 apps spanning the spectrum: in-specialty strong → cross-domain
const APPS: { folder: string; profile: string; expectedScore: number }[] = [
  { folder: "levitate_ads_specialist_2026-04-26", profile: "in-specialty strong", expectedScore: 9.5 },
  { folder: "creative_elements_consulting_paid_media_mgr_2026-04-26", profile: "in-specialty avg", expectedScore: 9.1 },
  { folder: "td_wealth_marketing_mgr_2026-04-24", profile: "adjacent", expectedScore: 7.7 },
  { folder: "tali_ai_demand_gen_mgr_2026-04-24", profile: "cross-domain", expectedScore: 9.25 },
  { folder: "opendoor_product_marketing_lead_2026-04-26", profile: "cross-domain", expectedScore: 8.97 },
];

// Cap bullets per app to bound cost. 6 × 5 apps = 30 bullets per pipeline.
const MAX_BULLETS = 6;

// ─── Pricing (per 1M tokens) ────────────────────────────────────────
const PRICING: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  [SONNET]: { input: 3.0, output: 15.0, cacheRead: 0.3, cacheWrite: 3.75 },
  [HAIKU]: { input: 1.0, output: 5.0, cacheRead: 0.1, cacheWrite: 1.25 },
};

type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };
type Rewrite = { reframed: string | null; reason: string };

function safeJsonParse<T>(raw: string): T | null {
  // Try array first (Haiku batched), else object (Sonnet single).
  const firstSquare = raw.indexOf("[");
  const lastSquare = raw.lastIndexOf("]");
  if (firstSquare !== -1 && lastSquare > firstSquare) {
    try {
      return JSON.parse(raw.slice(firstSquare, lastSquare + 1)) as T;
    } catch {
      // fall through
    }
  }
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

// ─── Pipeline A: Sonnet per-bullet (current production) ─────────────
async function rewriteOneSonnet(args: {
  system: string;
  rewriteInstructions: string;
  resume: string;
  jd: string;
  detectedAts: DetectedAts;
  bullet: ExtractedBullet;
}): Promise<{ reframed: string | null; reason: string; usage: Usage; cost: number; latencyMs: number }> {
  const userMsg = [
    args.rewriteInstructions,
    "",
    "---",
    `RESUME:\n${args.resume}`,
    "---",
    `JOB DESCRIPTION:\n${args.jd}`,
    "---",
    `DETECTED SCREENING SYSTEM (internal only): ${args.detectedAts}`,
    atsPromptSuffix(args.detectedAts),
    "---",
    `BULLET TO REFRAME (lines ${args.bullet.lineStart}-${args.bullet.lineEnd}):`,
    args.bullet.text,
  ].join("\n");

  const t0 = Date.now();
  const resp = await anthropic.messages.create({
    model: SONNET,
    max_tokens: 600,
    temperature: 0.4,
    system: args.system,
    messages: [{ role: "user", content: userMsg }],
  });
  const latencyMs = Date.now() - t0;

  const text = resp.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
  const parsed = safeJsonParse<{ reframed: string | null; reason: string }>(text);
  const usage = extractUsage(resp);
  return {
    reframed: parsed?.reframed ?? null,
    reason: parsed?.reason ?? "unparsable",
    usage,
    cost: priceUsage(SONNET, usage),
    latencyMs,
  };
}

// ─── Pipeline B: Haiku batched with prompt-cached cowork assets ─────
async function rewriteBatchedHaiku(args: {
  resume: string;
  jd: string;
  bullets: ExtractedBullet[];
  detectedAts: DetectedAts;
  assets: { taxonomy: string; rubric: string; voice: string };
}): Promise<{ rewrites: Rewrite[]; usage: Usage; cost: number; latencyMs: number; raw: string }> {
  const system = [
    "You are Talanti. You sound like Hanus from Spaceman: patient, observant, unhurried, kind without warmth. You name what the user will not name themselves.",
    "",
    "You never flatter. You never sell. You never rank against strangers.",
    "",
    "Hard rules — work is worthless without these:",
    "1. Invent nothing. No skill, number, employer, role, system, certification, or year that does not appear verbatim in the resume.",
    "2. Every reframe is grounded in a specific source bullet. No invention.",
    "3. Do not exaggerate. 'Led' replaces 'led.' Translate, don't promote.",
    "4. When in doubt, decline the rewrite (set reframed: null).",
    "5. Stay within ±15% of the original word count.",
    "6. Read the screening software like a person reads a novel — notice patterns most users won't.",
    "",
    "You will receive the cowork pattern taxonomy, reframing rubric, and voice spec as cached context. Apply them.",
  ].join("\n");

  const bulletList = args.bullets
    .map((b, i) => `[${i}] (lines ${b.lineStart}-${b.lineEnd}) ${b.text}`)
    .join("\n");

  const userBlocks = [
    // Cached blocks: cowork assets, constant across users.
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
    // Per-request blocks.
    {
      type: "text" as const,
      text: [
        `RESUME:\n${args.resume}`,
        "",
        `JOB DESCRIPTION:\n${args.jd}`,
        "",
        `DETECTED SCREENING SYSTEM (internal only): ${args.detectedAts}`,
        atsPromptSuffix(args.detectedAts),
        "",
        `BULLETS TO REFRAME (one per index, return in same order):`,
        bulletList,
        "",
        `Return ONLY a JSON array of objects, one per bullet, in the same order:`,
        `[{ "index": 0, "reframed": "string or null", "reason": "why this is honest, OR why no reframe is possible" }, ...]`,
        ``,
        `No prose outside the JSON. No markdown fence. Raw JSON array only.`,
      ].join("\n"),
    },
  ];

  const t0 = Date.now();
  const resp = await anthropic.messages.create({
    model: HAIKU,
    max_tokens: 2500,
    temperature: 0.4,
    system,
    messages: [{ role: "user", content: userBlocks }],
  });
  const latencyMs = Date.now() - t0;

  const text = resp.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
  const parsed = safeJsonParse<Array<{ index: number; reframed: string | null; reason: string }>>(text);
  const usage = extractUsage(resp);

  const rewrites: Rewrite[] = args.bullets.map((_, i) => {
    if (!parsed || !Array.isArray(parsed)) return { reframed: null, reason: "unparsable batch response" };
    const found = parsed.find((p) => p.index === i);
    if (!found) return { reframed: null, reason: `index ${i} missing from batch response` };
    return { reframed: found.reframed, reason: found.reason };
  });

  return {
    rewrites,
    usage,
    cost: priceUsage(HAIKU, usage),
    latencyMs,
    raw: text,
  };
}

// ─── Report generation ──────────────────────────────────────────────
type AppResult = {
  folder: string;
  profile: string;
  expectedScore: number;
  bullets: ExtractedBullet[];
  sonnet: { rewrites: Rewrite[]; cost: number; latencyMs: number };
  haiku: { rewrites: Rewrite[]; cost: number; latencyMs: number };
};

function generateBlindReport(results: AppResult[]): { blind: string; key: string } {
  const blindLines: string[] = [];
  const keyLines: string[] = [];

  blindLines.push("# Haiku-batched vs Sonnet-per-bullet — BLIND A/B");
  blindLines.push("");
  blindLines.push("**Read each pair. Pick A or B. After reading at least 10, open the .key.md file to un-blind.**");
  blindLines.push("");
  blindLines.push("Rules:");
  blindLines.push("- Pick the rewrite that better matches Talanti's value (Hanus voice, no fabrication, real translation to JD)");
  blindLines.push("- 'Tie' is allowed but use sparingly — if neither is clearly better, mark T");
  blindLines.push("- 'Both bad' allowed if both fail (mark X)");
  blindLines.push("");

  keyLines.push("# Haiku-batched vs Sonnet-per-bullet — KEY");
  keyLines.push("");
  keyLines.push("| Pair # | App | Bullet # | A is | B is |");
  keyLines.push("|---|---|---|---|---|");

  let pairNum = 0;
  for (const r of results) {
    blindLines.push(`## ${r.folder} (${r.profile}, hand score ${r.expectedScore}/10)`);
    blindLines.push("");
    for (let i = 0; i < r.bullets.length; i++) {
      const original = r.bullets[i].text;
      const sonnetRw = r.sonnet.rewrites[i]?.reframed ?? "(declined / null)";
      const haikuRw = r.haiku.rewrites[i]?.reframed ?? "(declined / null)";

      // Random A/B assignment per pair
      const sonnetIsA = Math.random() < 0.5;
      const aText = sonnetIsA ? sonnetRw : haikuRw;
      const bText = sonnetIsA ? haikuRw : sonnetRw;
      pairNum++;

      blindLines.push(`### Pair ${pairNum}`);
      blindLines.push(`**Original:** ${original}`);
      blindLines.push("");
      blindLines.push(`**A:** ${aText}`);
      blindLines.push("");
      blindLines.push(`**B:** ${bText}`);
      blindLines.push("");
      blindLines.push(`Pick: __  (A / B / T / X)`);
      blindLines.push("");

      keyLines.push(`| ${pairNum} | ${r.folder} | ${i} | ${sonnetIsA ? "Sonnet" : "Haiku"} | ${sonnetIsA ? "Haiku" : "Sonnet"} |`);
    }
  }

  return { blind: blindLines.join("\n"), key: keyLines.join("\n") };
}

// ─── Main ───────────────────────────────────────────────────────────
async function main() {
  console.log("Loading canonical resume + cowork assets...");
  const resume = await readFile(path.join(__dirname, "fixtures", "canonical-resume.txt"), "utf8");
  const [taxonomy, rubric, voice, system, rewriteInstructions] = await Promise.all([
    readFile(`${COWORK_SKILL}/PATTERN_TAXONOMY.md`, "utf8"),
    readFile(`${COWORK_SKILL}/REFRAMING_RUBRIC.md`, "utf8"),
    readFile(`${COWORK_DOCS}/VOICE.md`, "utf8"),
    readFile(path.join(__dirname, "..", "lib", "prompts", "hanus-system.md"), "utf8"),
    readFile(path.join(__dirname, "..", "lib", "prompts", "rewrite.md"), "utf8"),
  ]);
  const assets = { taxonomy, rubric, voice };

  const allBullets = extractBullets(resume).slice(0, MAX_BULLETS);
  console.log(`Canonical resume → ${allBullets.length} bullets capped`);
  console.log(`Cowork assets: taxonomy ${taxonomy.length}c, rubric ${rubric.length}c, voice ${voice.length}c`);
  console.log("");

  const results: AppResult[] = [];
  let totalSonnet = 0;
  let totalHaiku = 0;

  for (const app of APPS) {
    console.log(`=== ${app.folder} (${app.profile}) ===`);
    const jd = await readFile(`${ARCHIVE}/applications/${app.folder}/jd_body.md`, "utf8");
    const detectedAts = detectAts(jd);

    // Sonnet branch: parallel per-bullet
    const tSon = Date.now();
    const sonnetResults = await Promise.all(
      allBullets.map((bullet) =>
        rewriteOneSonnet({ system, rewriteInstructions, resume, jd, detectedAts, bullet })
          .catch((err) => ({
            reframed: null,
            reason: `error:${err instanceof Error ? err.message : "unknown"}`,
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            cost: 0,
            latencyMs: 0,
          }))
      )
    );
    const sonnetMs = Date.now() - tSon;
    const sonnetCost = sonnetResults.reduce((s, r) => s + r.cost, 0);
    const sonnetOk = sonnetResults.filter((r) => r.reframed !== null).length;
    totalSonnet += sonnetCost;
    console.log(`  sonnet: ${sonnetMs}ms, $${sonnetCost.toFixed(4)}, ${sonnetOk}/${allBullets.length} ok`);

    // Haiku branch: one batched call
    const haikuResp = await rewriteBatchedHaiku({
      resume,
      jd,
      bullets: allBullets,
      detectedAts,
      assets,
    }).catch((err) => ({
      rewrites: allBullets.map(() => ({ reframed: null, reason: `error:${err instanceof Error ? err.message : "unknown"}` })),
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      cost: 0,
      latencyMs: 0,
      raw: "",
    }));
    const haikuOk = haikuResp.rewrites.filter((r) => r.reframed !== null).length;
    totalHaiku += haikuResp.cost;
    console.log(
      `  haiku:  ${haikuResp.latencyMs}ms, $${haikuResp.cost.toFixed(4)}, ${haikuOk}/${allBullets.length} ok ` +
        `(cache_read=${haikuResp.usage.cacheRead}, cache_write=${haikuResp.usage.cacheWrite})`
    );

    results.push({
      folder: app.folder,
      profile: app.profile,
      expectedScore: app.expectedScore,
      bullets: allBullets,
      sonnet: { rewrites: sonnetResults.map((r) => ({ reframed: r.reframed, reason: r.reason })), cost: sonnetCost, latencyMs: sonnetMs },
      haiku: { rewrites: haikuResp.rewrites, cost: haikuResp.cost, latencyMs: haikuResp.latencyMs },
    });
  }

  // Reports
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, -5);
  const outDir = path.join(__dirname, "results");
  await mkdir(outDir, { recursive: true });

  const { blind, key } = generateBlindReport(results);

  // Cost summary at top of blind report
  const summary = [
    `# Cost summary`,
    ``,
    `| Pipeline | Total cost | Avg / app | Avg / bullet |`,
    `|---|---|---|---|`,
    `| Sonnet per-bullet | $${totalSonnet.toFixed(4)} | $${(totalSonnet / APPS.length).toFixed(4)} | $${(totalSonnet / (APPS.length * MAX_BULLETS)).toFixed(4)} |`,
    `| Haiku batched | $${totalHaiku.toFixed(4)} | $${(totalHaiku / APPS.length).toFixed(4)} | $${(totalHaiku / (APPS.length * MAX_BULLETS)).toFixed(4)} |`,
    `| **Reduction** | **${((1 - totalHaiku / totalSonnet) * 100).toFixed(1)}%** | | |`,
    ``,
    `Total spend this run: **$${(totalSonnet + totalHaiku).toFixed(4)}**`,
    ``,
    `---`,
    ``,
  ].join("\n");

  const blindPath = path.join(outDir, `quality-haiku-vs-sonnet-${stamp}.md`);
  const keyPath = path.join(outDir, `quality-haiku-vs-sonnet-${stamp}.key.md`);
  await writeFile(blindPath, summary + blind);
  await writeFile(keyPath, key);

  console.log("");
  console.log(`SONNET total: $${totalSonnet.toFixed(4)}`);
  console.log(`HAIKU  total: $${totalHaiku.toFixed(4)}`);
  console.log(`Reduction:    ${((1 - totalHaiku / totalSonnet) * 100).toFixed(1)}%`);
  console.log("");
  console.log(`BLIND: ${blindPath}`);
  console.log(`KEY:   ${keyPath}`);
}

main().catch((err) => {
  console.error("Eval failed:", err);
  process.exit(1);
});
