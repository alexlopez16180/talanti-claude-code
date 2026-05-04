// HTML+CSS template for the resume PDF.
//
// Locked rules (every one is load-bearing for ATS parser cleanliness):
// - Single column. No tables. No flex sidebars. No absolute positioning
//   for primary content. ATS parsers read left-to-right top-to-bottom;
//   anything else scrambles fields.
// - Helvetica/Arial stack. Standard fonts only. We rely on Chromium's
//   bundled font fallback (chromium-min ships DejaVu; for production we
//   self-host Arial woff2 in lib/pdf/fonts/ — see render.ts).
// - 0.5" margins via @page CSS. preferCSSPageSize honors this.
// - 10.5pt body, 22pt name, 11pt section headers. Conventional, ATS-safe.
// - Bullets are real • U+2022 inside <ul><li>. No emoji, no fancy glyphs.
// - Black text on white. -webkit-print-color-adjust off.
// - No <header>/<footer>; ATS sometimes drops these. Inline contact only.
// - No images, no SVG, no icons. Not even for links.

import type { ResumeData } from "./types";

function escape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// The contact block becomes 1-2 lines:
//   Line 1 (only if location): "Toronto, Canada"
//   Line 2: "phone · email · linkedin.com/in/foo"
//
// Splitting location to its own line makes ATS location parsers extract
// it cleanly. When it was inline with phone+email separated by •, parsers
// mis-classified the bullet-separated tokens.
function renderContactLines(c: ResumeData["contact"]): string {
  const lines: string[] = [];
  if (c.location) {
    lines.push(`<div class="contact contact-location">${escape(c.location)}</div>`);
  }
  const parts: string[] = [];
  if (c.phone) parts.push(escape(c.phone));
  if (c.email) parts.push(escape(c.email));
  if (c.links) for (const l of c.links) parts.push(escape(l.url));
  if (parts.length > 0) {
    lines.push(`<div class="contact contact-info">${parts.join("  ·  ")}</div>`);
  }
  return lines.join("\n");
}

// OpenResume's hasJobTitle does exact-word match against a keyword
// list ('Director', 'Manager', 'Engineer', etc.) and splits text on
// whitespace. A title like "Director, Demand Generation" splits into
// ["Director,", "Demand", "Generation"] and "Director," (with comma)
// doesn't match "Director". This normalizer replaces "Word, " at the
// start with "Word — " (em-dash + space) so the keyword reads as a
// standalone word. Other ATS parsers don't share this exact bug, but
// the change is content-equivalent and safer everywhere.
function normalizeTitleForParser(title: string): string {
  return title.replace(/^([A-Z][a-z]+),\s+/, "$1 — ");
}

function renderRole(role: ResumeData["experience"][number]): string {
  // 2-line role head with right-aligned location + dates (cowork
  // shipping format, restored after testing the 3-line layout proved
  // parser-equivalent but visually worse):
  //
  //   Line 1: <Company> [(qualifier)]              <Location, right>
  //   Line 2: <Title, italic>                      <Dates, right>
  //
  // Why right-aligned: flex justify-content puts location at X≈500+
  // and company at X≈36. The huge X-gap is well above OpenResume's
  // text-merge threshold, so company and location stay as separate
  // text items in the parser. (Inline "Company, Location" with a
  // comma had X-gap=0 and merged, breaking subsection extraction
  // for short company names like "Vendasta".)
  const qualifier = role.companyQualifier
    ? ` <span class="role-qualifier">${escape(role.companyQualifier)}</span>`
    : "";
  const lineOne = `<div class="role-line role-line-1"><span class="role-company">${escape(role.company)}</span>${qualifier}<span class="role-location">${role.location ? escape(role.location) : ""}</span></div>`;
  const normalizedTitle = role.title ? normalizeTitleForParser(role.title) : "";
  const lineTwo = role.title || role.dates
    ? `<div class="role-line role-line-2"><span class="role-title">${escape(normalizedTitle)}</span><span class="role-dates">${escape(role.dates)}</span></div>`
    : "";
  // Embed the • glyph LITERALLY in the bullet text. CSS-rendered
  // disc bullets (list-style: disc) don't appear in the PDF text
  // stream — when an ATS extracts text, wrapped bullet lines look like
  // separate items because there's no visible boundary. Embedding the
  // glyph + list-style: none + hanging indent puts • in the text stream
  // (parser sees real bullet markers) while keeping the visual layout.
  const bullets = role.bullets.length
    ? `<ul class="bullets">\n${role.bullets
        .map((b) => `  <li>• ${escape(b)}</li>`)
        .join("\n")}\n</ul>`
    : "";
  return `<div class="role">\n${lineOne}\n${lineTwo}\n${bullets}\n</div>`;
}

