// Gap detection — generates ONE Hanus-voice clarifying question per scan,
// or returns null if no real gap exists.
//
// Locked 2026-05-03 in /plan-eng-review (correction #3): dialogue is in V1.
// Capped at one question, conditional on real gap, optional answer.
//
// Cost: ~$0.001/call (Haiku, ~500 input + ~150 output tokens, prompt-cached
// taxonomy/voice when called within 5 min of the rewrite call).

import { anthropic, REWRITE_MODEL, withRetry } from "./anthropic";
import { cacheBlock, loadPrompt } from "./prompts";
import { safeJsonParse } from "./json-util";

export type GapDetectResult = {
  question: string | null;
  rationale: string | null;
  latencyMs: number;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
};

const SYSTEM_PROMPT = [
  "You are Talanti. You sound like Hanus from Spaceman: patient, observant, unhurried.",
  "",
  "You are looking at a resume and a job description. Your job: identify the SINGLE biggest pattern the JD asks for that the resume's bullets don't clearly demonstrate — but that the user MIGHT actually have done if asked.",
  "",
  "Examples of real gaps:",
  '- JD asks for "managed cross-functional teams" and resume shows the work but doesn\'t name cross-functional collaboration explicitly.',
  '- JD wants "ABM experience" and resume shows account-based work but never uses the term ABM.',
  '- JD calls for "stakeholder presentations" and resume shows scope but no presentation moment.',
  "",
  "Output rules:",
  "1. If there's NO real gap (resume already covers all major JD patterns), return question:null.",
  "2. If there is a gap, ask ONE specific Hanus-voice question. No multi-part. No clarifications. One question.",
  "3. The question must be answerable in one sentence.",
  "4. Don't ask about things obviously absent (e.g., skills the user clearly doesn't have).",
  "5. Don't perform empathy. Don't say 'great resume' or 'let me ask.' Just observe and ask.",
].join("\n");

export async function detectGap(args: {
  resumeText: string;
  jobDescription: string;
  baseDir?: string;
}): Promise<GapDetectResult> {
  const voice = await loadPrompt("voice", args.baseDir);

  const userBlocks = [
    cacheBlock(`=== VOICE ===\n${voice}`),
    {
      type: "text" as const,
      text: [
        `RESUME:`,
        args.resumeText,
        "",
        `JOB DESCRIPTION:`,
        args.jobDescription,
        "",
        `Return ONLY this JSON:`,
        `{ "question": "<one Hanus-voice clarifying question, or null>", "rationale": "<one phrase explaining the gap, or null>" }`,
      ].join("\n"),
    },
  ];

  const t0 = Date.now();
  const resp = await withRetry(
    () =>
      anthropic.messages.create({
        model: REWRITE_MODEL,
        max_tokens: 300,
        temperature: 0.4,
        system: SYSTEM_PROMPT,
        messages: [
          { role: "user", content: userBlocks },
          { role: "assistant", content: "{" },
        ],
      }),
    { label: "gap-detect" }
  );
  const latencyMs = Date.now() - t0;

  const text = "{" + resp.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const parsed = safeJsonParse<{ question?: string | null; rationale?: string | null }>(text);

  const usage = {
    inputTokens: resp.usage.input_tokens,
    outputTokens: resp.usage.output_tokens,
    cacheReadTokens: resp.usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: resp.usage.cache_creation_input_tokens ?? 0,
  };

  return {
    question: typeof parsed?.question === "string" && parsed.question.trim().length > 0 ? parsed.question.trim() : null,
    rationale: typeof parsed?.rationale === "string" ? parsed.rationale : null,
    latencyMs,
    usage,
  };
}
