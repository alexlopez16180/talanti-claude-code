// Structured resume data the PDF renderer accepts.
//
// Single source of truth for what a Talanti-rendered resume contains.
// The rewrite pipeline output (whole-resume reconstruction) is parsed
// into this shape before rendering. Caller can also build it directly.

export type ResumeContact = {
  name: string;
  tagline?: string; // "Paid Social & Search Specialist | Meta Ads, Google Ads"
  email?: string;
  phone?: string;
  location?: string;
  links?: { label: string; url: string }[]; // LinkedIn, GitHub, portfolio
};

export type ResumeRole = {
  company: string;
  companyQualifier?: string; // "(Acquired by X)" — rendered outside the company bold
  title: string;
  dates: string; // "Jan 2023 — Present" — pre-formatted, ATS-readable
  location?: string;
  bullets: string[];
};

export type ResumeEducation = {
  school: string; // bolded — the visual anchor in the education line
  degree: string;
  dates?: string;
  details?: string; // GPA, honors, coursework, certifications appended after `|`
};

export type ResumeData = {
  contact: ResumeContact;
  summary?: string; // one short paragraph, optional
  experience: ResumeRole[];
  skills?: string; // single line, comma-separated, ATS-friendly
  education?: ResumeEducation[];
  projects?: { name: string; description: string; bullets?: string[] }[];
  certifications?: string[];
};
