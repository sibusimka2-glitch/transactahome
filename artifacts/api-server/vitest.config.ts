import { defineConfig } from "vitest/config";

function databaseIdentity(connectionString: string): string {
  const url = new URL(connectionString);
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("Test database URL must use the postgres protocol");
  }

  return [
    url.hostname.toLowerCase(),
    url.port || "5432",
    decodeURIComponent(url.username),
    decodeURIComponent(url.pathname),
  ].join("|");
}

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error(
    "TEST_DATABASE_URL must point to a dedicated test database before API tests can run",
  );
}

if (
  process.env.DATABASE_URL &&
  databaseIdentity(testDatabaseUrl) === databaseIdentity(process.env.DATABASE_URL)
) {
  throw new Error(
    "TEST_DATABASE_URL must identify a different database from DATABASE_URL",
  );
}

// @workspace/db reads DATABASE_URL when it is first imported. Vitest loads this
// config before test modules, so all application code uses the dedicated test DB.
process.env.DATABASE_URL = testDatabaseUrl;

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    testTimeout: 30000,
    hookTimeout: 30000,
    include: ["src/**/*.test.ts"],
  },
});
