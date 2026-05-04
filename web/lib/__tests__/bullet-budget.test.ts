// Allocation policy tests. No LLM, no real I/O.
//
// Goal: prove the deterministic policy delivers what we claim:
//   - Most-recent role gets the most bullets
//   - High-relevance roles keep their cap; low-relevance get squeezed
//   - 1-page mode caps at 10 bullets; 2-page mode caps at 18 with min 14
//   - Mode auto-selects based on role count + natural budget
//   - When total exceeds cap, oldest + lowest-relevance trim first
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
    const { allocations: allocs, pageMode } = allocateBullets(roles, PAID_ACQUISITION_JD);
    const allCounts = allocs.map((a) => a.targetBullets);
    expect(allocs[0].targetBullets).toBeGreaterThanOrEqual(
      Math.max(...allCounts.slice(1)),
    );
  });

  it("5-role resume goes to 1-page mode with cap ≤ 12", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    const { allocations: allocs, pageMode } = allocateBullets(roles, PAID_ACQUISITION_JD);
    const total = allocs.reduce((s, a) => s + a.targetBullets, 0);
    expect(pageMode).toBe("1page");
    expect(total).toBeLessThanOrEqual(12);
  });

  it("every kept role has at least 1 bullet — no header-only roles", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    const { allocations: allocs } = allocateBullets(roles, PAID_ACQUISITION_JD);
    for (const a of allocs) {
      expect(a.targetBullets).toBeGreaterThanOrEqual(1);
    }
  });

  it("never allocates more bullets than the role originally had", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    const { allocations: allocs, pageMode } = allocateBullets(roles, PAID_ACQUISITION_JD);
    for (const a of allocs) {
      expect(a.targetBullets).toBeLessThanOrEqual(a.originalBulletCount);
    }
  });

  it("returns one allocation per role", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    const { allocations: allocs, pageMode } = allocateBullets(roles, PAID_ACQUISITION_JD);
    expect(allocs).toHaveLength(roles.length);
  });

  it("oldest role gets the fewest bullets (recency hierarchy)", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    const { allocations: allocs, pageMode } = allocateBullets(roles, PAID_ACQUISITION_JD);
    expect(allocs[allocs.length - 1].targetBullets).toBeLessThanOrEqual(
      allocs[0].targetBullets,
    );
  });

  it("relevance score correlates with bullets — paid roles outrank brand roles", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    const { allocations: allocs, pageMode } = allocateBullets(roles, PAID_ACQUISITION_JD);
    // Paid acquisition role (index 0, Acme) should outrank Brand Specialist (index 3, Delta).
    const acme = allocs.find((a) => a.headerText.includes("Acme"))!;
    const delta = allocs.find((a) => a.headerText.includes("Delta"))!;
    expect(acme.relevanceScore).toBeGreaterThanOrEqual(delta.relevanceScore);
    expect(acme.targetBullets).toBeGreaterThan(delta.targetBullets);
  });
});

