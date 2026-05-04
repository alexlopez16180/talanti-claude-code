// REGRESSION tests for the per-bullet cited-span anti-fab variant.
// These tests gate the V1 build per /plan-eng-review:
//   - Recombination loophole MUST be caught
//   - Tokens in resume but NOT in cited span MUST be rejected
//   - Honest single-bullet rewrites MUST pass

import { describe, expect, it } from "bun:test";
import { checkCitedSpan } from "../anti-fab";

const RESUME = `ALEX LOPEZ
Paid Social & Search Specialist

EXPERIENCE

Acme Corp Toronto, Canada
Senior Marketing Manager 2020 – 2024
• Used Salesforce CRM to track 200+ accounts.
• Built attribution dashboards in Looker.

Beta Inc Toronto, Canada
Demand Generation Manager 2018 – 2020
• Cut sales cycle from 12 weeks to 6.
• Drove $500K in pipeline via paid LinkedIn.`;

describe("checkCitedSpan", () => {
  it("accepts honest reframe of a single bullet", () => {
    const result = checkCitedSpan({
      bullet: {
        text: "Tracked 200+ accounts in Salesforce.",
        sourceLineRange: [8, 8],
      },
      resumeText: RESUME,
    });
    expect(result.ok).toBe(true);
  });

  it("REGRESSION: rejects recombination across bullets (Salesforce + 12→6 weeks)", () => {
    // Both '200', 'Salesforce', '12', '6' appear in resume — but '12' and '6'
    // are NOT in the cited span (lines 8-8, the Salesforce bullet).
    const result = checkCitedSpan({
      bullet: {
        text: "Used Salesforce to cut sales cycle from 12 weeks to 6.",
        sourceLineRange: [8, 8],
      },
      resumeText: RESUME,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("tokens_not_in_cited_span");
      expect(result.offending).toContain("12");
      expect(result.offending).toContain("6");
    }
  });

  it("REGRESSION: rejects number that exists in resume but not cited span", () => {
    const result = checkCitedSpan({
      bullet: {
        text: "Tracked 500 accounts in Salesforce.",
        sourceLineRange: [8, 8],
      },
      resumeText: RESUME,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.offending).toContain("500");
    }
  });

  it("REGRESSION: rejects proper noun from another role (Looker on Salesforce span)", () => {
    const result = checkCitedSpan({
      bullet: {
        text: "Used Salesforce CRM and Looker to track accounts.",
        sourceLineRange: [8, 8],
      },
      resumeText: RESUME,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.offending.join(",")).toContain("Looker");
    }
  });

  it("rejects invalid line range (out of bounds)", () => {
    const result = checkCitedSpan({
      bullet: {
        text: "anything",
        sourceLineRange: [9999, 10000],
      },
      resumeText: RESUME,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("invalid_span");
  });

  it("accepts cited multi-line span that legitimately covers two source bullets", () => {
    // Citing both Beta bullets (lines 13-14): "12", "6", "$500K" all valid.
    const result = checkCitedSpan({
      bullet: {
        text: "Cut sales cycle 12→6 weeks while driving $500K via paid LinkedIn.",
        sourceLineRange: [13, 14],
      },
      resumeText: RESUME,
    });
    expect(result.ok).toBe(true);
  });

  it("accepts safe sentence-initial verbs (Built, Led, etc.)", () => {
    const result = checkCitedSpan({
      bullet: {
        text: "Built attribution dashboards in Looker.",
        sourceLineRange: [9, 9],
      },
      resumeText: RESUME,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects rewrite that explodes word count (3x source span)", () => {
    const result = checkCitedSpan({
      bullet: {
        text: "Built attribution dashboards in Looker that surfaced funnel performance, account-level conversion data, and weekly executive summaries with detailed pacing analysis and forward-looking forecast adjustments across multiple business units.",
        sourceLineRange: [9, 9],
      },
      resumeText: RESUME,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("length_out_of_bounds");
  });
});