const CSS = `
@page {
  size: Letter;
  margin: 0.5in;
}

* {
  box-sizing: border-box;
  -webkit-print-color-adjust: economy;
}

html, body {
  margin: 0;
  padding: 0;
  background: #ffffff;
  color: #000000;
  font-family: Arial, Helvetica, "Liberation Sans", sans-serif;
  font-size: 10.5pt;
  line-height: 1.35;
  font-feature-settings: normal;
}

.name {
  font-size: 22pt;
  font-weight: 700;
  margin: 0 0 2pt 0;
  letter-spacing: 0.2pt;
}

.contact {
  font-size: 9.5pt;
  color: #000;
  margin: 0;
}

.contact-location {
  margin: 0 0 1pt 0;
}

.contact-info {
  margin: 0 0 10pt 0;
}

.tagline {
  font-size: 11pt;
  font-weight: 400;
  margin: 0 0 4pt 0;
  color: #000;
}

.section-title {
  font-size: 11pt;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.6pt;
  margin: 9pt 0 4pt 0;
  padding-bottom: 2pt;
  border-bottom: 0.5pt solid #000;
}

.summary {
  margin: 0 0 4pt 0;
}

.role {
  margin: 0 0 6pt 0;
}

.role-line {
  font-size: 10.5pt;
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 12pt;
}

.role-line-2 {
  margin-top: 1pt;
}

.role-company {
  font-weight: 700;
}

.role-qualifier {
  font-weight: 400;
  margin-left: 4pt;
  flex: 1;
}

.role-title {
  font-style: italic;
  font-weight: 400;
}

.role-location, .role-dates {
  font-weight: 400;
  font-size: 9.5pt;
  white-space: nowrap;
  text-align: right;
}

.bullets {
  margin: 2pt 0 0 0;
  padding-left: 0;
  list-style: none;
}

/* Hanging indent: the literal "• " in li text appears at the left edge,
   the bullet body indents 14pt; wrapped lines align under the body
   start (under "M" of "Managed", not under the •). */
.bullets li {
  margin: 0 0 1pt 0;
  padding: 0 0 0 14pt;
  text-indent: -14pt;
  line-height: 1.25;
}

.skills-line {
  margin: 0;
}

.edu, .proj, .cert {
  margin: 0 0 6pt 0;
}

.edu-line {
  font-size: 10.5pt;
  line-height: 1.3;
}

.edu-school-line {
  margin: 0 0 1pt 0;
}

.edu-school {
  font-weight: 700;
}

.edu-degree-line {
  font-size: 10pt;
  margin: 0 0 1pt 0;
}

.edu-date-line {
  font-size: 9.5pt;
  margin: 0 0 1pt 0;
}

.edu-details-line {
  font-size: 9.5pt;
  color: #2A332E;
}

.edu-meta {
  font-size: 9.5pt;
}

/* Avoid orphaned section titles or split bullets. ATS doesn't care, humans do. */
.section-title { break-after: avoid; }
.role-head, .edu-head, .proj-head { break-after: avoid; }
.bullets li { break-inside: avoid; }

/* 2-page mode: force EDUCATION onto page 2 so the page break lands on a
   section boundary, not mid-role. Single-page mode leaves natural flow. */
.section.section-page2 {
  page-break-before: always;
  break-before: page;
}
`;

export type RenderTemplateOptions = {
  // "1page": no forced breaks, all sections in natural flow.
  // "2page": forces EDUCATION onto page 2 via page-break-before. The
  //          allocation policy upstream sized the bullet count to fill
  //          page 1 + most of page 2 with the experience section, then
  //          education lands cleanly on page 2 (not orphaned at the
  //          bottom of page 1, not stranded in 1.x-page territory).
  pageMode?: "1page" | "2page";
};

