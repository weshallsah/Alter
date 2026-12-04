import { defineConfig } from "drizzle-kit";

// Used by `drizzle-kit generate` only, which reads the schema and needs no database.
// Applying migrations is done by src/migrate.ts.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./drizzle",
});
