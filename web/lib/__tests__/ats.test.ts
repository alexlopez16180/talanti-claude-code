// REGRESSION tests for ATS detection.
//
// Original detector covered only Workday, Greenhouse, Lever via URL regex.
// 4 of 5 runs in the 2026-05-04 QA returned "generic" because the JD
// didn't include an explicit URL. Detector was widened to cover Ashby,
// iCIMS, SmartRecruiters, BambooHR, Workable, JazzHR, Jobvite, with
// keyword fallback for body-only mentions.
//
// These tests gate that widening so a future rewrite of detectAts can't
// silently lose coverage.

import { describe, expect, it } from "bun:test";
import { atsPromptSuffix, detectAts } from "../ats";

describe("detectAts — URL pattern matching (highest signal)", () => {
  it("detects Workday from myworkdayjobs.com", () => {
    expect(detectAts("Apply at acme.myworkdayjobs.com/role/123")).toBe("workday");
  });
  it("detects Greenhouse from boards.greenhouse.io and the new job-boards.greenhouse.io subdomain", () => {
    expect(detectAts("link: boards.greenhouse.io/foo")).toBe("greenhouse");
    expect(detectAts("Apply: job-boards.greenhouse.io/bar")).toBe("greenhouse");
  });
  it("detects Lever from jobs.lever.co", () => {
    expect(detectAts("https://jobs.lever.co/notion/123")).toBe("lever");
  });
  it("detects Ashby from jobs.ashbyhq.com", () => {
    expect(detectAts("Apply via jobs.ashbyhq.com/linear")).toBe("ashby");
  });
  it("detects iCIMS from <subdomain>.icims.com", () => {
    expect(detectAts("careers.acme-corp.icims.com/jobs/123")).toBe("icims");
  });
  it("detects SmartRecruiters from jobs.smartrecruiters.com", () => {
    expect(detectAts("https://jobs.smartrecruiters.com/foo")).toBe("smartrecruiters");
    expect(detectAts("https://careers.smartrecruiters.com/bar")).toBe("smartrecruiters");
  });
  it("detects BambooHR from <subdomain>.bamboohr.com", () => {
    expect(detectAts("Submit to acme.bamboohr.com/jobs/view/456")).toBe("bamboohr");
  });
  it("detects Workable from apply.workable.com", () => {
    expect(detectAts("apply.workable.com/acme/j/ABC123")).toBe("workable");
  });
  it("detects JazzHR from <subdomain>.applytojob.com", () => {
    expect(detectAts("acmecorp.applytojob.com/apply/123")).toBe("jazzhr");
  });
  it("detects Jobvite from jobs.jobvite.com", () => {
    expect(detectAts("https://jobs.jobvite.com/careers/notion")).toBe("jobvite");
  });
});

describe("detectAts — keyword fallback (when URL not in JD)", () => {
  it("falls back to greenhouse keyword", () => {
    expect(
      detectAts("Submit your application via Greenhouse to be considered."),
    ).toBe("greenhouse");
  });
  it("falls back to ashby keyword (case-insensitive)", () => {
    expect(detectAts("This role uses AshbyHQ for interview tracking.")).toBe(
      "ashby",
    );
  });
  it("falls back to bamboohr keyword (with optional space)", () => {
    expect(detectAts("Hosted in BambooHR for the application.")).toBe(
      "bamboohr",
    );
    expect(detectAts("Hosted in Bamboo HR for the application.")).toBe(
      "bamboohr",
    );
  });
  it("falls back to workable keyword", () => {
    expect(detectAts("Powered by Workable.")).toBe("workable");
  });
  it("falls back to icims keyword", () => {
    expect(detectAts("Tracked through iCIMS.")).toBe("icims");
  });
  it("falls back to lever via the 'via Lever' phrase (avoids false-positive on 'lever' as a noun)", () => {
    expect(detectAts("Apply via Lever to be considered.")).toBe("lever");
  });
});

describe("detectAts — generic fallback", () => {
  it("returns generic when no system signal present", () => {
    expect(
      detectAts(
        "Senior Engineer at FinTech Co. Need 5 years experience with Python.",
      ),
    ).toBe("generic");
  });
  it("returns generic for empty string", () => {
    expect(detectAts("")).toBe("generic");
  });
});

describe("atsPromptSuffix — every detected ATS produces a non-empty steering hint", () => {
  // The detection is decorative if the suffix doesn't actually steer the
  // rewrite. This test gates that every ATS the detector can return has
  // a meaningful prompt suffix attached.
  const allKnownAts = [
    "workday",
    "greenhouse",
    "lever",
    "ashby",
    "icims",
    "smartrecruiters",
    "bamboohr",
    "workable",
    "jazzhr",
    "jobvite",
    "generic",
  ] as const;

  for (const ats of allKnownAts) {
    it(`returns a non-empty hint mentioning the system for ats=${ats}`, () => {
      const hint = atsPromptSuffix(ats);
      expect(hint.length).toBeGreaterThan(40); // not a stub
      // Generic hint shouldn't name a specific system; everything else should
      // mention itself by name so the LLM knows which playbook to apply.
      if (ats !== "generic") {
        // Case-insensitive substring check — names vary in casing.
        const expectName =
          ats === "icims"
            ? "icims"
            : ats === "bamboohr"
              ? "bamboohr"
              : ats === "jazzhr"
                ? "jazzhr"
                : ats === "smartrecruiters"
                  ? "smartrecruiters"
                  : ats;
        expect(hint.toLowerCase()).toContain(expectName);
      }
    });
  }
});
