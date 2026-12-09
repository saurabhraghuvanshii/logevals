import { defineConfig } from "drizzle-kit";

// Generating migrations only diffs the schema; it never opens the database.
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
});
