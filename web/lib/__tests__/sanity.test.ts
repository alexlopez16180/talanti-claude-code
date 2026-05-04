// Sanity test — confirms the test runner works.
import { describe, expect, it } from "bun:test";

describe("test runner", () => {
  it("runs", () => {
    expect(1 + 1).toBe(2);
  });
});
