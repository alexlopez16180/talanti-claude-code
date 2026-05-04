import { describe, expect, it } from "bun:test";
import { safeJsonParse } from "../json-util";

describe("safeJsonParse", () => {
  it("parses plain object JSON", () => {
    expect(safeJsonParse<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
  });

  it("parses plain array JSON", () => {
    expect(safeJsonParse<number[]>("[1,2,3]")).toEqual([1, 2, 3]);
  });

  it("strips markdown fences around object", () => {
    const raw = "```json\n{\"a\":1}\n```";
    expect(safeJsonParse<{ a: number }>(raw)).toEqual({ a: 1 });
  });

  it("strips prose preamble before object", () => {
    const raw = "Here's the JSON you asked for:\n{\"a\":1, \"b\": 2}";
    expect(safeJsonParse<{ a: number; b: number }>(raw)).toEqual({ a: 1, b: 2 });
  });

  it("strips trailing commentary after object", () => {
    const raw = '{"a":1}\n\nNote: this should not interfere with parsing.';
    expect(safeJsonParse<{ a: number }>(raw)).toEqual({ a: 1 });
  });

  // The regression case from TODO #7: object containing nested arrays.
  // Array-first parsing would find the inner [start, end] and fail.
  it("parses object whose value contains a nested array (regression: TODO #7)", () => {
    const raw = '{"rewrittenResume":"...","bullets":[{"text":"x","sourceLineRange":[1,2]}]}';
    const parsed = safeJsonParse<{ bullets: { sourceLineRange: [number, number] }[] }>(raw);
    expect(parsed?.bullets[0]?.sourceLineRange).toEqual([1, 2]);
  });

  it("handles markdown fences + nested arrays + trailing commentary together", () => {
    const raw = "```json\n{\"bullets\":[{\"sourceLineRange\":[5,7]}]}\n```\n\nHuman should review the cited spans.";
    const parsed = safeJsonParse<{ bullets: { sourceLineRange: [number, number] }[] }>(raw);
    expect(parsed?.bullets[0]?.sourceLineRange).toEqual([5, 7]);
  });

  it("returns null on invalid JSON", () => {
    expect(safeJsonParse("not json")).toBeNull();
    expect(safeJsonParse("{ unclosed")).toBeNull();
  });

  it("returns null on empty string", () => {
    expect(safeJsonParse("")).toBeNull();
  });
});
