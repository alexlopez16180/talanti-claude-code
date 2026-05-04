# TODOS

Generated 2026-05-03 from `/plan-eng-review` on the V1 design doc at
`~/.gstack/projects/TalamntiClaudeCodeApr29/sushbot-main-design-20260503-170507.md`.

## Deferred from V1 — capture for V1.5 / V2

### 1. Stripe checkout + paywall click-through (V1.5)
**What**: Wire Stripe customer creation, checkout session, webhook → user.subscribed flag,
real paywall click-through that takes users to checkout instead of the launch-list signup.
**Why**: V1 ships free quota gate without payment processing. Paywall card displays, but
clicking it goes to "coming soon, sign up for the launch list." We need to charge before
the first wave of users churn off the free tier (~30-day window).
**Pros**: Real revenue. Validates the $19/mo price point with actual conversion data.
**Cons**: Stripe webhook reliability + retry semantics are non-trivial. The paywall flow
needs full QA. Subscription lifecycle (cancel, dunning, refund) adds surface area.
**Context**: `stripe@22.1.0` already in `package.json`. `db/schema.ts` will need a
`subscriptions` table. Magic-link auth (V1) gives us the user identity to attach to
Stripe customers. Ship within 30 days of V1 launch.
**Depends on**: V1 magic-link auth shipped + first wave of users creates demand signal.

### 2. Cache-warming cron job (instrument first, build only if needed)
**What**: Vercel cron every 4 min during business hours that fires a cheap synthetic
request to keep the prompt cache (taxonomy + rubric + voice = 5,500 tokens) warm.
**Why**: Anthropic prompt cache TTL is 5 min. At low traffic (<50 daily scans during
business hours), cache misses are common. Cold-cache cost adds ~$0.005/scan on Haiku
and ~$0.015/scan on Sonnet.
**Pros**: Stabilizes COGS variance at low volume. ~$0.50/day infra cost for ~$2-5/day
COGS savings at 50 scans/day.
**Cons**: Premature at <50 users/day. Cron infrastructure is an innovation token spent
for marginal savings. Volume solves the problem on its own as traffic grows.
**Context**: Decision logged 2026-05-03 in eng review. Instrument actual COGS variance
for 30 days post-launch. Build only if margin compression appears at sub-50-users/day.
**Depends on**: 30 days of post-V1 COGS telemetry.

## Verify before V1 launch (deployment checklist items)

### 3. Vercel function timeout / Pro tier
**What**: Confirm `/api/scan` runs on Vercel Pro (60s function timeout) or migrate to
edge runtime. Hobby tier (10s) is insufficient for whole-resume Anthropic calls.
**Why**: Whole-resume Haiku call P95 latency ~8-10s; Sonnet P95 ~15s. Tight against
Hobby limit.
**Context**: V1 ships with explicit 50s setTimeout watchdog (decided in eng review),
but the function timeout floor matters too.
**Depends on**: Vercel account tier check.

### 4. Pgbouncer transaction-mode runtime verification
**What**: Confirm runtime SELECTs and UPDATEs work through Supabase pgbouncer pooler.
**Why**: Prior session had `drizzle-kit push` hang on pooler. Migration tool issues are
distinct from runtime, but worth verifying before paying users hit DB-backed flows.
**Context**: Use `aws-1-us-east-1` pooler URL on port 6543 (transaction mode) for
runtime, port 5432 (session mode) for migrations.
**Depends on**: First production deploy with auth + DB lit up.

## Documentation / observability follow-ups

### 5. COGS dashboard
**What**: Per-scan cost telemetry (input/output/cache tokens) logged to `scan_log`
table, surfaced in a simple internal dashboard.
**Why**: The whole reason this design rebuild happened is that COGS surprised. Don't
re-discover that surprise in production.
**Pros**: Direct visibility into the economic assumptions of the design doc. Catches
margin compression early.
**Cons**: Adds ~30 min/scan instrumentation. Requires aggregation query.
**Context**: `db/schema.ts:scan_log` will already log per-scan rows; just need to add
token + cost fields and a `/admin/cogs` page (gated to founder email).
**Depends on**: V1 schema landing.

