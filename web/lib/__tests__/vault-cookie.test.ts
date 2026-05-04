import { describe, expect, it } from "bun:test";
import { readAnonVault, appendToAnonVault, _internals, VAULT_COOKIE_NAME } from "../vault";

describe("vault cookie roundtrip", () => {
  it("encodes and decodes an empty vault", () => {
    const cookie = _internals.encodeCookie([]);
    expect(_internals.decodeCookie(cookie)).toEqual([]);
  });

  it("encodes and decodes a vault with facts", () => {
    const facts = [
      { id: "f_1", fact: "Led ABM motion at Vendasta", source: "dialogue_answer" as const, createdAt: "2026-05-03T00:00:00.000Z" },
      { id: "f_2", fact: "Built Firecrawl pipelines", source: "manual" as const, createdAt: "2026-05-03T00:00:01.000Z" },
    ];
    const cookie = _internals.encodeCookie(facts);
    expect(_internals.decodeCookie(cookie)).toEqual(facts);
  });

  it("rejects tampered signature", () => {
    const facts = [{ id: "x", fact: "y", source: "manual" as const, createdAt: "" }];
    const cookie = _internals.encodeCookie(facts);
    const dot = cookie.indexOf(".");
    const tampered = cookie.slice(0, dot) + ".XXXXXX";
    expect(_internals.decodeCookie(tampered)).toEqual([]);
  });

  it("rejects malformed cookie (no separator)", () => {
    expect(_internals.decodeCookie("not-a-cookie")).toEqual([]);
  });

  it("readAnonVault parses Cookie header", () => {
    const facts = [{ id: "a", fact: "first", source: "manual" as const, createdAt: "2026-05-03" }];
    const value = _internals.encodeCookie(facts);
    const header = `other=foo; ${VAULT_COOKIE_NAME}=${value}; another=bar`;
    expect(readAnonVault(header)).toEqual(facts);
  });

  it("readAnonVault returns empty for missing cookie", () => {
    expect(readAnonVault("other=foo")).toEqual([]);
    expect(readAnonVault(null)).toEqual([]);
  });
});

describe("appendToAnonVault", () => {
  it("adds a fact and returns the Set-Cookie value", () => {
    const result = appendToAnonVault([], { fact: "First fact", source: "manual" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.facts.length).toBe(1);
      expect(result.facts[0].fact).toBe("First fact");
      expect(result.cookie).toContain(VAULT_COOKIE_NAME);
      expect(result.cookie).toContain("HttpOnly");
      expect(result.cookie).toContain("SameSite=Lax");
    }
  });

  it("rejects when cookie would exceed size limit", () => {
    // Stuff the vault to ~4KB.
    const facts: { id: string; fact: string; source: "manual"; createdAt: string }[] = [];
    for (let i = 0; i < 50; i++) {
      facts.push({ id: `f_${i}`, fact: "A".repeat(100), source: "manual", createdAt: "2026-05-03" });
    }
    const result = appendToAnonVault(facts, { fact: "one more", source: "manual" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("size_limit_exceeded");
      // Existing facts preserved (caller can prompt user to sign in).
      expect(result.facts.length).toBe(50);
    }
  });
});
