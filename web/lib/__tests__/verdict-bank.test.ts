// Verdict bank tests.
//
// Pre-2026-05-04 generator had 5 score bands and a single string per band.
// In QA, 4 of 5 runs scored 95-100 and produced the SAME verdict text:
// "Strong match. The vocabulary already lines up." Homepage promised
// honest calibration; identical verdict text undermined the promise.
//
// Replacement is 7 bands × 3 axis-keyed flavors = 21 unique outputs.
// Verdict varies by both composite band AND which axis is dragging.
// Two scans with the same composite but different weakest axes produce
// different verdict text.

import { describe, expect, it } from "bun:test";
import { verdictFor } from "../scoring/deterministic";

const stub = (score: number) => ({
  score,
  rationale: "fixture",
});

const allStrong = {
  titleAnchoring: stub(9),
  keywordSaturation: stub(9),
  skillsStrength: stub(9),
  yearsExperience: stub(9),
  formatReadability: stub(9),
  education: stub(9),
};

function withWeakest(axisName: keyof typeof allStrong, weakScore: number) {
  return { ...allStrong, [axisName]: stub(weakScore) };
}

describe("verdictFor — band coverage", () => {
  it("composite ≥ 9.5 with all axes strong → near-exact-fit phrase", () => {
    const v = verdictFor(9.7, allStrong);
    expect(v).toContain("Near-exact fit");
  });

  it("composite ≥ 8.5 with weakest axis ≥ 7 → no axis criticism", () => {
    const v = verdictFor(8.6, allStrong);
    expect(v).toContain("Strong match");
    expect(v).toContain("rewrite will sharpen");
  });

  it("composite 7.5-8.4 → 'Solid match.' with axis flavor", () => {
    const v = verdictFor(7.8, withWeakest("keywordSaturation", 4));
    expect(v).toContain("Solid match");
    expect(v.length).toBeGreaterThan(20); // has flavor appended
  });

  it("composite 6.5-7.4 → 'foundation is here' with axis flavor", () => {
    const v = verdictFor(6.8, withWeakest("titleAnchoring", 3));
    expect(v).toContain("foundation is here");
  });

  it("composite 5.5-6.4 → 'work is here, vocabulary isn't' with axis flavor", () => {
    const v = verdictFor(5.8, withWeakest("skillsStrength", 3));
    expect(v).toContain("work is here");
  });

  it("composite 4.0-5.4 → 'wider gap' with worth-the-rewrite framing", () => {
    const v = verdictFor(4.5, withWeakest("formatReadability", 2));
    expect(v).toContain("Wider gap");
    expect(v).toContain("rewrite");
  });

  it("composite < 4 → 'screening software won't see' framing", () => {
    const v = verdictFor(3.0, withWeakest("education", 1));
    expect(v).toContain("screening software won't see");
  });
});

describe("verdictFor — variety property", () => {
  it("different weakest axes at the same composite produce different verdicts", () => {
    const composite = 7.0;
    const titleWeak = verdictFor(composite, withWeakest("titleAnchoring", 3));
    const skillsWeak = verdictFor(composite, withWeakest("skillsStrength", 3));
    const educationWeak = verdictFor(composite, withWeakest("education", 3));
    // All three should be distinct — the axis-keyed flavor differs even
    // though the band copy ("foundation is here") is shared.
    const verdicts = new Set([titleWeak, skillsWeak, educationWeak]);
    expect(verdicts.size).toBe(3);
  });

  it("each axis has 3 distinct flavors picked by composite hash", () => {
    // Same axis, same band, different composites that hash to different
    // mod-3 indices. Composite × 100 then % 3:
    //   6.51 → 651 % 3 = 0
    //   6.52 → 652 % 3 = 1
    //   6.53 → 653 % 3 = 2
    // All three land in the 6.5-7.4 band ("foundation is here") so the
    // band copy is constant; only the flavor varies.
    const a = verdictFor(6.51, withWeakest("titleAnchoring", 3));
    const b = verdictFor(6.52, withWeakest("titleAnchoring", 3));
    const c = verdictFor(6.53, withWeakest("titleAnchoring", 3));
    const distinct = new Set([a, b, c]).size;
    expect(distinct).toBe(3);
  });
});

describe("verdictFor — Hanus voice constraints (DESIGN.md)", () => {
  it("never flatters: no 'amazing', 'great job', 'fantastic'", () => {
    const samples: string[] = [];
    for (let composite = 1.0; composite <= 10.0; composite += 0.5) {
      for (const axisName of [
        "titleAnchoring",
        "keywordSaturation",
        "skillsStrength",
        "yearsExperience",
        "formatReadability",
        "education",
      ] as const) {
        samples.push(verdictFor(composite, withWeakest(axisName, 3)));
        samples.push(verdictFor(composite, withWeakest(axisName, 8)));
      }
    }
    const flatteryWords = ["amazing", "fantastic", "incredible", "wonderful", "great job"];
    for (const sample of samples) {
      const lower = sample.toLowerCase();
      for (const word of flatteryWords) {
        expect(lower).not.toContain(word);
      }
    }
  });

  it("never uses em dashes (no-em-dash style rule)", () => {
    // The em-dash rule is in CLAUDE.md / GStack voice. Verdict copy must obey.
    for (let composite = 1.0; composite <= 10.0; composite += 1.0) {
      const v = verdictFor(composite, withWeakest("keywordSaturation", 4));
      expect(v).not.toContain("—");
    }
  });
});
