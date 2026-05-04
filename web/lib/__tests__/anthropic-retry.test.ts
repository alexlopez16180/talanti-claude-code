import { describe, expect, it } from "bun:test";
import { withRetry } from "../anthropic";

describe("withRetry", () => {
  it("returns immediately on success", async () => {
    let calls = 0;
    const result = await withRetry(async () => {
      calls++;
      return "ok";
    });
    expect(result).toBe("ok");
    expect(calls).toBe(1);
  });

  it("retries on 429 then succeeds", async () => {
    let calls = 0;
    const result = await withRetry(
      async () => {
        calls++;
        if (calls < 3) {
          const err = new Error("rate limited") as Error & { status?: number };
          err.status = 429;
          throw err;
        }
        return "recovered";
      },
      { baseDelayMs: 1, maxAttempts: 3 }
    );
    expect(result).toBe("recovered");
    expect(calls).toBe(3);
  });

  it("retries on 503 then succeeds", async () => {
    let calls = 0;
    const result = await withRetry(
      async () => {
        calls++;
        if (calls === 1) {
          const err = new Error("service down") as Error & { status?: number };
          err.status = 503;
          throw err;
        }
        return "recovered";
      },
      { baseDelayMs: 1 }
    );
    expect(result).toBe("recovered");
    expect(calls).toBe(2);
  });

  it("does not retry on 4xx other than 429", async () => {
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls++;
          const err = new Error("bad request") as Error & { status?: number };
          err.status = 400;
          throw err;
        },
        { baseDelayMs: 1 }
      )
    ).rejects.toThrow("bad request");
    expect(calls).toBe(1);
  });

  it("surfaces friendly error after all retries on retryable err", async () => {
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls++;
          const err = new Error("rate limited") as Error & { status?: number };
          err.status = 429;
          throw err;
        },
        { baseDelayMs: 1, maxAttempts: 3 }
      )
    ).rejects.toThrow("The model is busy");
    expect(calls).toBe(3);
  });
});
