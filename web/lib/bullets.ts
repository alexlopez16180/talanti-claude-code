// Heuristic bullet extraction from a pasted resume.
// V1: line-based. A "bullet" is a non-empty line that starts with a bullet
// glyph (•, -, *, ·, –) followed by content. We aggregate continuation
// lines (wrap lines that don't begin a new bullet, header, or role line)
// into the same bullet's text. The cited span tracks 1-indexed line numbers
// so source_span lines up with what the user pasted.
//
// Past versions had a 30-char fallback for paragraph-style resumes that
// pulled role headers ("The Performance Marketing Agency, Toronto, Canada")
// as bullets. The eval against 40 real applications showed this burned 1-2
// of the 8-bullet budget per scan on garbage. Dropped 2026-05-03.

export type ExtractedBullet = {
  text: string;
  /** 1-indexed line number in the original resume. */
  lineStart: number;
  lineEnd: number;
};

const BULLET_GLYPH_RE = /^\s*(?:[-•*·–]|\d+[.)])\s+/;
const ROLE_HEADER_RE = /\b(19|20)\d{2}\b/; // any 4-digit year

export function extractBullets(resumeText: string): ExtractedBullet[] {
  const lines = resumeText.split(/\r?\n/);
  const out: ExtractedBullet[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Skip section headers — they're navigational, never bullets.
    if (/^\s*(experience|work\s+history|employment|professional\s+experience|education|skills|certifications|interests|references)\s*:?\s*$/i.test(line)) {
      continue;
    }

    if (BULLET_GLYPH_RE.test(line)) {
      // Capture continuation lines: subsequent lines that are indented and
      // don't start a new bullet, role header, or section header.
      let lineEnd = i + 1;
      let aggregated = trimmed.replace(BULLET_GLYPH_RE, "");
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j];
        const nextTrim = next.trim();
        if (!nextTrim) break;
        if (BULLET_GLYPH_RE.test(next)) break;
        if (/^\s*(experience|education|skills|certifications|interests|references)\s*:?\s*$/i.test(next)) break;
        if (ROLE_HEADER_RE.test(nextTrim) && nextTrim.length < 80) break;
        // Indented or short wrap line — treat as continuation.
        if (/^\s+/.test(next) || nextTrim.length < 100) {
          aggregated += " " + nextTrim;
          lineEnd = j + 1;
          j++;
        } else break;
      }
      out.push({
        text: aggregated,
        lineStart: i + 1,
        lineEnd,
      });
      i = lineEnd - 1; // skip past consumed continuation lines
      continue;
    }

    // No glyph: skip. Resumes pasted without bullet markers will return
    // zero bullets here — the caller should detect that and surface a
    // friendly "your resume looks paragraph-style, please paste with
    // bullets" message rather than silently feeding garbage to Sonnet.
  }

  return out;
}
