// Template renders ATS-clean HTML.
//
// We don't render PDFs in tests (no Chromium in CI). Instead we assert
// structural properties of the HTML that determine ATS parser behavior:
// - Single column (no <table>, no flex sidebars)
// - Helvetica/Arial in font-family stack
// - Real • bullets inside <ul><li>
// - No emoji, no <img>, no <svg>
// - HTML escapes hostile input

import { describe, expect, it } from "bun:test";
import { renderResumeHtml } from "../pdf/template";
import type { ResumeData } from "../pdf/types";

const sample: ResumeData = {
  contact: {
    name: "Jane Doe",
    email: "jane@example.com",
    phone: "(555) 555-0100",
    location: "San Francisco, CA",
    links: [{ label: "linkedin.com/in/jane", url: "linkedin.com/in/jane" }],
  },
  summary: "Engineer with 8 years building data platforms.",
  experience: [
    {
      company: "Acme Corp",
      title: "Senior Engineer",
      dates: "Jan 2023 — Present",
      location: "San Francisco, CA",
      bullets: [
        "Cut deploy time from 12 to 6 weeks by replacing the legacy pipeline.",
        "Led a 4-engineer team to ship the first ML scoring service.",
      ],
    },
  ],
  skills: "TypeScript, Python, React, Postgres",
  education: [
    { school: "MIT", degree: "B.S. Computer Science", dates: "2014 — 2018" },
  ],
};