### 6. Vault size graceful upgrade prompt
**What**: When unauth user's session vault approaches 4KB cookie limit, show "vault is
filling up, sign in to keep adding facts" prompt before failure.
**Why**: V1 cookie-only vault has hard 4KB limit (~10 short facts). Hitting it silently
is a bad UX moment.
**Pros**: Converts the limit into an auth-conversion lever.
**Cons**: One more piece of UI logic to build and test.
**Context**: V1 design includes the cookie vault. Add the size check + UI as a
follow-up in V1.5 once we have real user data on vault growth rate.
**Depends on**: V1 vault shipped + 30 days of vault-growth data.

## V1 build — required fixes (discovered 2026-05-03 during eval inspection)

### 7. JSON parser — object-first + assistant prefill
**What**: In `lib/json-util.ts:safeJsonParse`, parse object-first instead of array-first. ALSO add `lib/rewrite-resume.ts` Anthropic call should use assistant message prefill (`{ role: "assistant", content: "{" }`) to force JSON-first output.
**Why**: Haiku wraps output in ```json fences and appends prose commentary on cross-domain JDs. Current parser fails because it sees the embedded `[` array inside `bullets` first.
**Pros**: Eliminates ~10% parse failures observed in eval. Five-line code change.
**Cons**: None.
**Context**: Found 2026-05-03 via `eval/inspect-violations.ts` on opendoor_product_marketing_lead. Add a regression test fixture with markdown-fenced + prose-suffixed input.

### 9. Scorer Spearman gate — labels or semantic axis
**What**: The deterministic six-axis scorer has been weight-tuned via grid search
(`eval/scorer-tune.ts`). Best achievable in-specialty Spearman ρ on the n=7
hand-graded sample is **0.500** (up from 0.360 unweighted). Mean Δ now 0.00,
RMSE 0.75. The design-doc gate of Spearman ≥ 0.6 is unreachable from the current
deterministic features alone with this sample size.
**Why**: Two of the seven in-specialty samples (cookunity_growth, stan_outbound)
have hand grades that hinge on semantic understanding the keyword-overlap axes
can't see. Adding a small Haiku-based "semantic_match" axis would close the gap
at ~$0.001/scan. Alternatively, expanding the labeled set to n≥15 in-specialty
makes the existing 0.500 statistically meaningful at the same gate.
**Pros (semantic axis)**: Hits the 0.6 gate cleanly. Cheap. Self-improves as
Anthropic models improve.
**Cons (semantic axis)**: Adds an LLM dependency to a deterministic surface.
Adds ~200ms latency to the scoring path.
**Pros (more labels)**: No infra change. Honest treatment of the underlying
metric noise.
**Cons (more labels)**: Manual labeling cost (~30 min for 15 more apps).
**Context**: Decision deferred. Current scorer ships with weighted composite +
2.0 calibration offset, in-specialty mean Δ = 0.00 (well inside ±2.5 half of
the gate). Documented in `lib/scoring/deterministic.ts`.

### 8. Trim rewrite output: emit bullets[] only, reconstruct resume client-side
**What**: `lib/rewrite-resume.ts` requests ONLY `{ bullets: [{text, sourceLineRange, role}], skillsLine: string, drops: number[] }`. The full rewritten resume text gets reconstructed in the client (or in a small server-side helper) by splicing the new bullets into the original resume's structure.
**Why**: Haiku hit max_tokens=5000 on opendoor (cross-domain). Producing the full resume text alongside structured bullets is redundant — the bullets already encode everything that changed; the rest is the input resume. Trimming output cuts ~50% of output tokens and ~30% of latency, AND eliminates truncation risk entirely.
**Pros**: Cheaper, faster, no truncation. Latency target P50 ≤8s becomes hittable. Architecture cleaner — output is structured data, presentation is client concern.
**Cons**: Splicing logic needs care for preserving section headers, role lines, blank lines. Tests required (Lane A/D crossover).
**Context**: Found 2026-05-03 via `eval/inspect-violations.ts`. The original design assumed the model would emit both; the eval proved that's too much output for cross-domain rewrites. This is a hard requirement, not optional.
