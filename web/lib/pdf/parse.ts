// Best-effort plain-text resume → ResumeData parser.
//
// The whole-resume rewrite emits a `reconstructed` text blob that mirrors
// the user's pasted resume with bullets swapped in. This parser turns
// that blob into ResumeData so the PDF renderer can lay it out properly.
//
// Scope is intentionally narrow:
// - First non-empty line is the name.
// - Next 1-2 lines before the first SECTION header are contact info.
// - Section headers are ALL-CAPS lines OR title-case lines that match a
//   known set (Experience, Education, Skills, Projects, Summary,
//   Certifications). Match is case-insensitive, allows trailing punctuation.
// - Inside Experience / Education / Projects: a non-bullet, non-empty line
//   starts a new entry. The next line is treated as date/meta. Subsequent
//   bullet-prefixed lines (-, •, *) are bullets.
// - Inside Skills: everything between header and next section is one
//   collapsed line (newlines → ", ").
//
// When the input shape doesn't match, we still produce *something* — the
// API route's contract is "best-effort, never throw on weird shapes."
// The caller can always pass structured ResumeData directly to skip this.

import type {
  ResumeContact,
  ResumeData,
  ResumeEducation,
  ResumeRole,
} from "./types";

const SECTION_KEYS: Record<string, string> = {
  summary: "summary",
  profile: "summary",
  about: "summary",
  experience: "experience",
  "work experience": "experience",
  "professional experience": "experience",
  employment: "experience",
  education: "education",
  "education & certifications": "education",
  "education and certifications": "education",
  skills: "skills",
  "technical skills": "skills",
  "core competencies": "skills",
  "skills & abilities": "skills",
  projects: "projects",
  "selected projects": "projects",
  certifications: "certifications",
  certificates: "certifications",
};

const BULLET_PREFIX_RE = /^\s*([-•*·▪◦]|\d+[.)])\s+/;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE =
  /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\d{2,4})[\s.-]?\d{3,4}[\s.-]?\d{3,4}/;
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s,•·|]+|\b[a-z0-9-]+\.(?:com|io|dev|me|net|org|co|ai|app)\/[^\s,•·|]*/i;

function isSectionHeader(line: string): string | null {
  const trimmed = line.trim().replace(/[:.\s]+$/, "");
  if (!trimmed || trimmed.length > 50) return null;
  const lower = trimmed.toLowerCase();
  // Direct match in the known set (case-insensitive).
  if (SECTION_KEYS[lower] && trimmed.split(/\s+/).length <= 6) {
    return SECTION_KEYS[lower];
  }
  // ALL CAPS variant. We accept letters, spaces, &, /, -, and require
  // the line is short (under 50 chars). Even if the lowercased form
  // isn't in SECTION_KEYS, we try a normalized lookup that handles
  // "EDUCATION & CERTIFICATIONS" → "education and certifications" etc.
  if (
    trimmed.length >= 3 &&
    trimmed === trimmed.toUpperCase() &&
    /[A-Z]/.test(trimmed) &&
    /^[A-Z\s&/-]+$/.test(trimmed)
  ) {
    if (SECTION_KEYS[lower]) return SECTION_KEYS[lower];
    const normalized = lower.replace(/\s*&\s*/g, " and ").replace(/\s+/g, " ").trim();
    if (SECTION_KEYS[normalized]) return SECTION_KEYS[normalized];
    // Fall back to the leading word — "EXPERIENCE & ACHIEVEMENTS" → experience.
    const first = lower.split(/\s+/)[0]!;
    if (SECTION_KEYS[first]) return SECTION_KEYS[first];
  }
  return null;
}

function isLocationShape(tok: string): boolean {
  if (/\d/.test(tok)) return false;
  if (tok.length >= 35) return false;
  if (/&|\sand\s/i.test(tok)) return false;
  const parts = tok.split(",").map((p) => p.trim());
  return (
    parts.length === 2 &&
    parts[0]!.length > 0 &&
    parts[1]!.length > 0 &&
    parts[1]!.length <= 20
  );
}

