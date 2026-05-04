// POST /api/export/pdf
//
// Auth-gated PDF export.
// Body: { resume: ResumeData } or { resumeText: string } (parsed best-effort).
// Returns: application/pdf bytes (Content-Disposition: attachment).
//
// Auth-gated because PDF export is a paid-tier value driver — the free
// product gives you the rewrite, paid gives you the file. Anonymous
// callers get 401 with a friendly redirect hint.

import { SESSION_COOKIE_NAME, userFromSessionToken } from "@/lib/auth";
import { renderResumeWithPageFit } from "@/lib/pdf/fit-page";
import { parseResumeText } from "@/lib/pdf/parse";
import type { ResumeData } from "@/lib/pdf/types";

export const runtime = "nodejs"; // chromium-min is not Edge-compatible
export const maxDuration = 60; // Vercel Pro: 60s function budget

type Body =
  | { resume: ResumeData; filename?: string; pageMode?: "1page" | "2page" }
  | { resumeText: string; filename?: string; pageMode?: "1page" | "2page" };

function readCookie(req: Request, name: string): string | undefined {
  const cookie = req.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return undefined;
}

function isResumeData(v: unknown): v is ResumeData {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  return (
    !!r.contact &&
    typeof (r.contact as Record<string, unknown>).name === "string" &&
    Array.isArray(r.experience)
  );
}

export async function POST(req: Request) {
  const token = readCookie(req, SESSION_COOKIE_NAME);
  const user = await userFromSessionToken(token);
  if (!user) {
    return Response.json(
      {
        error: "auth_required",
        message: "Sign in to download your resume as PDF.",
      },
      { status: 401 },
    );
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return Response.json(
      { error: "bad_json", message: "Body must be JSON." },
      { status: 400 },
    );
  }

  let data: ResumeData;
  if ("resume" in body && isResumeData(body.resume)) {
    data = body.resume;
  } else if ("resumeText" in body && typeof body.resumeText === "string") {
    data = parseResumeText(body.resumeText);
    if (!data.contact.name || data.experience.length === 0) {
      return Response.json(
        {
          error: "parse_failed",
          message:
            "We couldn't read this resume cleanly enough to lay it out. Pass structured `resume` instead.",
        },
        { status: 422 },
      );
    }
  } else {
    return Response.json(
      {
        error: "bad_body",
        message: "Provide either `resume` (ResumeData) or `resumeText` (string).",
      },
      { status: 400 },
    );
  }

  // Page-mode default: 2-page if more than 14 bullets total, else 1-page.
  // Caller can override via body.pageMode. The fit-page module verifies
  // the rendered PDF matches the desired mode and retries with a trimmed
  // bullet count if not (e.g., 1-page that overflowed, or 2-page where
  // page 2 came out sparse).
  const totalBullets = data.experience.reduce((s, r) => s + r.bullets.length, 0);
  const desiredMode: "1page" | "2page" =
    body.pageMode ?? (totalBullets > 14 ? "2page" : "1page");

  let pdf: Uint8Array;
  let pages = 1;
  let retried = false;
  try {
    const fit = await renderResumeWithPageFit(data, desiredMode);
    pdf = fit.pdf;
    pages = fit.pages;
    retried = fit.retried;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "render_failed";
    return Response.json(
      { error: "render_failed", message: msg },
      { status: 500 },
    );
  }

  const filename = sanitizeFilename(
    ("filename" in body && body.filename) ||
      `${data.contact.name || "resume"} — Talanti.pdf`,
  );

  return new Response(pdf as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "Content-Length": String(pdf.byteLength),
      // Diagnostic headers for debugging page fit in prod.
      "X-Talanti-Pages": String(pages),
      "X-Talanti-Retried": retried ? "true" : "false",
    },
  });
}

function sanitizeFilename(name: string): string {
  // Strip path separators, control chars, quotes. Keep spaces, em-dash,
  // hyphen — common in real names.
  return name
    .replace(/[\/\\\x00-\x1f"']/g, "")
    .slice(0, 120)
    .trim() || "resume.pdf";
}
