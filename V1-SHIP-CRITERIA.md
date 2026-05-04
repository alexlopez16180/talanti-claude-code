# Talanti V1 — Ship Criteria

**Purpose:** lock the scope. V1 ships when every box below is checked.
Anything not on this list is V1.5 work and gets opened as a separate
session — no exceptions.

Last reviewed: 2026-05-03. Owner: Alex.

---

## Definition of done

V1 is shipped when **all** of:

### Code quality (✅ done)

- [x] `bun run typecheck` passes
- [x] `bun test` passes (79 tests, 0 failures)
- [x] `bun run build` succeeds
- [x] `bun run eval/smoke.ts` passes 8/8 against real Anthropic + Chromium
- [x] CI workflow at `.github/workflows/ci.yml` runs the above on every push

### Pipeline (✅ done)

- [x] ATS detection from JD (Workday / Lever / Greenhouse / generic)
- [x] Deterministic six-axis scorer with calibrated weights + offset
- [x] Whole-resume rewrite via Claude Haiku 4.5 with prompt caching
- [x] Anti-fab cited-span check on every output bullet
- [x] Gap detection (one Hanus-voice clarifying question)
- [x] Bullet allocation policy: recency × relevance × 12-bullet page cap
- [x] Reconstruction by `sourceLineRange`, not by free-text role match
  (the orphan-bullet-dump fix)

### Auth + persistence (✅ done)

- [x] Magic-link sign-in via Resend (15-min token TTL, single-use)
- [x] HMAC-signed cookie vault for anonymous users (4KB cap)
- [x] DB-backed vault for authenticated users (`user_work_history` table)
- [x] Anon → auth vault migration on sign-in
- [x] Session cookie (httpOnly, SameSite=Lax, 30-day TTL)
- [x] Quota enforcement: 5/month + 2/day for free tier, bypass for
      authenticated subscribers (counted via `scan_log`)
- [x] Per-scan COGS telemetry written to `scan_log`

### Output (✅ done)

- [x] PDF export via Puppeteer + `@sparticuz/chromium-min`
- [x] ATS-clean HTML/CSS template: single-column, Helvetica, 0.5"
      margins, `@page` Letter, real `<ul><li>` bullets
- [x] Two-line role head (cowork shipping pattern): company bold +
      qualifier on top line with right-aligned location, title italic
      with right-aligned dates on second line
- [x] Tagline below name; skills section above experience
- [x] Education with school bolded, certs after `|`
- [x] Auth-gated `/api/export/pdf` route returns proper
      `Content-Disposition: attachment` with sanitized filename
- [x] PDF text extracts in source order (verified by `pdf-parse` in
      smoke test)

### UI (✅ done)

- [x] Score reveal on the marketing preview
- [x] Rewrite cards with original + reframed text
- [x] Vault panel surfacing accumulated facts
- [x] Clarifying question panel that triggers a re-rewrite on answer
- [x] "Why these bullets?" allocation explainer (per-role table)
- [x] Download PDF button (auth-gated with friendly redirect)

### Deployment artifacts (✅ done)

- [x] DEPLOY.md runbook with 10 sections including 5-step prod smoke
- [x] TODOS.md captures every deferred item with reasoning
- [x] V1-SHIP-CRITERIA.md (this file)

---

## Manual validations Alex must complete (⚠️ not yet done)

These cannot be automated. They block ship.

- [ ] **Visual PDF check.** Open `/tmp/talanti-smoke.pdf`. Confirm it
      reads like a resume you'd be willing to upload. Specifically:
  - Tagline appears below name
  - Skills section right after contact
  - 5 roles in source order, em-dash separator, dates right-aligned
  - No orphan content after EDUCATION
  - Fits on 1 page
- [ ] **OpenResume parser test.** Drop the same PDF into
      [open-resume.com/resume-parser](https://www.open-resume.com/resume-parser).
      Every field should populate (name, email, phone, every job
      entry with company/title/dates, skills line, education).
- [ ] **Real ATS upload (optional but recommended).** Create a free
      Greenhouse trial posting, upload the PDF, screenshot the parsed
      candidate profile. Repeat with a Lever free trial. If either
      scrambles fields, fix before launch.

---

## Production readiness (⚠️ requires deploying)

- [ ] Vercel project provisioned with Pro tier (60s function budget)
- [ ] All 15 environment variables set per `DEPLOY.md` §1
      (Stripe rows can be deferred if not shipping payments yet)
- [ ] Schema migrated: `bun run db:push` ran cleanly against the
      direct (port 5432) connection string
- [ ] Pgbouncer transaction-mode runtime verified per `DEPLOY.md` §3
- [ ] Chromium-min v148 brotli pack uploaded to Vercel Blob,
      `CHROMIUM_REMOTE_PACK_URL` set
- [ ] `vercel.json` configures `/api/export/pdf` and `/api/scan`
      with appropriate memory + maxDuration
- [ ] Production deploy completes: `vercel --prod`
- [ ] Live URL passes the 5-step prod smoke from `DEPLOY.md` §7
      (sign-in / scan / vault migration / PDF download / OpenResume)

---

## Explicitly NOT in V1 (deferred to V1.5+)

If anyone (including me) suggests adding any of these to V1 scope,
the answer is no.

- Stripe checkout flow + paywall click-through (TODOS.md #1)
- Cache-warming cron (TODOS.md #2)
- DOCX export (deps in place, route not wired)
- Scorer Spearman gate ≥0.6 — current 0.500 ships with mean Δ = 0.00
  (TODOS.md #9)
- More hand-graded calibration samples
- COGS dashboard / admin panel
- Vault size graceful upgrade prompt
- Any aesthetic polish on the marketing preview beyond what shipped
- Per-platform protocol UI (Workday vs Lever differences in submit
  checklist) — operator manual at the user library reference path
  remains the source of truth
- LinkedIn / Indeed / Naukri parser variants
- Multi-language support
- Team accounts, role-based access, anything multi-tenant beyond
  per-user

---

## Ship gate decision tree

```
Has all "Code quality" + "Pipeline" + "Auth" + "Output" + "UI" + "Deployment artifacts" passed?
├─ NO → not ready to deploy
└─ YES → proceed to manual validations
        │
        Did the visual PDF + OpenResume tests pass?
        ├─ NO → fix and re-run smoke; do not deploy
        └─ YES → proceed to deploy
                │
                Did the production smoke (DEPLOY.md §7) pass?
                ├─ NO → vercel rollback + fix
                └─ YES → V1 SHIPPED. Move open items to TODOS-V1.5.md.
```

## When V1 is shipped

1. Tag the commit: `git tag v1.0.0 && git push --tags`
2. Update DEPLOY.md to add a "V1 launched on YYYY-MM-DD" note
3. Open `TODOS-V1.5.md`. Move every item from the "deferred" list into
   that file with priority ordering.
4. Close this scope. Anything new from here on lives in V1.5+.