function parseContact(lines: string[]): ResumeContact {
  const out: ResumeContact = { name: "" };
  if (!lines.length) return out;
  out.name = lines[0]!.trim();

  const links: { label: string; url: string }[] = [];

  // The line directly under the name is often a tagline like
  // "Paid Social & Search Specialist | Meta Ads, Google Ads".
  // Detect it before the contact-line tokenizer eats the keywords.
  let taglineConsumed = false;
  if (lines.length >= 2) {
    const second = lines[1]!.trim();
    const hasContact =
      EMAIL_RE.test(second) ||
      PHONE_RE.test(second) ||
      URL_RE.test(second);
    // A tagline is a short-to-medium line with no contact info and no
    // typical location shape. It often contains "|" or "&" which
    // taglines use for keyword stuffing.
    if (
      !hasContact &&
      !isLocationShape(second) &&
      second.length > 0 &&
      second.length <= 120
    ) {
      out.tagline = second;
      taglineConsumed = true;
    }
  }

  const tokens: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (taglineConsumed && i === 1) continue;
    for (const t of lines[i]!.split(/\s+[·•|]\s+|\s{2,}/)) {
      const tt = t.trim();
      if (tt) tokens.push(tt);
    }
  }
  for (const tok of tokens) {
    const email = tok.match(EMAIL_RE)?.[0];
    if (email && !out.email) {
      out.email = email;
      continue;
    }
    const phone = tok.match(PHONE_RE)?.[0];
    if (phone && !out.phone && !email) {
      out.phone = phone;
      continue;
    }
    if (URL_RE.test(tok)) {
      const url = tok.match(URL_RE)?.[0];
      if (url) links.push({ label: url, url });
      continue;
    }
    if (!out.location && isLocationShape(tok)) {
      out.location = tok;
    }
  }
  if (links.length) out.links = links;
  return out;
}

function splitRoleHeader(line: string): { title: string; company: string } {
  // Common shapes:
  //   "Senior Engineer, Acme Corp"
  //   "Senior Engineer — Acme Corp"
  //   "Senior Engineer at Acme Corp"
  //   "Acme Corp — Senior Engineer"   (company first; we won't try to disambiguate)
  // We split on the first separator and take the more specific shape: title
  // is what comes before for "Title, Company"; if " at " we use that.
  const atMatch = line.match(/^(.+?)\s+at\s+(.+)$/i);
  if (atMatch) return { title: atMatch[1]!.trim(), company: atMatch[2]!.trim() };
  const seps = [",", " — ", " – ", " - ", "|", "·"];
  for (const sep of seps) {
    const idx = line.indexOf(sep);
    if (idx > 0) {
      return {
        title: line.slice(0, idx).trim(),
        company: line.slice(idx + sep.length).trim(),
      };
    }
  }
  // No separator: treat whole line as title.
  return { title: line.trim(), company: "" };
}

// Detect a date range. Both numeric (03/2021 – 02/2026) and word
// (Mar 2021 – Present) shapes count.
const DATE_RANGE_RE =
  /(\b(?:\d{1,2}\/\d{4}|\d{4})|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{4})\s*(?:[–\-—]|to|–)\s*(\b(?:\d{1,2}\/\d{4}|\d{4}|present|current)|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{4})/i;

function looksLikeDateLine(line: string): boolean {
  return (
    DATE_RANGE_RE.test(line) ||
    /\b(19|20)\d{2}\b/.test(line) ||
    /\bpresent\b/i.test(line)
  );
}

