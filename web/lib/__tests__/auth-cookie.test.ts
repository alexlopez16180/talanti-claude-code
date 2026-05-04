// Cookie serialization tests (no DB needed).
import { describe, expect, it } from "bun:test";
import { sessionCookie, clearSessionCookie, SESSION_COOKIE_NAME } from "../auth";

describe("sessionCookie", () => {
  it("includes name, token, expiry, HttpOnly, SameSite=Lax, Path=/", () => {
    const expires = new Date("2030-01-01T00:00:00Z");
    const cookie = sessionCookie("abc123", expires);
    expect(cookie).toContain(`${SESSION_COOKIE_NAME}=abc123`);
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain(expires.toUTCString());
  });

  it("omits Secure flag in non-production", () => {
    // Bun runs tests with NODE_ENV unset/development by default → no Secure flag.
    const cookie = sessionCookie("x", new Date("2030-01-01T00:00:00Z"));
    expect(cookie.includes("Secure")).toBe(false);
  });
});

describe("clearSessionCookie", () => {
  it("emits expired cookie with empty value", () => {
    const cookie = clearSessionCookie();
    expect(cookie).toContain(`${SESSION_COOKIE_NAME}=;`);
    expect(cookie).toContain("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  });
});
