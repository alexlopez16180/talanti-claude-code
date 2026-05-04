# Talanti V1 — Deployment Runbook

Follow this top-to-bottom the first time. Each step has a verify command;
if a verify fails, stop and fix before proceeding.

## 0. Prerequisites

- Vercel CLI logged in: `vercel whoami`
- Supabase project provisioned (Postgres). Get both connection strings:
  - **Pooler** (port 6543, transaction mode) — runtime
  - **Direct** (port 5432, session mode) — migrations
- Resend account, API key, and a verified sending domain
  (`onboarding@resend.dev` works for testing only)
- Anthropic API key with credits
- Stripe account (V1.5 — defer if not shipping payments yet)
- Chrome for Testing brotli pack (we use this on Vercel; see step 4)

## 1. Environment variables

Set these on Vercel. Do not commit them. Confirm each is present in
**Production** scope before continuing.

| Var | Where to get it | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | console.anthropic.com → API Keys | Production key |
| `ANTHROPIC_REWRITE_MODEL` | (leave default) | `claude-haiku-4-5` per design lock |
| `ANTHROPIC_GRADER_MODEL` | (leave default) | `claude-haiku-4-5` |
| `DATABASE_URL` | Supabase → Settings → Database → Pooler → Transaction | Port **6543** |
| `RESEND_API_KEY` | resend.com → API Keys | Production key |
| `EMAIL_FROM` | your sending domain | e.g. `Talanti <noreply@talanti.app>` |
| `SESSION_SECRET` | `openssl rand -hex 32` | 64-char hex; do NOT use the dev fallback in prod |
| `VAULT_SECRET` | `openssl rand -hex 32` | Different value from SESSION_SECRET |
| `MAGIC_LINK_BASE_URL` | your prod URL | e.g. `https://talanti.app` (no trailing slash) |
| `NEXT_PUBLIC_APP_URL` | same as MAGIC_LINK_BASE_URL | Used by client |
| `CHROMIUM_REMOTE_PACK_URL` | Vercel Blob (step 4 below) | Required for PDF export |
| `STRIPE_SECRET_KEY` | dashboard.stripe.com → API Keys | Defer if no payments yet |
| `STRIPE_WEBHOOK_SECRET` | Stripe → Webhooks → endpoint signing secret | Defer if no payments |
| `STRIPE_PRICE_ONE_SHOT` | Stripe Product → Price ID | Defer |
| `STRIPE_PRICE_MONTHLY` | Stripe Product → Price ID | Defer |
| `FOUNDER_EMAIL_ALLOWLIST` | comma-separated emails | Founder-only routes |

**Verify:** `vercel env ls production` shows every required row (skip
Stripe rows if deferring).

## 2. Schema migration

Run from local with the **direct** (5432) connection string in `.env.local`,
not the pooler. Drizzle migrations don't run cleanly through pgbouncer.

```bash
cd web
# Override DATABASE_URL just for this command
DATABASE_URL="postgresql://...:5432/postgres" bun run db:push
```

Tables created: `users`, `sessions`, `magic_link_tokens`,
`user_work_history`, `scan_log`.

**Verify:**
```bash
DATABASE_URL="postgresql://...:5432/postgres" \
  psql -c "SELECT tablename FROM pg_tables WHERE schemaname = 'public';"
```
Output must include all five table names.

## 3. Pgbouncer transaction-mode runtime check

Drizzle's pgbouncer compatibility has historically been finicky. Verify
once before turning on real users.

```bash
cd web
DATABASE_URL="<pooler URL, port 6543>" \
  bun -e 'import("./db").then(({db}) => db.execute("select 1 as ok").then(console.log))'
```

Expect `[{ ok: 1 }]`. If it hangs or errors with "prepared statement
already exists," set `?prepare=false` in the connection string and retry.

## 4. Chromium-min brotli pack on Vercel Blob

The PDF export route uses `@sparticuz/chromium-min` plus a remote
brotli-compressed Chromium binary. The package version in `package.json`
must match the binary version:

```bash
cd web
grep "chromium-min" package.json
# → "@sparticuz/chromium-min": "^148.0.0"
```

Download the matching pack and upload to Vercel Blob (one time):

```bash
# Get the URL of the matching release.
# Releases: https://github.com/Sparticuz/chromium/releases
# Download chromium-v148.0.0-pack.x64.tar
curl -L -o /tmp/chromium-pack.tar \
  https://github.com/Sparticuz/chromium/releases/download/v148.0.0/chromium-v148.0.0-pack.x64.tar

# Upload to Vercel Blob (create the store first if you haven't):
# Vercel dashboard → Storage → Create Store → Blob
# Then via CLI:
vercel blob put /tmp/chromium-pack.tar --rw

# Output is a URL like:
#   https://blob.vercel-storage.com/chromium-pack-XXXX.tar
```

Set that URL as `CHROMIUM_REMOTE_PACK_URL` in Vercel env.