// Split a meta line that contains both a date range and a title prefix.
// Cowork shape: "Head of Marketing, Principal 03/2021 – 02/2026"
// Common shape: "Mar 2023 — Present · San Francisco, CA"
function splitMetaLine(meta: string): { dates: string; titleFromMeta: string; location?: string } {
  const m = meta.match(DATE_RANGE_RE);
  if (m && m.index !== undefined) {
    const before = meta.slice(0, m.index).trim().replace(/[,;]\s*$/, "");
    const dates = m[0]!.trim();
    const after = meta.slice(m.index + m[0]!.length).trim().replace(/^[,·•|\s]+/, "");
    return {
      dates,
      titleFromMeta: before,
      location: after || undefined,
    };
  }
  // No date range — split by bullet/pipe separator.
  const parts = meta.split(/\s+•\s+|\s+·\s+|\s+\|\s+/);
  return { dates: parts[0]!.trim(), titleFromMeta: "", location: parts[1]?.trim() };
}

// Single-token "remote" indicators that real resumes use as a location.
const REMOTE_LOCATION_RE = /\s+(Remote|Onsite|Hybrid|Worldwide|Anywhere)\s*$/i;

// Strip a trailing location off a string. Returns the stripped string +
// the location if found, else the original string + undefined.
function stripTrailingLocation(s: string): { rest: string; location?: string } {
  // Single-word: "Vendasta Remote" → ("Vendasta", "Remote").
  const remoteMatch = s.match(REMOTE_LOCATION_RE);
  if (remoteMatch) {
    return {
      rest: s.slice(0, remoteMatch.index!).trim(),
      location: remoteMatch[1]!.trim(),
    };
  }
  // Two-token "City, Country": "Acme Corp. Toronto, Canada".
  const cityMatch = s.match(/^(.+?)\s+([A-Z][A-Za-z.]+,?\s*[A-Z][A-Za-z.]+)\s*$/);
  if (cityMatch && cityMatch[2]!.length <= 30 && isLocationShape(cityMatch[2]!)) {
    return { rest: cityMatch[1]!.trim(), location: cityMatch[2]!.trim() };
  }
  return { rest: s };
}

// Pull off a trailing "(Acquired by X)" / "(formerly Y)" qualifier so
// the rendered company stays bold and the qualifier renders un-bold.
function stripCompanyQualifier(company: string): { company: string; qualifier?: string } {
  const m = company.match(/^(.+?)\s+(\([^)]+\))\s*$/);
  if (m) return { company: m[1]!.trim(), qualifier: m[2]!.trim() };
  return { company };
}

// Split a header line that may be "Title, Company" OR "Company Location".
function splitHeaderLine(
  line: string,
  hasTitleInMeta: boolean,
): { title: string; company: string; location?: string; companyQualifier?: string } {
  if (hasTitleInMeta) {
    // Header is the company line — strip a trailing location (single
    // word like "Remote" or two-word "City, Country").
    const stripped = stripTrailingLocation(line);
    const cq = stripCompanyQualifier(stripped.rest);
    return {
      company: cq.company,
      ...(cq.qualifier ? { companyQualifier: cq.qualifier } : {}),
      title: "",
      ...(stripped.location ? { location: stripped.location } : {}),
    };
  }

  // No title-in-meta hint. Try the Media-Experts smushed shape first:
  //   "Company, More Company [, Inc.|LLC|Ltd] Title (qualifier) Location"
  // where there's a parenthetical qualifier and a trailing location.
  // Group 1 absorbs any trailing corporate suffix ("Inc.", "LLC", "Ltd.")
  // so titles don't get prefixed with "Inc.".
  const smushed = line.match(
    /^(.+?,\s*[^,(]+?(?:\s+(?:Inc|LLC|Ltd|Corp|Co|Group|Holdings|Partners)\.?)?)\s+([A-Z][^()]+?)\s+(\([^)]+\))\s+([A-Z][A-Za-z.]+,\s*[A-Z][A-Za-z.]+)\s*$/,
  );
  if (smushed && isLocationShape(smushed[4]!)) {
    return {
      company: smushed[1]!.trim(),
      title: `${smushed[2]!.trim()} ${smushed[3]!.trim()}`,
      location: smushed[4]!.trim(),
    };
  }

  const atMatch = line.match(/^(.+?)\s+at\s+(.+)$/i);
  if (atMatch) return { title: atMatch[1]!.trim(), company: atMatch[2]!.trim() };

  for (const sep of [",", " — ", " – ", " - ", "|", "·"]) {
    const idx = line.indexOf(sep);
    if (idx > 0) {
      const rawCompany = line.slice(idx + sep.length).trim();
      const stripped = stripTrailingLocation(rawCompany);
      const cq = stripCompanyQualifier(stripped.rest);
      return {
        title: line.slice(0, idx).trim(),
        company: cq.company,
        ...(cq.qualifier ? { companyQualifier: cq.qualifier } : {}),
        ...(stripped.location ? { location: stripped.location } : {}),
      };
    }
  }
  return { title: line.trim(), company: "" };
}

