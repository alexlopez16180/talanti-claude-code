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
import { renderResumeToPdf } from "@/lib/pdf/render";
import { parseResumeText } from "@/lib/pdf/parse";
import type { ResumeData } from "@/lib/pdf/types";

export const runtime = "nodejs"; // chromium-min is not Edge-compatible
export const maxDuration = 60; // Vercel Pro: 60s function budget

type Body =
  | { resume: ResumeData; filename?: string }
  | { resumeText: string; filename?: string };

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

  let pdf: Uint8Array;
  try {
    pdf = await renderResumeToPdf(data);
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
