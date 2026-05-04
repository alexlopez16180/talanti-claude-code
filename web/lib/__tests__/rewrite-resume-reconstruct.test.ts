// Reconstruction logic tests (no API calls — exercises only the splicing).
import { describe, expect, it } from "bun:test";
import { reconstructResume } from "../rewrite-resume";

const ORIGINAL = `ALEX LOPEZ
Paid Specialist

SKILLS
Meta Ads | Google Ads | Klaviyo

EXPERIENCE

Acme Corp Toronto, Canada
Senior Marketing Manager 2020 – 2024
• Original bullet 1.
• Original bullet 2.
• Original bullet 3.

Beta Inc Toronto, Canada
Demand Gen Manager 2018 – 2020
• Original beta bullet 1.
• Original beta bullet 2.`;

describe("reconstructResume", () => {
  it("replaces the SKILLS section content with skillsLine", () => {
    const out = reconstructResume({
      originalResume: ORIGINAL,
      bullets: [],
      skillsLine: "Google Ads | Meta Ads | LinkedIn Ads",
      drops: [],
    });
    expect(out).toContain("SKILLS\nGoogle Ads | Meta Ads | LinkedIn Ads");
    expect(out).not.toContain("Klaviyo");
  });

  it("replaces a role's bullets with rewrites that cite that role", () => {
    const out = reconstructResume({
      originalResume: ORIGINAL,
      bullets: [
        { text: "Rewritten Acme bullet A.", sourceLineRange: [11, 11], role: "Senior Marketing Manager 2020 – 2024" },
        { text: "Rewritten Acme bullet B.", sourceLineRange: [12, 12], role: "Senior Marketing Manager 2020 – 2024" },
      ],
      skillsLine: "Meta Ads | Google Ads | Klaviyo",
      drops: [],
    });
    expect(out).toContain("Rewritten Acme bullet A.");
    expect(out).toContain("Rewritten Acme bullet B.");
    expect(out).not.toContain("Original bullet 1.");
    // Beta role bullets stay.
    expect(out).toContain("Original beta bullet 1.");
  });

  it("keeps original role headers and contact info verbatim", () => {
    const out = reconstructResume({
      originalResume: ORIGINAL,
      bullets: [],
      skillsLine: "Meta Ads | Google Ads | Klaviyo",
      drops: [],
    });
    expect(out).toContain("ALEX LOPEZ");
    expect(out).toContain("Acme Corp Toronto, Canada");
    expect(out).toContain("Beta Inc Toronto, Canada");
  });
});