function parseExperience(lines: string[]): ResumeRole[] {
  const roles: ResumeRole[] = [];
  let cur: ResumeRole | null = null;
  let pendingHeader: string | null = null;

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;

    if (BULLET_PREFIX_RE.test(line)) {
      const text = line.replace(BULLET_PREFIX_RE, "").trim();
      if (cur) cur.bullets.push(text);
      else {
        cur = { company: "", title: "", dates: "", bullets: [text] };
        roles.push(cur);
      }
      continue;
    }

    if (pendingHeader && looksLikeDateLine(line)) {
      const meta = splitMetaLine(line);
      const head = splitHeaderLine(pendingHeader, !!meta.titleFromMeta);
      pendingHeader = null;
      const title = meta.titleFromMeta || head.title;
      const company = head.company || head.title;
      const location = meta.location || head.location;
      cur = {
        company,
        ...(head.companyQualifier ? { companyQualifier: head.companyQualifier } : {}),
        title,
        dates: normalizeDateRange(meta.dates),
        ...(location ? { location } : {}),
        bullets: [],
      };
      roles.push(cur);
      continue;
    }

    if (pendingHeader) {
      const head = splitHeaderLine(pendingHeader, false);
      cur = {
        company: head.company,
        ...(head.companyQualifier ? { companyQualifier: head.companyQualifier } : {}),
        title: head.title,
        dates: "",
        ...(head.location ? { location: head.location } : {}),
        bullets: [],
      };
      roles.push(cur);
    }

    pendingHeader = line.trim();
  }

  if (pendingHeader) {
    const head = splitHeaderLine(pendingHeader, false);
    roles.push({
      company: head.company,
      ...(head.companyQualifier ? { companyQualifier: head.companyQualifier } : {}),
      title: head.title,
      dates: "",
      ...(head.location ? { location: head.location } : {}),
      bullets: [],
    });
  }

  // Defensive bullet recovery: if a role has zero bullets but the
  // upstream reconstruction stripped glyphs, sentences may have been
  // pushed into the next role's header. Hard to detect generally, so
  // limit the scope: if the LAST role's "title" looks like a sentence
  // (>80 chars, ends in period), recover it as a bullet on the previous role.
  for (let r = 1; r < roles.length; r++) {
    const role = roles[r]!;
    if (
      role.bullets.length === 0 &&
      !role.dates &&
      role.title.length > 80 &&
      /\.\s*$/.test(role.title)
    ) {
      const prev = roles[r - 1]!;
      prev.bullets.push(role.title);
      roles.splice(r, 1);
      r--;
    }
  }

  return roles;
}

// Normalize "MM/YYYY – MM/YYYY" to "Mon YYYY – Mon YYYY". Reads more
// like a resume than a database printout, and matches cowork's shipping
// format. Leaves already-readable formats alone.
const MONTHS_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
function normalizeDateRange(dates: string): string {
  return dates.replace(/\b(\d{1,2})\/(\d{4})\b/g, (_, m, y) => {
    const idx = Math.max(1, Math.min(12, parseInt(m, 10))) - 1;
    return `${MONTHS_SHORT[idx]} ${y}`;
  });
}

