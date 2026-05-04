// Prompt loading + Anthropic prompt-cache block construction.
// Extracted from lib/scan.ts on 2026-05-03 (Lane B refactor) so multiple
// callers (scan, rewrite-resume, gap-detect) load prompts identically and
// emit cache blocks consistently.

import { readFile } from "node:fs/promises";
import path from "node:path";

const cache: Record<string, string> = {};

/**
 * Load a markdown prompt from web/lib/prompts/<name>.md, cached after first read.
 * In test environments where process.cwd() may not be the web directory, callers
 * can pass an explicit baseDir.
 */
export async function loadPrompt(name: string, baseDir?: string): Promise<string> {
  const key = baseDir ? `${baseDir}::${name}` : name;
  if (cache[key]) return cache[key];
  const dir = baseDir ?? path.join(process.cwd(), "lib", "prompts");
  const text = await readFile(path.join(dir, `${name}.md`), "utf8");
  cache[key] = text;
  return text;
}

/**
 * Reset the prompt cache. Tests use this to ensure isolation; production
 * code should not need it (cache is process-lifetime).
 */
export function clearPromptCache(): void {
  for (const k of Object.keys(cache)) delete cache[k];
}

/**
 * Anthropic message content block with prompt-cache marker.
 * Use for assets that are constant across users (taxonomy, rubric, voice spec).
 *
 * The cache TTL is 5 minutes by default. After that the next request pays
 * the cache-write cost (~1.25× input cost) but subsequent requests within
 * 5 min hit the cache (~0.10× input cost). Net: caching wins after 1 hit
 * within the TTL window.
 */
export type CachedTextBlock = {
  type: "text";
  text: string;
  cache_control: { type: "ephemeral" };
};

export type PlainTextBlock = {
  type: "text";
  text: string;
};

export function cacheBlock(text: string): CachedTextBlock {
  return {
    type: "text",
    text,
    cache_control: { type: "ephemeral" },
  };
}

export function textBlock(text: string): PlainTextBlock {
  return { type: "text", text };
}
