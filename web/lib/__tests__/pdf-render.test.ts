// PDF render snapshot — the actual ATS ship-gate.
//
// We render the FIXTURE through Puppeteer to a real PDF, then run
// `pdftotext` over it (the same binary most ATS parsers use under the
// hood, via poppler). The extracted plain text must contain every
// load-bearing field in source order. If chromium-min ever silently
// breaks subset embedding or text-run order, this test fails loudly
// instead of users uploading scrambled PDFs to Workday.
//
// Local skip behavior: if Chrome or pdftotext aren't on the machine,
// we skip with a warning instead of failing — engineers don't need
// poppler installed to push docs/comment changes. CI installs both.
//
// CI environment expectations:
//   - GitHub Actions ubuntu-latest has Chrome at /usr/bin/google-chrome
//   - poppler-utils provides pdftotext + pdffonts
//   - .github/workflows/ci.yml installs them

import { describe, expect, it } from "bun:test";
import { renderResumeToPdf } from "../pdf/render";
import { FIXTURE } from "./fixtures/resume-fixture";

const CHROME_HINTS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

async function chromeAvailable(): Promise<boolean> {
  if (process.env.PUPPETEER_EXECUTABLE_PATH) return true;
  if (process.env.CHROMIUM_REMOTE_PACK_URL) return true;
  for (const p of CHROME_HINTS) {
    try {
      const f = Bun.file(p);
      if (await f.exists()) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

async function binAvailable(name: string): Promise<boolean> {
  try {
    const proc = Bun.spawn(["which", name], { stdout: "pipe", stderr: "pipe" });
    await proc.exited;
    return proc.exitCode === 0;
  } catch {
    return false;
  }
}

async function pdftotext(pdf: Uint8Array): Promise<string> {
  const proc = Bun.spawn(["pdftotext", "-layout", "-", "-"], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  proc.stdin.write(pdf);
  await proc.stdin.end();
  const text = await new Response(proc.stdout).text();
  await proc.exited;
  if (proc.exitCode !== 0) {
    const err = await new Response(proc.stderr).text();
    throw new Error(`pdftotext failed: ${err}`);
  }
  return text;
}

async function pdffonts(pdf: Uint8Array): Promise<string> {
  const proc = Bun.spawn(["pdffonts", "-"], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  proc.stdin.write(pdf);
  await proc.stdin.end();
  const text = await new Response(proc.stdout).text();
  await proc.exited;
  if (proc.exitCode !== 0) {
    const err = await new Response(proc.stderr).text();
    throw new Error(`pdffonts failed: ${err}`);
  }
  return text;
}

const _shouldRun = (await chromeAvailable()) && (await binAvailable("pdftotext"));
const _hasFonts = await binAvailable("pdffonts");

if (!_shouldRun) {
  // eslint-disable-next-line no-console
  console.warn(
    "[pdf-render.test] Skipping render snapshot — Chrome and/or pdftotext not available. Install poppler-utils + Chrome to run locally.",
  );
}

// Bun's describe doesn't have .if; we gate at the top level instead.
// When the env can't run the snapshot, we register a single skipped
// describe that documents why.
if (!_shouldRun) {
  describe("renderResumeToPdf — ATS snapshot (skipped)", () => {
    it("skipped: Chrome or pdftotext missing", () => {
      expect(true).toBe(true);
    });
  });
} else {
  describe("renderResumeToPdf — ATS snapshot", () => {
    it("extracts every load-bearing field in source order", async () => {
      const pdf = await renderResumeToPdf(FIXTURE, { timeoutMs: 30_000 });
      expect(pdf.byteLength).toBeGreaterThan(2000);
      const text = await pdftotext(pdf);

      // Every required string must appear, in source order.
      // Order: summary → skills → experience (company-first per role) → education.
      const required = [
        "Jane Q. Doe",
        "San Francisco, CA",
        "(415) 555-0142",
        "jane.doe@example.com",
        "linkedin.com/in/janedoe",
        "Engineer with eight years",
        "TypeScript",
        "Postgres",
        "Kubernetes",
        "Acme Logistics",
        "Senior Software Engineer",
        "Jan 2023",
        "Cut deploy time from 12 weeks",
        "ML-backed routing service",
        "p99 latency",
        "Beta Analytics",
        "Software Engineer",
        "Mar 2020",
        "events ingestion service",
        "schema-evolution tooling",
        "MIT",
        "B.S. Computer Science",
        "2014",
      ];
      let cursor = 0;
      for (const needle of required) {
        const idx = text.indexOf(needle, cursor);
        if (idx < 0) {
          throw new Error(
            `Missing or out-of-order: "${needle}" not found after position ${cursor}.\n--- pdftotext output ---\n${text}\n---`,
          );
        }
        cursor = idx + needle.length;
      }
    });

    if (_hasFonts) {
      it("embeds every font (no parser-hostile fonts)", async () => {
        const pdf = await renderResumeToPdf(FIXTURE, { timeoutMs: 30_000 });
        const fonts = await pdffonts(pdf);
        const lines = fonts.split("\n").slice(2).filter((l) => l.trim());
        expect(lines.length).toBeGreaterThan(0);
        for (const line of lines) {
          // pdffonts row: name type encoding emb sub uni object ID
          // We require emb=yes everywhere — non-embedded fonts force the
          // ATS parser to substitute, occasionally garbling glyphs.
          const cols = line.trim().split(/\s+/);
          const emb = cols[cols.length - 5];
          if (emb !== "yes") {
            throw new Error(
              `Non-embedded font detected (ATS-hostile):\n${line}\n--- full pdffonts ---\n${fonts}`,
            );
          }
        }
      });
    }
  });
}