// Education-shaped lines look like "B.S. ... , University ..." or
// "Degree, School (qualifier) | cert1, cert2". They're short, contain
// degree-y or school-y vocabulary, and don't contain bullet-style
// run-on prose. This guard keeps us from absorbing trailing experience
// content if upstream reconstruction misbehaves.
const DEGREE_HINT_RE =
  /\b(b\.?s\.?|b\.?a\.?|m\.?s\.?|m\.?a\.?|m\.?b\.?a\.?|ph\.?d\.?|bachelor|master|doctor|associate|diploma|certificate|university|college|institute|school)\b/i;

function looksLikeEducationLine(line: string): boolean {
  // Reject obvious experience prose: sentences with verbs like
  // "managed/built/grew" plus a period mid-line, or anything over ~150
  // chars (degrees are short).
  if (line.length > 200) return false;
  if (/[.;]\s+[A-Z][a-z]/.test(line) && !DEGREE_HINT_RE.test(line)) return false;
  // Accept if it has a degree/school hint OR is short enough to be a
  // certificate line.
  return DEGREE_HINT_RE.test(line) || line.length < 80;
}

function parseEducation(lines: string[]): ResumeEducation[] {
  const out: ResumeEducation[] = [];
  let cur: ResumeEducation | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (BULLET_PREFIX_RE.test(line)) {
      if (cur)
        cur.details =
          (cur.details ? `${cur.details}; ` : "") +
          line.replace(BULLET_PREFIX_RE, "").trim();
      continue;
    }
    // Stop absorbing if the line doesn't look like education content —
    // upstream reconstruction can leave orphan experience prose at the
    // bottom; that should not become education.details.
    if (!looksLikeEducationLine(line)) {
      cur = null;
      continue;
    }
    if (!cur) {
      // Education line shapes we support, in order of preference:
      //   "School (qualifier), Degree, Discipline, Year | certs"  ← preferred
      //   "School, Degree, Year | certs"
      //   "Degree, School | certs"                                  ← legacy
      //
      // Strategy:
      //   1. Split off the part after `|` as `details` (certifications).
      //   2. Find a 4-digit year (19xx/20xx) anywhere in the head;
      //      pull it out as `dates`.
      //   3. Of what's left, identify which segment is the school
      //      (contains "university"/"college"/"institute" or matches
      //      standalone-school keywords) and which is the degree
      //      (contains "bachelor"/"master"/"B.A."/"B.S." etc.).
      //      Default to school-first when unambiguous.
      let head = line;
      let details: string | undefined;
      const pipeIdx = line.search(/\s*\|\s*/);
      if (pipeIdx > 0) {
        head = line.slice(0, pipeIdx).trim();
        details = line.slice(pipeIdx).replace(/^\s*\|\s*/, "").trim() || undefined;
      }

      // Pull the year out.
      let dates: string | undefined;
      const yearMatch = head.match(/\b(19|20)\d{2}\b/);
      if (yearMatch) {
        dates = yearMatch[0];
        // Remove the year + any surrounding "," from head.
        head = head
          .replace(new RegExp(`,?\\s*${yearMatch[0]}\\s*,?`), ", ")
          .replace(/,\s*,/g, ",")
          .replace(/,\s*$/, "")
          .trim();
      }

      // Heuristic-split degree from school. We look for known school
      // keywords in each comma-separated segment; the segment with a
      // school keyword is the school. Everything else becomes degree.
      const schoolKeywords =
        /\b(university|college|institute|school|polytechnic|academy)\b/i;
      const degreeKeywords =
        /\b(b\.?s\.?|b\.?a\.?|b\.?comm?\.?|m\.?s\.?|m\.?a\.?|m\.?b\.?a\.?|ph\.?d\.?|bachelor|master|doctor|associate|diploma|certificate)\b/i;

      const segments = head.split(/\s*,\s*/).filter(Boolean);
      let school = "";
      let degree = "";
      const unclassified: string[] = [];
      for (const seg of segments) {
        if (!school && schoolKeywords.test(seg)) {
          school = seg;
        } else if (!degree && degreeKeywords.test(seg)) {
          degree = seg;
        } else {
          unclassified.push(seg);
        }
      }
      // Append unclassified segments to degree (specialty/discipline like
      // "Marketing" after "Bachelor of Commerce"). If no degree found
      // but we have unclassified, treat them as degree.
      if (degree && unclassified.length > 0) {
        degree = [degree, ...unclassified].join(", ");
      } else if (!degree && unclassified.length > 0) {
        degree = unclassified.join(", ");
      }
      // School fallback: when no school keyword matches (acronyms like
      // "MIT", "UCLA"), use the first unclassified segment as school
      // and treat the rest as degree.
      if (!school && segments.length >= 2 && degree) {
        // Pull the first segment that's NOT the degree into school.
        for (const seg of segments) {
          if (seg !== degree.split(",")[0]?.trim() && !degreeKeywords.test(seg)) {
            school = seg;
            break;
          }
        }
      }
      if (!school && !degree && segments.length >= 1) {
        school = segments[0]!;
        if (segments.length > 1) degree = segments.slice(1).join(", ");
      }

      cur = {
        school: school || head, // fallback to full head if heuristic fails
        degree,
        ...(dates ? { dates } : {}),
        ...(details ? { details } : {}),
      };
      out.push(cur);
      continue;
    }
    if (/\b(19|20)\d{2}\b/.test(line) && line.length < 60) {
      cur.dates = line;
      cur = null;
    } else {
      cur.details = (cur.details ? `${cur.details}; ` : "") + line;
    }
  }
  return out;
}

