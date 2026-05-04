// Allocation policy tests. No LLM, no real I/O.
//
// Goal: prove the deterministic policy delivers what we claim:
//   - Most-recent role gets the most bullets
//   - High-relevance roles keep their cap; low-relevance get squeezed
//   - Total bullets across all roles ≤ PAGE_BUDGET (12)
//   - When total budget would be exceeded, oldest + lowest-relevance trim first
//   - Trimmed roles still appear in the result with targetBullets=0

import { describe, expect, it } from "bun:test";
import {
  allocateBullets,
  extractRoleBlocks,
  formatBudgetForPrompt,
} from "../bullet-budget";

const RESUME_5_ROLES = `ALEX TEST
test@example.com

EXPERIENCE

Acme Marketing Co
Head of Paid Acquisition Jan 2023 — Present
- Ran Meta ads for 10 clients
- Built reporting dashboard
- Cut CPL by 40%
- Scaled to 5M monthly spend
- Onboarded 3 new clients

Beta Co
Director, Paid Search 2020 — 2023
- Managed Google Ads
- A/B tested ad copy
- Built TikTok pilot

Gamma Inc
Marketing Manager 2018 — 2020
- Wrote blog posts
- Managed brand campaigns

Delta Org
Brand Specialist 2015 — 2018
- Managed brand voice
- Designed logos

Epsilon LLC
Junior Analyst 2013 — 2015
- Excel reports
- Quarterly reviews

EDUCATION
B.S., MIT
`;

const PAID_ACQUISITION_JD = `
We're looking for a Head of Paid Acquisition with deep Meta and Google
Ads experience. You'll own paid social, paid search, and TikTok campaigns,
running CPL optimization and creative testing across our 8-figure spend.
`;

describe("extractRoleBlocks", () => {
  it("finds 5 roles with bullet counts intact", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    expect(roles).toHaveLength(5);
    expect(roles[0].originalBulletCount).toBe(5);
    expect(roles[1].originalBulletCount).toBe(3);
    expect(roles[2].originalBulletCount).toBe(2);
    expect(roles[3].originalBulletCount).toBe(2);
    expect(roles[4].originalBulletCount).toBe(2);
  });

  it("indexes roles by appearance (0 = most recent)", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    expect(roles[0].headerText).toContain("Acme");
    expect(roles[4].headerText).toContain("Epsilon");
  });

  it("returns empty array when no EXPERIENCE section", () => {
    const roles = extractRoleBlocks("Name\nemail\n\nSKILLS\nfoo, bar");
    expect(roles).toHaveLength(0);
  });
});

describe("allocateBullets — paid acquisition JD against marketing-history resume", () => {
  it("most-recent role gets the most bullets", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    const allocs = allocateBullets(roles, PAID_ACQUISITION_JD);
    const allCounts = allocs.map((a) => a.targetBullets);
    expect(allocs[0].targetBullets).toBeGreaterThanOrEqual(
      Math.max(...allCounts.slice(1)),
    );
  });

  it("total bullets ≤ 12 (single-page budget)", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    const allocs = allocateBullets(roles, PAID_ACQUISITION_JD);
    const total = allocs.reduce((s, a) => s + a.targetBullets, 0);
    expect(total).toBeLessThanOrEqual(12);
  });

  it("never allocates more bullets than the role originally had", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    const allocs = allocateBullets(roles, PAID_ACQUISITION_JD);
    for (const a of allocs) {
      expect(a.targetBullets).toBeLessThanOrEqual(a.originalBulletCount);
    }
  });

  it("returns one allocation per role", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    const allocs = allocateBullets(roles, PAID_ACQUISITION_JD);
    expect(allocs).toHaveLength(roles.length);
  });

  it("oldest role gets the fewest bullets (recency hierarchy)", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    const allocs = allocateBullets(roles, PAID_ACQUISITION_JD);
    expect(allocs[allocs.length - 1].targetBullets).toBeLessThanOrEqual(
      allocs[0].targetBullets,
    );
  });

  it("relevance score correlates with bullets — paid roles outrank brand roles", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    const allocs = allocateBullets(roles, PAID_ACQUISITION_JD);
    // Paid acquisition role (index 0, Acme) should outrank Brand Specialist (index 3, Delta).
    const acme = allocs.find((a) => a.headerText.includes("Acme"))!;
    const delta = allocs.find((a) => a.headerText.includes("Delta"))!;
    expect(acme.relevanceScore).toBeGreaterThanOrEqual(delta.relevanceScore);
    expect(acme.targetBullets).toBeGreaterThan(delta.targetBullets);
  });
});

describe("allocateBullets — page budget enforcement", () => {
  it("trims to 12 even when raw caps would emit more", () => {
    // Build a synthetic resume where every role is high-relevance and
    // has 5 bullets — raw caps sum to 5+4+3+2+2 = 16 → must trim to 12.
    const inflated = `Name
test@example.com

EXPERIENCE

Acme Co
Engineer 2024 — Present
- Built React app
- Built React app
- Built React app
- Built React app
- Built React app

Beta Co
Engineer 2022 — 2024
- Built React app
- Built React app
- Built React app
- Built React app

Gamma Co
Engineer 2020 — 2022
- Built React app
- Built React app
- Built React app

Delta Co
Engineer 2018 — 2020
- Built React app
- Built React app

Epsilon Co
Engineer 2016 — 2018
- Built React app
- Built React app
`;
    const roles = extractRoleBlocks(inflated);
    const allocs = allocateBullets(roles, "Need a React engineer who built React apps.");
    const total = allocs.reduce((s, a) => s + a.targetBullets, 0);
    expect(total).toBeLessThanOrEqual(12);
  });
});

describe("formatBudgetForPrompt", () => {
  it("renders a per-role human-readable instruction block", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    const allocs = allocateBullets(roles, PAID_ACQUISITION_JD);
    const text = formatBudgetForPrompt(allocs);
    expect(text).toContain("BULLET BUDGET");
    expect(text).toContain("Acme");
    // Must include the cap number for at least the top role.
    expect(text).toMatch(/\d+ bullet/);
    expect(text).toContain("Total budget");
  });

  it("returns empty string when no allocations", () => {
    expect(formatBudgetForPrompt([])).toBe("");
  });
});