describe("renderResumeHtml", () => {
  it("uses Helvetica/Arial stack", () => {
    const html = renderResumeHtml(sample);
    expect(html).toContain("Arial, Helvetica");
  });

  it("emits @page Letter with 0.5in margins", () => {
    const html = renderResumeHtml(sample);
    expect(html).toContain("size: Letter");
    expect(html).toContain("0.5in");
  });

  it("uses real <ul><li> bullets with literal • glyph in text", () => {
    const html = renderResumeHtml(sample);
    expect(html).toContain("<ul class=\"bullets\">");
    // Bullet glyph must be in the text (not just CSS-rendered) so PDF
    // text extraction sees a real bullet boundary on each item.
    expect(html).toContain("<li>• Cut deploy time");
    expect(html).toContain("list-style: none");
  });

  it("contains no <table>, <img>, or <svg> (ATS-hostile)", () => {
    const html = renderResumeHtml(sample);
    expect(/<table/i.test(html)).toBe(false);
    expect(/<img/i.test(html)).toBe(false);
    expect(/<svg/i.test(html)).toBe(false);
  });

  it("escapes HTML in user input", () => {
    const evil: ResumeData = {
      contact: { name: "Evil <script>alert(1)</script>" },
      experience: [
        {
          company: "X & Y",
          title: 'Title"with"quotes',
          dates: "2020",
          bullets: ["Did <b>bold</b> things"],
        },
      ],
    };
    const html = renderResumeHtml(evil);
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("X &amp; Y");
    expect(html).toContain("&lt;b&gt;bold&lt;/b&gt;");
  });

  it("renders sections in ATS-optimal order: summary → skills → experience → education", () => {
    const html = renderResumeHtml(sample);
    const summaryIdx = html.indexOf("Engineer with 8 years");
    const skillsIdx = html.indexOf("TypeScript, Python");
    const expIdx = html.indexOf("Acme Corp");
    const eduIdx = html.indexOf("MIT");
    expect(summaryIdx).toBeGreaterThan(0);
    expect(skillsIdx).toBeGreaterThan(summaryIdx);
    expect(expIdx).toBeGreaterThan(skillsIdx);
    expect(eduIdx).toBeGreaterThan(expIdx);
  });

  it("renders role with company first (bold), title second (italic)", () => {
    const html = renderResumeHtml(sample);
    const companyIdx = html.indexOf("Acme Corp");
    const titleIdx = html.indexOf("Senior Engineer");
    // Company appears before title in source order (top role-line).
    expect(companyIdx).toBeLessThan(titleIdx);
    // Company is bold.
    expect(html).toContain('class="role-company"');
    expect(html).toContain(".role-company {\n  font-weight: 700");
    // Title is italic, regular weight.
    expect(html).toContain('class="role-title"');
    expect(html).toContain("font-style: italic");
  });

  it("renders role head as 2 lines with right-aligned location + dates (cowork format)", () => {
    const html = renderResumeHtml(sample);
    expect(html).toContain("role-line-1");
    expect(html).toContain("role-line-2");
    // Both lines use flex layout for left/right separation. The huge
    // X-gap from flex right-alignment keeps company/location and
    // title/date as separate text items in PDF text extraction.
    expect(html).toContain("display: flex");
    expect(html).toContain("justify-content: space-between");
    expect(html).toContain('class="role-location"');
    expect(html).toContain('class="role-dates"');
    // Verify source order: company, location, title, dates.
    // Search after the EXPERIENCE section header (location string also
    // appears in the contact block).
    const expStart = html.indexOf("Experience</div>");
    const companyIdx = html.indexOf("Acme Corp", expStart);
    const locationIdx = html.indexOf("San Francisco, CA", expStart);
    const titleIdx = html.indexOf("Senior Engineer", expStart);
    const dateIdx = html.indexOf("Jan 2023 — Present", expStart);
    expect(companyIdx).toBeLessThan(locationIdx);
    expect(locationIdx).toBeLessThan(titleIdx);
    expect(titleIdx).toBeLessThan(dateIdx);
  });

  it("normalizes 'Title, Subtitle' → 'Title — Subtitle' for parser-friendly output", () => {
    const data: ResumeData = {
      ...sample,
      experience: [
        {
          ...sample.experience[0]!,
          title: "Director, Demand Generation",
        },
      ],
    };
    const html = renderResumeHtml(data);
    // The "Director, Demand Generation" pattern gets normalized so
    // OpenResume's whitespace-split sees "Director" as a standalone word.
    expect(html).toContain("Director — Demand Generation");
    expect(html).not.toContain("Director, Demand Generation");
  });

  it("renders tagline below name when present", () => {
    const withTagline: ResumeData = {
      ...sample,
      contact: { ...sample.contact, tagline: "Senior Engineer | TypeScript, React" },
    };
    const html = renderResumeHtml(withTagline);
    expect(html).toContain('class="tagline"');
    expect(html).toContain("Senior Engineer | TypeScript, React");
    // Tagline sits between name and the contact-location/info block.
    // Search by visible text + class names (avoiding CSS hits).
    const bodyStart = html.indexOf("<body>");
    const nameIdx = html.indexOf("Jane Doe", bodyStart);
    const taglineIdx = html.indexOf("Senior Engineer | TypeScript", bodyStart);
    const contactIdx = html.indexOf("contact-location", bodyStart);
    expect(taglineIdx).toBeGreaterThan(nameIdx);
    expect(contactIdx).toBeGreaterThan(taglineIdx);
  });

  it("renders companyQualifier outside the bold company span", () => {
    const withQual: ResumeData = {
      ...sample,
      experience: [
        {
          ...sample.experience[0]!,
          company: "Roadmunk",
          companyQualifier: "(Acquired by Tempo)",
        },
      ],
    };
    const html = renderResumeHtml(withQual);
    expect(html).toContain('class="role-qualifier"');
    expect(html).toContain("(Acquired by Tempo)");
    // Qualifier appears after the bold company close span.
    const compEnd = html.indexOf("Roadmunk</span>");
    const qualStart = html.indexOf("(Acquired by Tempo)");
    expect(qualStart).toBeGreaterThan(compEnd);
  });

  it("renders education with school bolded, degree regular", () => {
    const html = renderResumeHtml(sample);
    expect(html).toContain('class="edu-school"');
    expect(html).toContain(".edu-school {\n  font-weight: 700");
    // School appears before degree in the rendered line.
    const schoolIdx = html.indexOf("MIT");
    const degreeIdx = html.indexOf("B.S. Computer Science");
    expect(schoolIdx).toBeLessThan(degreeIdx);
  });

  it("contact line uses U+2022 separator", () => {
    const html = renderResumeHtml(sample);
    expect(html).toContain("•");
  });

  it("omits empty optional sections cleanly", () => {
    const minimal: ResumeData = {
      contact: { name: "A B" },
      experience: [],
    };
    const html = renderResumeHtml(minimal);
    expect(html).not.toContain("Summary");
    expect(html).not.toContain("Skills");
    expect(html).not.toContain("Education");
    expect(html).toContain("A B");
  });
});
