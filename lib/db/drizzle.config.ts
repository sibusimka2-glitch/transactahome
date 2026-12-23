import { defineConfig } from "drizzle-kit";
import path from "path";

function databaseIdentity(connectionString: string): string {
  const url = new URL(connectionString);
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("Database URL must use the postgres protocol");
  }

  return [
    url.hostname.toLowerCase(),
    url.port || "5432",
    decodeURIComponent(url.username),
    decodeURIComponent(url.pathname),
  ].join("|");
}

const isTestDatabase = process.env.DRIZZLE_DATABASE_TARGET === "test";
const databaseUrl = isTestDatabase
  ? process.env.TEST_DATABASE_URL
  : process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error(
    isTestDatabase
      ? "TEST_DATABASE_URL must point to the dedicated test database before its schema can be prepared"
      : "DATABASE_URL must be set; ensure the database is provisioned",
  );
}

if (
  isTestDatabase &&
  process.env.DATABASE_URL &&
  databaseIdentity(databaseUrl) === databaseIdentity(process.env.DATABASE_URL)
) {
  throw new Error(
    "TEST_DATABASE_URL must identify a different database from DATABASE_URL before its schema can be prepared",
  );
}

export default defineConfig({
  schema: path.relative(process.cwd(), path.join(__dirname, "./src/schema/index.ts")),
  out: path.relative(process.cwd(), path.join(__dirname, "./migrations")),
  dialect: "postgresql",
  dbCredentials: {
    url: databaseUrl,
  },
});
