// Manual .env.local loader. Bun's --env-file flag fails on values containing
// `--` sequences (Anthropic API keys do). This loads the file the boring way.
// Import this BEFORE any module that reads process.env at load time.

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

try {
  const envPath = join(__dirname, "..", ".env.local");
  const text = readFileSync(envPath, "utf8");
  let loaded = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    // Strip surrounding quotes if present.
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    // Don't clobber values already set in the parent environment.
    if (process.env[key] === undefined || process.env[key] === "") {
      process.env[key] = value;
      loaded++;
    }
  }
  if (process.env.EVAL_VERBOSE === "1") {
    console.log(`[env] loaded ${loaded} vars from .env.local`);
  }
} catch (err) {
  console.error("[env] failed to load .env.local:", err instanceof Error ? err.message : err);
}