export function parseResumeText(text: string): ResumeData {
  const allLines = text.split(/\r?\n/);

  // Pass 1: split into sections by header lines.
  const sections: { name: string | null; lines: string[] }[] = [
    { name: null, lines: [] }, // pre-header (contact)
  ];
  for (const line of allLines) {
    const sec = isSectionHeader(line);
    if (sec) {
      sections.push({ name: sec, lines: [] });
    } else {
      sections[sections.length - 1]!.lines.push(line);
    }
  }

  // Pass 2: parse each section.
  const headerSection = sections[0]!.lines.filter((l) => l.trim());
  const contact = parseContact(headerSection);

  const data: ResumeData = {
    contact,
    experience: [],
  };

  for (const s of sections.slice(1)) {
    const body = s.lines;
    if (s.name === "summary") {
      data.summary = body.map((l) => l.trim()).filter(Boolean).join(" ");
    } else if (s.name === "experience") {
      data.experience = parseExperience(body);
    } else if (s.name === "skills") {
      // Pipe-separated, matches cowork's shipping format. Pipes survive
      // ATS parser tokenization cleanly and are the convention for
      // keyword-loaded skills lines.
      data.skills = body
        .map((l) => l.trim().replace(/\s*\|\s*/g, " | "))
        .filter(Boolean)
        .join(" | ")
        .replace(/\s*\|\s*\|\s*/g, " | ");
    } else if (s.name === "education") {
      data.education = parseEducation(body);
    } else if (s.name === "projects") {
      // Reuse experience-shaped parser; map roles → projects.
      const roles = parseExperience(body);
      data.projects = roles.map((r) => ({
        name: [r.title, r.company].filter(Boolean).join(" — "),
        description: r.dates,
        bullets: r.bullets,
      }));
    } else if (s.name === "certifications") {
      data.certifications = body
        .map((l) => l.replace(BULLET_PREFIX_RE, "").trim())
        .filter(Boolean);
    }
  }

  return data;
}
