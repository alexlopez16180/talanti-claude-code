// JSON parsing helpers shared across the LLM pipeline.
// Extracted from lib/scan.ts on 2026-05-03 (Lane B refactor) so multiple
// callers (scan, rewrite-resume, gap-detect) can share the same logic.
//
// Why a custom parser: Anthropic models occasionally wrap JSON in markdown
// fences (```json), prefix a one-line preamble ("Here's the JSON:"), or
// append commentary after the closing brace. We strip all that and parse
// the JSON shape we expect.

/**
 * Parse JSON that may be wrapped in markdown fences, preceded by prose, or
 * followed by commentary. Tries object-shape first, then array-shape.
 *
 * Object-first matters: a known V1 bug had the array-first parser finding
 * `[start, end]` arrays inside the `bullets` field of an object response
 * and failing because the surrounding object wasn't valid JSON. See TODOS.md
 * #7 (eval finding from 2026-05-03).
 *
 * Returns null if neither shape parses.
 */
export function safeJsonParse<T>(raw: string): T | null {
  // Object-shape first.
  const firstBrace = raw.indexOf("{");
  const lastBrace = raw.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(raw.slice(firstBrace, lastBrace + 1)) as T;
    } catch {
      // fall through to array-shape attempt
    }
  }

  // Array-shape fallback.
  const firstSquare = raw.indexOf("[");
  const lastSquare = raw.lastIndexOf("]");
  if (firstSquare !== -1 && lastSquare > firstSquare) {
    try {
      return JSON.parse(raw.slice(firstSquare, lastSquare + 1)) as T;
    } catch {
      // fall through
    }
  }

  return null;
}
