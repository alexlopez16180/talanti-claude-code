// Render-time page-fit verifier with one-shot retry.
//
// The bullet-budget policy decides target layout (1-page vs 2-page) BEFORE
// the LLM runs. By the time we render, the typography may not honor the
// estimate exactly — long bullets wrap to 3 lines, headers vary, etc.
// This module renders, measures the actual PDF, and once retries with a
// trimmed bullet count if we landed in the failure zone:
//
//   - 1-page mode that overflowed onto page 2 → trim bullets, re-render
//   - 2-page mode where page 2 is < 50% full → collapse to 1 page
//
// We never expand bullets on retry — only trim. Expansion would require
// a second LLM call. Trim is purely structural.

import { renderResumeToPdf } from "./render";
import type { ResumeData } from "./types";

export type FitResult = {
  pdf: Uint8Array;
  pages: number;
  pageMode: "1page" | "2page";
  retried: boolean;
  page2Sparse: boolean;
};

// Threshold below which page 2 is "sparse" enough to collapse to 1 page.
// Calibrated empirically: a single role's worth of content (~250-400
// chars after pdf-parse) reads as orphaned at the bottom of page 2.
const SPARSE_PAGE2_CHARS = 600;

// How many bullets to trim per retry pass.
const TRIM_PER_RETRY = 2;
// Max retry passes before giving up. Each pass trims TRIM_PER_RETRY
// bullets from the oldest role and re-renders. 3 passes = up to 6
// bullets trimmed total — covers borderline 1.x-page overflows.
const MAX_RETRY_PASSES = 3;

export async function renderResumeWithPageFit(
  data: ResumeData,
  desiredMode: "1page" | "2page",
  timeoutMs = 30_000,
): Promise<FitResult> {
  let currentData = data;
  let pdf = await renderResumeToPdf(currentData, { pageMode: desiredMode, timeoutMs });
  let stats = await measurePdf(pdf);
  let retried = false;

  // 1-page overflow: trim and re-render up to MAX_RETRY_PASSES times.
  // The 3-line role head + skills section + education leaves a tight
  // budget; some inputs need 2-3 trim passes to consolidate.
  if (desiredMode === "1page") {
    for (let pass = 0; pass < MAX_RETRY_PASSES && stats.pages > 1; pass++) {
      const trimmed = trimLastBullets(currentData, TRIM_PER_RETRY);
      if (!changed(currentData, trimmed)) break; // can't trim further
      currentData = trimmed;
      pdf = await renderResumeToPdf(currentData, { pageMode: "1page", timeoutMs });
      stats = await measurePdf(pdf);
      retried = true;
    }
    return {
      pdf,
      pages: stats.pages,
      pageMode: "1page",
      retried,
      page2Sparse: false,
    };
  }

  // 2-page mode but page 2 is sparse → collapse to 1 page (one trim
  // pass is usually enough since 2-page implies enough natural content).
  if (desiredMode === "2page" && stats.pages === 2 && stats.charsLastPage < SPARSE_PAGE2_CHARS) {
    const trimmed = trimLastBullets(currentData, TRIM_PER_RETRY);
    if (changed(currentData, trimmed)) {
      const retryPdf = await renderResumeToPdf(trimmed, { pageMode: "1page", timeoutMs });
      const retryStats = await measurePdf(retryPdf);
      return {
        pdf: retryPdf,
        pages: retryStats.pages,
        pageMode: "1page",
        retried: true,
        page2Sparse: false,
      };
    }
  }

  return {
    pdf,
    pages: stats.pages,
    pageMode: desiredMode,
    retried,
    page2Sparse:
      desiredMode === "2page" && stats.pages === 2 && stats.charsLastPage < SPARSE_PAGE2_CHARS,
  };
}

// Stats from a PDF buffer. Uses pdf-parse v2 which exposes per-page
// text directly via `result.pages[i].text`, so the sparse-page-2 check
// is accurate (not estimated). Falls back to a regex page-count over
// the raw stream if pdf-parse is unavailable.
async function measurePdf(
  pdf: Uint8Array,
): Promise<{ pages: number; charsLastPage: number; totalChars: number }> {
  // Clone the buffer — pdf-parse (via PDF.js) detaches the underlying
  // ArrayBuffer during parsing, leaving the original Uint8Array empty.
  // Without this clone, the caller would get back a 0-byte PDF.
  const cloned = new Uint8Array(pdf.byteLength);
  cloned.set(pdf);
  try {
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: cloned });
    const result = await parser.getText();
    const pages = result.total;
    const totalChars = result.text.length;
    const lastPage = result.pages[result.pages.length - 1];
    const charsLastPage = lastPage?.text.length ?? totalChars;
    return { pages, charsLastPage, totalChars };
  } catch {
    return {
      pages: estimatePagesFromStream(pdf),
      charsLastPage: SPARSE_PAGE2_CHARS,
      totalChars: 0,
    };
  }
}

function estimatePagesFromStream(pdf: Uint8Array): number {
  // Decode the PDF as latin-1 (PDFs are ASCII-with-binary-streams) and
  // count /Type /Page (excluding /Type /Pages). Crude but reliable for
  // single-document Chrome-emitted PDFs.
  const text = new TextDecoder("latin1").decode(pdf);
  const matches = text.match(/\/Type\s*\/Page[^s]/g) ?? [];
  return Math.max(1, matches.length);
}

function trimLastBullets(data: ResumeData, count: number): ResumeData {
  // Drop bullets from the LAST role first (oldest in our display order),
  // working backwards. Never drop a role's last bullet to zero (keeps
  // the role line meaningful) unless we have no other choice.
  const trimmed: ResumeData = {
    ...data,
    experience: data.experience.map((r) => ({ ...r, bullets: [...r.bullets] })),
  };
  let remaining = count;
  for (let i = trimmed.experience.length - 1; i >= 0 && remaining > 0; i--) {
    const role = trimmed.experience[i]!;
    while (role.bullets.length > 1 && remaining > 0) {
      role.bullets.pop();
      remaining--;
    }
  }
  // If still need to trim and every role is at 1 bullet, drop the last
  // role's last bullet too.
  if (remaining > 0) {
    for (let i = trimmed.experience.length - 1; i >= 0 && remaining > 0; i--) {
      const role = trimmed.experience[i]!;
      if (role.bullets.length > 0) {
        role.bullets.pop();
        remaining--;
      }
    }
  }
  return trimmed;
}

function changed(a: ResumeData, b: ResumeData): boolean {
  for (let i = 0; i < a.experience.length; i++) {
    if (a.experience[i]!.bullets.length !== b.experience[i]!.bullets.length) return true;
  }
  return false;
}