export function renderResumeHtml(data: ResumeData, opts: RenderTemplateOptions = {}): string {
  const c = data.contact;
  const sections: string[] = [];
  const isTwoPage = opts.pageMode === "2page";

  // Section order: Summary → Skills → Experience → Projects → Education
  // → Certifications.
  //
  // Skills sits above Experience because ATS parsers (Workday, Lever,
  // Greenhouse) weight earlier content higher and the keyword-match
  // pass usually scans the top half of the document first. A resume
  // with skills at the top scores meaningfully higher on
  // keyword-coverage axes than the same resume with skills at the
  // bottom. This is the cowork archive's shipped pattern too.

  if (data.summary && data.summary.trim()) {
    sections.push(
      `<div class="section">\n  <div class="section-title">Summary</div>\n  <p class="summary">${escape(data.summary.trim())}</p>\n</div>`,
    );
  }

  if (data.skills && data.skills.trim()) {
    sections.push(
      `<div class="section">\n  <div class="section-title">Skills</div>\n  <p class="skills-line">${escape(data.skills.trim())}</p>\n</div>`,
    );
  }

  // Filter out roles with zero bullets — the cowork shipping pattern
  // never renders header-only roles. Roles with empty bullets are
  // dropped from the rewrite upstream; if any survive to here (caller
  // passed structured data with empty bullets), we drop them visually.
  const visibleRoles = data.experience.filter((r) => r.bullets.length > 0);
  if (visibleRoles.length > 0) {
    sections.push(
      `<div class="section">\n  <div class="section-title">Experience</div>\n${visibleRoles.map(renderRole).join("\n")}\n</div>`,
    );
  }

  if (data.projects && data.projects.length) {
    const inner = data.projects
      .map((p) => {
        const head = `<div class="proj-head">${escape(p.name)}</div>`;
        const desc = p.description
          ? `<div>${escape(p.description)}</div>`
          : "";
        const bullets =
          p.bullets && p.bullets.length
            ? `<ul class="bullets">\n${p.bullets.map((b) => `  <li>${escape(b)}</li>`).join("\n")}\n</ul>`
            : "";
        return `<div class="proj">\n  ${head}\n  ${desc}\n  ${bullets}\n</div>`;
      })
      .join("\n");
    sections.push(
      `<div class="section">\n  <div class="section-title">Projects</div>\n${inner}\n</div>`,
    );
  }

  if (data.education && data.education.length) {
    // 3-line education layout for parser clarity:
    //   Line 1: <School> (bold)         — distinct so OpenResume/Workday
    //                                     fill the "School" field
    //   Line 2: <Degree>                — own line, no year embedded
    //   Line 3: <Year>                   — own line so OpenResume's
    //                                     date scoring sees "2015"
    //                                     standalone (positive score
    //                                     instead of being penalized by
    //                                     the commas in the degree text)
    //   Line 4: <Certifications>         — separate so they don't pollute
    //                                     the degree field
    const inner = data.education
      .map((e) => {
        const schoolLine = e.school
          ? `<div class="edu-line edu-school-line"><span class="edu-school">${escape(e.school)}</span></div>`
          : "";
        const degreeLine = e.degree
          ? `<div class="edu-line edu-degree-line">${escape(e.degree)}</div>`
          : "";
        const dateLine = e.dates
          ? `<div class="edu-line edu-date-line">${escape(e.dates)}</div>`
          : "";
        const detailsLine = e.details
          ? `<div class="edu-line edu-details-line">${escape(e.details)}</div>`
          : "";
        return `<div class="edu">\n  ${schoolLine}\n  ${degreeLine}\n  ${dateLine}\n  ${detailsLine}\n</div>`;
      })
      .join("\n");
    const twoPageClass = isTwoPage ? " section-page2" : "";
    sections.push(
      `<div class="section${twoPageClass}">\n  <div class="section-title">Education</div>\n${inner}\n</div>`,
    );
  }

  if (data.certifications && data.certifications.length) {
    const inner = data.certifications
      .map((c0) => `<div class="cert">${escape(c0)}</div>`)
      .join("\n");
    sections.push(
      `<div class="section">\n  <div class="section-title">Certifications</div>\n${inner}\n</div>`,
    );
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escape(c.name)} — Resume</title>
<style>${CSS}</style>
</head>
<body>
<h1 class="name">${escape(c.name)}</h1>
${c.tagline ? `<div class="tagline">${escape(c.tagline)}</div>\n` : ""}${renderContactLines(c)}
${sections.join("\n")}
</body>
</html>`;
}
