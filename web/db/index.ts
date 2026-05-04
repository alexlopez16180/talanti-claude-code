// Drizzle client. One pooled `postgres` connection per Node process.
// Server-only — never import from a client component.

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  // Don't throw at module load in dev; routes that need the DB will fail
  // loudly with a clear message instead of breaking `next dev` startup.
  // eslint-disable-next-line no-console
  console.warn("[db] DATABASE_URL not set — DB-backed routes will fail until configured.");
}

// Reuse the postgres client across hot reloads in development.
const globalForPg = globalThis as unknown as { _talantiPg?: ReturnType<typeof postgres> };

export const sql =
  globalForPg._talantiPg ??
  postgres(connectionString ?? "postgres://invalid", {
    max: 5,
    idle_timeout: 20,
    prepare: false, // Supabase pgbouncer compatibility
  });

if (process.env.NODE_ENV !== "production") {
  globalForPg._talantiPg = sql;
}

export const db = drizzle(sql, { schema });
export { schema };
