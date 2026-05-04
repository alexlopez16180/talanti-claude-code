// Talanti V1 — Postgres schema (Drizzle)
// Source of truth: V1-EXECUTION-BRIEF.md "Database schema (Postgres + pgvector)"
// Requires: CREATE EXTENSION IF NOT EXISTS vector; (run once on the database)

import {
  pgTable,
  text,
  uuid,
  integer,
  boolean,
  timestamp,
  numeric,
  primaryKey,
  index,
  customType,
} from "drizzle-orm/pg-core";

// pgvector type — Drizzle has no native vector type yet, so we declare a custom one.
// Dimension 1536 matches OpenAI text-embedding-3-small.
const vector = customType<{
  data: number[];
  driverData: string;
  config: { dimensions: number };
}>({
  dataType(config) {
    return `vector(${config?.dimensions ?? 1536})`;
  },
  toDriver(value) {
    return `[${value.join(",")}]`;
  },
  fromDriver(value) {
    // postgres returns "[0.1,0.2,...]"
    return value
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map((v) => Number(v));
  },
});

// ---------------------------------------------------------------------------
// users
// ---------------------------------------------------------------------------
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  stripeCustomerId: text("stripe_customer_id").unique(),
  // 'free' | 'one_shot_active' | 'monthly_active' | 'cancelled'
  subscriptionStatus: text("subscription_status").default("free").notNull(),
  subscriptionPeriodEnd: timestamp("subscription_period_end", { withTimezone: false }),
  freeExportsUsed: integer("free_exports_used").default(0).notNull(),
  createdAt: timestamp("created_at", { withTimezone: false }).defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// magic link tokens
// ---------------------------------------------------------------------------
export const magicLinkTokens = pgTable("magic_link_tokens", {
  token: text("token").primaryKey(),
  email: text("email").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: false }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: false }),
});

// ---------------------------------------------------------------------------
// applications (one row per scan)
// ---------------------------------------------------------------------------
export const applications = pgTable("applications", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  resumeText: text("resume_text").notNull(),
  jobDescription: text("job_description").notNull(),
  // 'workday' | 'lever' | 'greenhouse' | 'generic'
  detectedAts: text("detected_ats").notNull(),
  score: integer("score"),
  verdict: text("verdict"),
  paidFor: boolean("paid_for").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: false }).defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// bullets (extracted resume entries; embeddings stored for V2 RAG)
// ---------------------------------------------------------------------------
export const bullets = pgTable(
  "bullets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    applicationId: uuid("application_id").references(() => applications.id, {
      onDelete: "cascade",
    }),
    text: text("text").notNull(),
    embedding: vector("embedding", { dimensions: 1536 }),
    createdAt: timestamp("created_at", { withTimezone: false }).defaultNow().notNull(),
  },
  (t) => ({
    userIdx: index("bullets_user_idx").on(t.userId),
  })
);

// ---------------------------------------------------------------------------
// rewrites (one per bullet per application)
// ---------------------------------------------------------------------------
export const rewrites = pgTable("rewrites", {
  id: uuid("id").primaryKey().defaultRandom(),
  applicationId: uuid("application_id")
    .references(() => applications.id, { onDelete: "cascade" })
    .notNull(),
  bulletId: uuid("bullet_id").references(() => bullets.id, { onDelete: "set null" }),
  reframed: text("reframed").notNull(),
  // Indexes back into resume_text. Anti-fab requires every reframe to cite a span.
  sourceSpanStart: integer("source_span_start").notNull(),
  sourceSpanEnd: integer("source_span_end").notNull(),
  // 0.00 - 1.00 from the Opus grader. Threshold 0.80 to ship.
  confidence: numeric("confidence", { precision: 3, scale: 2 }).notNull(),
  // 'approved' | 'rejected' | 'edited' | null
  userDecision: text("user_decision"),
  userEditedText: text("user_edited_text"),
  createdAt: timestamp("created_at", { withTimezone: false }).defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// stripe webhook idempotency
// ---------------------------------------------------------------------------
export const webhookEvents = pgTable(
  "webhook_events",
  {
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    processedAt: timestamp("processed_at", { withTimezone: false }).defaultNow().notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.provider, t.eventId] }),
  })
);