**Verify:** after deploy, hit `/api/export/pdf` from a signed-in session
with a real resume (see step 7) and confirm a PDF comes back. Cold
start ~3-5s; subsequent calls ~1s.

## 5. Vercel function configuration

The PDF export route needs more memory and a longer timeout than
defaults. Configure in `web/vercel.json` if not already present:

```json
{
  "functions": {
    "app/api/export/pdf/route.ts": {
      "memory": 1769,
      "maxDuration": 60
    },
    "app/api/scan/route.ts": {
      "memory": 1024,
      "maxDuration": 60
    }
  }
}
```

You need **Vercel Pro** for `maxDuration > 10s`. Hobby tier WILL truncate
the rewrite call.

**Verify:** `vercel inspect <prod-url>` after deploy shows the function
limits applied.

## 6. Deploy

```bash
cd web
vercel --prod
```

Watch the build log. Expect:
- TypeScript compile in ~2s
- Static pages: 5
- Dynamic routes: 8 (auth × 3, scan × 2, vault × 1, export/pdf × 1, sign-in × 0 client)

**Verify:** the deploy URL loads the marketing page and renders the
score-reveal demo.

## 7. Smoke test against production

Do these in this order on the production URL.

### 7a. Magic-link sign-in
1. Visit `/sign-in`
2. Enter your email
3. Click "Send the link"
4. Open the email, click the link
5. Land on `/` with a `talanti_sid` cookie set
6. Hit `/api/vault` — should return your (empty) vault and `authenticated: true`

### 7b. Scan
1. From the homepage with the score-reveal preview, paste:
   - The canonical resume from `web/eval/fixtures/canonical-resume.txt`
   - A real cowork JD (e.g. `~/Documents/Talanti3cowork/.../jd_body.md`)
2. Click "Show me the gap"
3. SSE stream should fire stage events 1–4, rewrite event, question
   event, vault event, done event
4. Score lands; rewrite cards render; "Why these bullets?" explainer
   appears; clarifying question panel opens
5. Score should be 6.0–9.0 depending on JD specialty match

### 7c. Vault migration
1. Sign out (`/api/auth/sign-out`)
2. As anon, run another scan; answer the clarifying question (this
   writes to the anon cookie vault)
3. Sign in via magic link
4. Hit `/api/vault` — the answer fact should appear with
   `source: "dialogue_answer"` (proves the migration in
   `app/api/auth/verify/route.ts` worked)

### 7d. PDF download
1. From the rewrite cards, click **Download as PDF**
2. Should auth-gate (401) if signed out, succeed if signed in
3. Open the downloaded file: must show name, tagline, contact line,
   skills at top, 5 roles in source order, em-dash company/title
   separator, no orphan bullet dump after EDUCATION

### 7e. ATS parser sanity
Drop the downloaded PDF into [open-resume.com/resume-parser](https://www.open-resume.com/resume-parser).
Expect:
- Name populates
- Email populates
- Every job entry shows company + title + dates + at least one bullet
- Skills line populates

If anything is blank or scrambled, **stop and fix before announcing
launch**. Real ATS systems will produce similar parser errors.

## 8. Cost telemetry baseline

The first 24 hours of real traffic will tell you whether the COGS model
holds. Query the `scan_log` table:

```sql
SELECT
  date_trunc('hour', created_at) AS hour,
  count(*) AS scans,
  avg(cost_micro_usd) / 1000.0 AS avg_cost_milli_usd,
  sum(cost_micro_usd) / 1000000.0 AS total_cost_usd
FROM scan_log
WHERE created_at > now() - interval '24 hours'
GROUP BY 1 ORDER BY 1;
```

Watch for:
- `avg_cost_milli_usd > 10` → margin compression; check whether prompt
  cache is hitting (look at `cache_read_tokens` field — should be ~75%
  of input)
- Latency p95 > 20s → may need to add `?prepare=false` or upgrade db
  tier

## 9. Rollback

If a critical bug surfaces:
```bash
vercel rollback
```
This reverts to the previous production deployment in <10 seconds.
DB schema is forward-compatible (we don't drop columns) so an older
build will not break against the new schema.

## 10. Known-deferred (track these)

| Item | Lives in | Trigger to revisit |
|---|---|---|
| Stripe checkout flow | TODOS.md #1 | First wave of users approaches free-tier exhaustion (~30 days post-launch) |
| Cache-warming cron | TODOS.md #2 | If 24h cost telemetry shows cache miss rate > 30% |
| Scorer Spearman gate (≥0.6) | TODOS.md #9 | If users push back on visible score / rewrite mismatches |
| More hand-graded labels | TODOS.md #9 | When you have a quiet 30 minutes |
| DOCX export (already in deps) | future | If users specifically ask |

## Smoke command summary

For a fast pre-flight check before each deploy:

```bash
cd web
bun run typecheck      # must pass
bun test               # all 79 must pass
bun run build          # must succeed
PUPPETEER_EXECUTABLE_PATH=/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
  bun run eval/smoke.ts # 8/8 pass against real Anthropic
```

If any of those four fail, do not deploy.
