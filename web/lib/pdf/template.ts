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

function joinContact(c: ResumeData["contact"]): string {
  const parts: string[] = [];
  if (c.location) parts.push(escape(c.location));
  if (c.phone) parts.push(escape(c.phone));
  if (c.email) parts.push(escape(c.email));
  if (c.links) {
    for (const l of c.links) {
      // Plain text links — ATS parsers don't always follow <a>, and the
      // human reader can paste-copy. Visual underline via CSS.
      parts.push(escape(l.url));
    }
  }
  return parts.join("  •  ");
}

function renderRole(role: ResumeData["experience"][number]): string {
  // Cowork shipping shape (2 lines, ATS-clean):
  //   Line 1: <Company> (Acquired by X)         <Location, right-aligned>
  //   Line 2: <Title, italic>                   <Dates, right-aligned>
  //
  // Visual hierarchy: company is the eye anchor (bold), title is italic
  // (regular weight). Dates and location right-align via flex on the
  // line. ATS parsers tokenize per line, so flex on a single line is
  // safe — Workday/Lever/Greenhouse extract left-then-right cleanly.
  const qualifier = role.companyQualifier
    ? ` <span class="role-qualifier">${escape(role.companyQualifier)}</span>`
    : "";
  const lineOne = `<div class="role-line role-line-1"><span class="role-company">${escape(role.company)}</span>${qualifier}<span class="role-location">${role.location ? escape(role.location) : ""}</span></div>`;
  const lineTwo = role.title || role.dates
    ? `<div class="role-line role-line-2"><span class="role-title">${escape(role.title)}</span><span class="role-dates">${escape(role.dates)}</span></div>`
    : "";
  const bullets = role.bullets.length
    ? `<ul class="bullets">\n${role.bullets
        .map((b) => `  <li>${escape(b)}</li>`)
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
  margin: 0 0 10pt 0;
  color: #000;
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
  margin: 12pt 0 5pt 0;
  padding-bottom: 3pt;
  border-bottom: 0.5pt solid #000;
}

.summary {
  margin: 0 0 4pt 0;
}

.role {
  margin: 0 0 10pt 0;
}

.role-line {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  font-size: 10.5pt;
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
  font-size: 10pt;
  white-space: nowrap;
  text-align: right;
}

.bullets {
  margin: 3pt 0 0 0;
  padding-left: 16pt;
}

.bullets li {
  margin: 0 0 1pt 0;
  padding: 0;
  line-height: 1.3;
}

.skills-line {
  margin: 0;
}

.edu, .proj, .cert {
  margin: 0 0 6pt 0;
}

.edu-line {
  font-size: 10.5pt;
}

.edu-school {
  font-weight: 700;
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
    const inner = data.education
      .map((e) => {
        // School bold + degree regular, with details (certificates)
        // appended after a pipe — cowork shipping format.
        const schoolThenDegree = e.school
          ? `<span class="edu-school">${escape(e.school)}</span>${e.degree ? `, ${escape(e.degree)}` : ""}`
          : escape(e.degree);
        const head = `<div class="edu-line">${schoolThenDegree}${e.details ? ` <span class="edu-details">| ${escape(e.details)}</span>` : ""}</div>`;
        const meta = e.dates ? `<div class="edu-meta">${escape(e.dates)}</div>` : "";
        return `<div class="edu">\n  ${head}\n  ${meta}\n</div>`;
      })
      .join("\n");
    // 2-page mode: stamp section-page2 to force a page break before
    // EDUCATION. ATS parsers honor source order regardless of CSS page
    // breaks, so this is purely visual cleanup.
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
${c.tagline ? `<div class="tagline">${escape(c.tagline)}</div>\n` : ""}<div class="contact">${joinContact(c)}</div>
${sections.join("\n")}
</body>
</html>`;
}
