// Puppeteer renderer — HTML → PDF bytes.
//
// Two execution paths:
// 1) Local dev / Node runtime: use a local Chrome via PUPPETEER_EXECUTABLE_PATH
//    or fall back to puppeteer-core's installed Chrome. Engineers running
//    `bun run dev` see PDFs with their system Chrome.
// 2) Vercel serverless: @sparticuz/chromium-min fetches a brotli-packed
//    Chromium from CHROMIUM_REMOTE_PACK_URL (Vercel Blob, ~50MB), keeping
//    the function bundle <50MB. Documented pattern.
//
// Render is configured for ATS cleanliness:
// - preferCSSPageSize: true     → @page { size: Letter; margin: 0.5in }
// - printBackground: false      → no background colors leaking into PDF
// - displayHeaderFooter: false  → no Chrome-injected header/footer
// - margin: 0                   → CSS owns margins, not Chrome
// - tagged: false               → tagged PDFs occasionally confuse parsers
//
// We do NOT use page.emulateMediaType('print') — default 'screen' renders
// our CSS exactly as authored. We control everything via @page.

import { renderResumeHtml } from "./template";
import type { ResumeData } from "./types";

// Lazy imports so dev/test doesn't pay the puppeteer/chromium cost on
// every module load. Both libs are heavy.
async function getBrowser() {
  const isVercel = !!process.env.VERCEL || process.env.NODE_ENV === "production";
  const remotePack = process.env.CHROMIUM_REMOTE_PACK_URL;

  if (isVercel && remotePack) {
    // Production path: chromium-min + remote brotli pack.
    const chromium = (await import("@sparticuz/chromium-min")).default;
    const puppeteer = (await import("puppeteer-core")).default;
    const executablePath = await chromium.executablePath(remotePack);
    return puppeteer.launch({
      args: chromium.args,
      executablePath,
      headless: true,
    });
  }

  // Local dev path: use system Chrome. Engineers must set
  // PUPPETEER_EXECUTABLE_PATH to /Applications/Google Chrome.app/.../Chrome
  // (Mac), or rely on `which google-chrome`/chromium on Linux.
  const puppeteer = (await import("puppeteer-core")).default;
  const local =
    process.env.PUPPETEER_EXECUTABLE_PATH ||
    detectLocalChrome();
  if (!local) {
    throw new Error(
      "No Chrome executable found. Set PUPPETEER_EXECUTABLE_PATH or set CHROMIUM_REMOTE_PACK_URL for production.",
    );
  }
  return puppeteer.launch({
    executablePath: local,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
}

function detectLocalChrome(): string | null {
  // Common dev locations. We don't shell out — just try a few paths the
  // OS conventions document.
  const candidates =
    process.platform === "darwin"
      ? [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ]
      : process.platform === "win32"
        ? [
            "C:/Program Files/Google/Chrome/Application/chrome.exe",
            "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
          ]
        : [
            "/usr/bin/google-chrome",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
          ];
  // We can't fs.exists synchronously without an import; just return the
  // first candidate. Puppeteer will throw a clear error if it's wrong.
  return candidates[0] ?? null;
}

export type RenderOptions = {
  timeoutMs?: number;
  // "1page" (default) or "2page". Controls the page-break-before CSS
  // on EDUCATION. Auto-selected upstream by the allocation policy.
  pageMode?: "1page" | "2page";
};

export async function renderResumeToPdf(
  data: ResumeData,
  opts: RenderOptions = {},
): Promise<Uint8Array> {
  const html = renderResumeHtml(data, { pageMode: opts.pageMode });
  const browser = await getBrowser();
  try {
    const page = await browser.newPage();
    // setContent waits for resources. Our HTML has no remote fonts (we
    // use system Helvetica/Arial), so this returns fast.
    await page.setContent(html, {
      waitUntil: "load",
      timeout: opts.timeoutMs ?? 15_000,
    });
    const pdf = await page.pdf({
      format: "Letter",
      preferCSSPageSize: true,
      printBackground: false,
      displayHeaderFooter: false,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
      tagged: false,
    });
    return pdf;
  } finally {
    await browser.close();
  }
}
