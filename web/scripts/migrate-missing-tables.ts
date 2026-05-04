// One-shot migration: creates sessions, user_work_history, scan_log tables
// that exist in db/schema.ts but were never persisted in db/migrations/.
// Idempotent — uses CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS.
//
// Run: bun run scripts/migrate-missing-tables.ts
//
// Drizzle-kit push hangs against Supabase's pgbouncer (port 6543) so we do
// this directly with the postgres-js client the app already uses.

import { sql } from "../db/index";

const STATEMENTS: string[] = [
  // sessions
  `CREATE TABLE IF NOT EXISTS "sessions" (
     "token" text PRIMARY KEY NOT NULL,
     "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
     "expires_at" timestamp NOT NULL,
     "created_at" timestamp DEFAULT now() NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS "sessions_user_idx" ON "sessions" ("user_id")`,

  // user_work_history
  `CREATE TABLE IF NOT EXISTS "user_work_history" (
     "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
     "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
     "fact" text NOT NULL,
     "source" text NOT NULL,
     "archived_at" timestamp,
     "created_at" timestamp DEFAULT now() NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS "uwh_user_idx" ON "user_work_history" ("user_id")`,

  // scan_log
  `CREATE TABLE IF NOT EXISTS "scan_log" (
     "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
     "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
     "session_fingerprint" text,
     "detected_ats" text NOT NULL,
     "input_tokens" integer DEFAULT 0 NOT NULL,
     "output_tokens" integer DEFAULT 0 NOT NULL,
     "cache_read_tokens" integer DEFAULT 0 NOT NULL,
     "cache_write_tokens" integer DEFAULT 0 NOT NULL,
     "cost_micro_usd" integer DEFAULT 0 NOT NULL,
     "latency_ms" integer DEFAULT 0 NOT NULL,
     "score" integer,
     "question_asked" boolean DEFAULT false NOT NULL,
     "question_answered" boolean DEFAULT false NOT NULL,
     "created_at" timestamp DEFAULT now() NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS "scan_log_user_idx" ON "scan_log" ("user_id")`,
  `CREATE INDEX IF NOT EXISTS "scan_log_created_idx" ON "scan_log" ("created_at")`,
];

async function main() {
  for (const stmt of STATEMENTS) {
    const label = stmt.split("\n")[0].slice(0, 80);
    process.stdout.write(`▶ ${label} … `);
    await sql.unsafe(stmt);
    process.stdout.write("ok\n");
  }
  // Verify
  const tables = await sql<{ tablename: string }[]>`
    select tablename from pg_tables
    where schemaname = 'public'
      and tablename in ('sessions','user_work_history','scan_log')
    order by tablename
  `;
  console.log("\nVerified present:", tables.map((r) => r.tablename).join(", "));
  await sql.end();
}

main().catch((err) => {
  console.error("migration failed:", err);
  process.exit(1);
});
