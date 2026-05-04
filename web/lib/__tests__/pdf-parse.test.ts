// parseResumeText — best-effort plain-text → ResumeData.
//
// Tests cover the common shapes a real pasted resume takes. We don't aim
// for exotic formatters; we aim for "if it looks like the rewrite output
// or the cowork archive examples, we extract it cleanly."

import { describe, expect, it } from "bun:test";
import { parseResumeText } from "../pdf/parse";

const SAMPLE = `Jane Doe
San Francisco, CA · (555) 555-0100 · jane@example.com
linkedin.com/in/jane

SUMMARY
Engineer with 8 years building data platforms.

EXPERIENCE

Senior Engineer, Acme Corp
Jan 2023 — Present · San Francisco, CA
- Cut deploy time from 12 to 6 weeks by replacing the legacy pipeline.
- Led a 4-engineer team to ship the first ML scoring service.

Engineer, Beta Co
Mar 2020 — Dec 2022
- Built the ingestion service handling 2M events/day.

EDUCATION
B.S. Computer Science, MIT
2014 — 2018

SKILLS
TypeScript, Python, React, Postgres
`;

describe("parseResumeText", () => {
  it("extracts name from first line", () => {
    const r = parseResumeText(SAMPLE);
    expect(r.contact.name).toBe("Jane Doe");
  });

  it("extracts email and phone from contact line", () => {
    const r = parseResumeText(SAMPLE);
    expect(r.contact.email).toBe("jane@example.com");
    expect(r.contact.phone).toContain("555");
  });

  it("extracts location", () => {
    const r = parseResumeText(SAMPLE);
    expect(r.contact.location).toBeDefined();
  });

  it("captures linkedin url as link", () => {
    const r = parseResumeText(SAMPLE);
    expect(r.contact.links?.[0]?.url).toContain("linkedin");
  });

  it("parses summary section", () => {
    const r = parseResumeText(SAMPLE);
    expect(r.summary).toContain("Engineer with 8 years");
  });

  it("parses two roles with bullets", () => {
    const r = parseResumeText(SAMPLE);
    expect(r.experience).toHaveLength(2);
    expect(r.experience[0].title).toBe("Senior Engineer");
    expect(r.experience[0].company).toBe("Acme Corp");
    expect(r.experience[0].bullets).toHaveLength(2);
    expect(r.experience[1].company).toBe("Beta Co");
    expect(r.experience[1].bullets[0]).toContain("ingestion");
  });

  it("captures dates and location split", () => {
    const r = parseResumeText(SAMPLE);
    expect(r.experience[0].dates).toContain("Jan 2023");
    expect(r.experience[0].location).toContain("San Francisco");
  });

  it("parses skills as single line", () => {
    const r = parseResumeText(SAMPLE);
    expect(r.skills).toContain("TypeScript");
    expect(r.skills).toContain("Postgres");
  });

  it("parses education", () => {
    const r = parseResumeText(SAMPLE);
    expect(r.education?.[0].degree).toContain("Computer Science");
    expect(r.education?.[0].school).toBe("MIT");
    expect(r.education?.[0].dates).toContain("2014");
  });

  it("handles bullets with • prefix", () => {
    const text = `John Smith\n\nEXPERIENCE\nEngineer, X\n2020\n• Did thing\n• Did other`;
    const r = parseResumeText(text);
    expect(r.experience[0].bullets).toHaveLength(2);
    expect(r.experience[0].bullets[0]).toBe("Did thing");
  });

  it("does not crash on empty or whitespace input", () => {
    expect(() => parseResumeText("")).not.toThrow();
    expect(() => parseResumeText("   \n\n  ")).not.toThrow();
  });
});