// ---------------------------------------------------------------------------
// scan endpoint idempotency
// ---------------------------------------------------------------------------
export const scanIdempotency = pgTable("scan_idempotency", {
  key: text("key").primaryKey(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  applicationId: uuid("application_id").references(() => applications.id, {
    onDelete: "cascade",
  }),
  createdAt: timestamp("created_at", { withTimezone: false }).defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// sessions (auth: opaque session tokens stored in httpOnly cookie)
// Added 2026-05-03 (Lane C — magic-link auth in V1).
// ---------------------------------------------------------------------------
export const sessions = pgTable(
  "sessions",
  {
    token: text("token").primaryKey(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: false }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: false }).defaultNow().notNull(),
  },
  (t) => ({
    userIdx: index("sessions_user_idx").on(t.userId),
  })
);

// ---------------------------------------------------------------------------
// user_work_history — the persistent vault.
// Added 2026-05-03 (Lane C — schema only for V1; cookie-only vault writes
// to this table after auth lights up. Full V2 enrichment loop binds here.)
// ---------------------------------------------------------------------------
export const userWorkHistory = pgTable(
  "user_work_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    fact: text("fact").notNull(),
    // Where this fact came from: 'resume_extracted' | 'dialogue_answer' | 'manual'
    source: text("source").notNull(),
    // Soft-delete column so users can curate without losing history.
    archivedAt: timestamp("archived_at", { withTimezone: false }),
    createdAt: timestamp("created_at", { withTimezone: false }).defaultNow().notNull(),
  },
  (t) => ({
    userIdx: index("uwh_user_idx").on(t.userId),
  })
);

// ---------------------------------------------------------------------------
// scan_log — per-scan COGS telemetry.
// Added 2026-05-03 (Lane C — closes TODO #5 by capturing the raw token data
// the COGS dashboard will surface in V1.5).
// ---------------------------------------------------------------------------
export const scanLog = pgTable(
  "scan_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    sessionFingerprint: text("session_fingerprint"), // anon scans
    detectedAts: text("detected_ats").notNull(),
    // Token totals from the Anthropic response (input/output/cache_read/cache_write)
    inputTokens: integer("input_tokens").default(0).notNull(),
    outputTokens: integer("output_tokens").default(0).notNull(),
    cacheReadTokens: integer("cache_read_tokens").default(0).notNull(),
    cacheWriteTokens: integer("cache_write_tokens").default(0).notNull(),
    // Cost in microUSD (cents × 10000) so we can store as integer
    costMicroUsd: integer("cost_micro_usd").default(0).notNull(),
    latencyMs: integer("latency_ms").default(0).notNull(),
    score: integer("score"),
    questionAsked: boolean("question_asked").default(false).notNull(),
    questionAnswered: boolean("question_answered").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: false }).defaultNow().notNull(),
  },
  (t) => ({
    userIdx: index("scan_log_user_idx").on(t.userId),
    createdIdx: index("scan_log_created_idx").on(t.createdAt),
  })
);

// Export types for service-layer code.
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Application = typeof applications.$inferSelect;
export type NewApplication = typeof applications.$inferInsert;
export type Bullet = typeof bullets.$inferSelect;
export type NewBullet = typeof bullets.$inferInsert;
export type Rewrite = typeof rewrites.$inferSelect;
export type NewRewrite = typeof rewrites.$inferInsert;
export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;
export type UserWorkHistory = typeof userWorkHistory.$inferSelect;
export type NewUserWorkHistory = typeof userWorkHistory.$inferInsert;
export type ScanLog = typeof scanLog.$inferSelect;
export type NewScanLog = typeof scanLog.$inferInsert;