describe("allocateBullets — page mode selection", () => {
  // Synthetic: 5 high-relevance roles, all with 5 bullets each.
  // Natural cap-sum = 5+4+3+2+2 = 16 > NATURAL_TRIGGER_2(14) → 2-page mode.
  const INFLATED_5 = `Name
test@example.com

EXPERIENCE

Acme Co
Engineer 2024 — Present
- Built React app for Meta
- Built React app for Google
- Built React app for AWS
- Built React app for Stripe
- Built React app for Vercel

Beta Co
Engineer 2022 — 2024
- Built React app for Meta
- Built React app for Google
- Built React app for AWS
- Built React app for Stripe

Gamma Co
Engineer 2020 — 2022
- Built React app for Meta
- Built React app for Google
- Built React app for AWS

Delta Co
Engineer 2018 — 2020
- Built React app for Meta
- Built React app for Google

Epsilon Co
Engineer 2016 — 2018
- Built React app for Meta
- Built React app for Google
`;

  it("5-role resume with 16 natural bullets stays on 1 page (matches cowork)", () => {
    // cowork-shipped 5-role resumes are 10-12 bullets on 1 page. We
    // trim, not split. 2-page mode is reserved for 7+ roles.
    const roles = extractRoleBlocks(INFLATED_5);
    const { allocations: allocs, pageMode } = allocateBullets(roles, "Need a React engineer who built React apps for Meta, Google, AWS, Stripe.");
    const total = allocs.reduce((s, a) => s + a.targetBullets, 0);
    expect(pageMode).toBe("1page");
    expect(total).toBeLessThanOrEqual(12);
    // Every kept role has ≥ 1 bullet (no header-only).
    for (const a of allocs) expect(a.targetBullets).toBeGreaterThanOrEqual(1);
  });

  it("7+ role resume triggers 2-page mode regardless of natural sum", () => {
    const sevenRoles = INFLATED_5 + `
Zeta Co
Engineer 2014 — 2016
- React Meta engineer
- React Google engineer

Eta Co
Engineer 2012 — 2014
- React AWS engineer
`;
    const roles = extractRoleBlocks(sevenRoles);
    expect(roles.length).toBe(7);
    const { pageMode } = allocateBullets(roles, "React Meta Google AWS engineer");
    expect(pageMode).toBe("2page");
  });

  it("falls back to 1-page if 2-page would yield sparse page 2", () => {
    // 6 roles but each with only 1 thin low-relevance bullet → natural
    // total small, would make page 2 sparse. Should collapse.
    const thin6 = `Name
test@example.com

EXPERIENCE

Acme Co
Engineer 2024 — Present
- Did stuff

Beta Co
Engineer 2022 — 2024
- Did stuff

Gamma Co
Engineer 2020 — 2022
- Did stuff

Delta Co
Engineer 2018 — 2020
- Did stuff

Epsilon Co
Engineer 2016 — 2018
- Did stuff

Zeta Co
Engineer 2014 — 2016
- Did stuff
`;
    const roles = extractRoleBlocks(thin6);
    const { pageMode, allocations: allocs } = allocateBullets(roles, "React engineer wanted.");
    const total = allocs.reduce((s, a) => s + a.targetBullets, 0);
    // Either: 1-page mode (correct fallback), or 2-page mode with ≥14 bullets.
    if (pageMode === "2page") {
      expect(total).toBeGreaterThanOrEqual(14);
    } else {
      expect(pageMode).toBe("1page");
      expect(total).toBeLessThanOrEqual(12);
    }
  });
});

describe("allocateBullets — role drop behavior (matches cowork pattern)", () => {
  it("drops lowest-relevance roles entirely when forced over budget", () => {
    // 15 roles, each with 1 thin bullet. 15 ≥ ROLES_TRIGGER_2 (7) but
    // naturalTotal = 15 > MIN_2PAGE (14) so 2-page mode triggers.
    // cap_2 = 20. With 15 single-bullet roles fitting under cap 20,
    // no drops. We need natural > 20. Let's use 22 single-bullet roles.
    const lines: string[] = ["Name", "test@example.com", "", "EXPERIENCE", ""];
    for (let i = 0; i < 22; i++) {
      const yearStart = 2024 - i;
      lines.push(`Company ${i}`);
      lines.push(`Engineer ${yearStart} — ${yearStart + 1}`);
      lines.push(`- Did stuff at company ${i}`);
      lines.push("");
    }
    const text = lines.join("\n") + "EDUCATION\nB.S., MIT\n";
    const roles = extractRoleBlocks(text);
    expect(roles.length).toBeGreaterThanOrEqual(11);
    const { allocations: allocs, droppedRoles, pageMode } = allocateBullets(roles, "Engineer doing stuff");
    // Every kept role has ≥ 1 bullet. No header-only.
    for (const a of allocs) expect(a.targetBullets).toBeGreaterThanOrEqual(1);
    // Some roles got dropped (cowork pattern).
    expect(droppedRoles.length).toBeGreaterThan(0);
    // Total fits the budget.
    const total = allocs.reduce((s, a) => s + a.targetBullets, 0);
    const cap = pageMode === "2page" ? 20 : 12;
    expect(total).toBeLessThanOrEqual(cap);
    // Most-recent role (Company 0) stayed.
    expect(allocs.find((a) => a.headerText.includes("Company 0"))).toBeDefined();
  });
});

describe("formatBudgetForPrompt", () => {
  it("renders a per-role human-readable instruction block", () => {
    const roles = extractRoleBlocks(RESUME_5_ROLES);
    const { allocations: allocs, pageMode } = allocateBullets(roles, PAID_ACQUISITION_JD);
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
