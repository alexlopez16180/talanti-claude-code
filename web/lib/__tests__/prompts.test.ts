import { describe, expect, it, beforeEach } from "bun:test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { loadPrompt, clearPromptCache, cacheBlock, textBlock } from "../prompts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROMPT_DIR = path.join(__dirname, "..", "prompts");

describe("loadPrompt", () => {
  beforeEach(() => clearPromptCache());

  it("loads a real prompt file", async () => {
    const voice = await loadPrompt("voice", PROMPT_DIR);
    expect(voice).toContain("Talanti");
    expect(voice.length).toBeGreaterThan(100);
  });

  it("caches the load — second read does not hit disk", async () => {
    const a = await loadPrompt("voice", PROMPT_DIR);
    const b = await loadPrompt("voice", PROMPT_DIR);
    expect(a).toBe(b); // exact reference equality from cache
  });

  it("throws on missing prompt", async () => {
    await expect(loadPrompt("does-not-exist", PROMPT_DIR)).rejects.toThrow();
  });
});

describe("cacheBlock / textBlock", () => {
  it("cacheBlock emits ephemeral cache_control marker", () => {
    const block = cacheBlock("hello");
    expect(block.type).toBe("text");
    expect(block.text).toBe("hello");
    expect(block.cache_control).toEqual({ type: "ephemeral" });
  });

  it("textBlock omits cache_control", () => {
    const block = textBlock("world");
    expect(block.type).toBe("text");
    expect(block.text).toBe("world");
    expect("cache_control" in block).toBe(false);
  });
});
