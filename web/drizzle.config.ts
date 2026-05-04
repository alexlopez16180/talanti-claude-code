import type { Config } from "drizzle-kit";

export default {
  schema: "./db/schema.ts",
  out: "./db/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://invalid",
  },
  // Ignore the pgvector extension table — drizzle-kit can't introspect it.
  schemaFilter: ["public"],
  verbose: true,
  strict: true,
} satisfies Config;
