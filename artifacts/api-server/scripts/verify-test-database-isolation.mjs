import { existsSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const fixtureName = `test-database-isolation-${randomUUID()}.test.ts`;
const fixturePath = join(packageRoot, "src", fixtureName);
const markerPath = join(tmpdir(), `${fixtureName}.loaded`);

writeFileSync(
  fixturePath,
  [
    'import { writeFileSync } from "node:fs";',
    'writeFileSync(process.env.TEST_MODULE_MARKER!, "loaded");',
    'throw new Error("Isolation sentinel test module must never load");',
    "",
  ].join("\n"),
);

const cases = [
  {
    name: "missing TEST_DATABASE_URL",
    databaseUrl: "postgresql://developer:dev-secret@db.example.test:5432/transactahome",
    testDatabaseUrl: undefined,
    expectedMessage: "TEST_DATABASE_URL must point to a dedicated test database",
  },
  {
    name: "same database with a different password",
    databaseUrl: "postgresql://developer:dev-secret@db.example.test:5432/transactahome",
    testDatabaseUrl:
      "postgresql://developer:test-secret@db.example.test:5432/transactahome",
    expectedMessage: "TEST_DATABASE_URL must identify a different database",
  },
  {
    name: "same database with a different username",
    databaseUrl: "postgresql://developer:dev-secret@db.example.test:5432/transactahome",
    testDatabaseUrl:
      "postgresql://test_runner:test-secret@db.example.test:5432/transactahome",
    expectedMessage: "TEST_DATABASE_URL must identify a different database",
  },
  {
    name: "same database with different query parameters",
    databaseUrl:
      "postgresql://developer:dev-secret@db.example.test:5432/transactahome?sslmode=require",
    testDatabaseUrl:
      "postgresql://developer:dev-secret@db.example.test:5432/transactahome?application_name=tests",
    expectedMessage: "TEST_DATABASE_URL must identify a different database",
  },
];

try {
  for (const testCase of cases) {
    rmSync(markerPath, { force: true });

    const env = {
      ...process.env,
      DATABASE_URL: testCase.databaseUrl,
      TEST_MODULE_MARKER: markerPath,
    };
    if (testCase.testDatabaseUrl === undefined) {
      delete env.TEST_DATABASE_URL;
    } else {
      env.TEST_DATABASE_URL = testCase.testDatabaseUrl;
    }

    const result = spawnSync(
      "pnpm",
      ["exec", "vitest", "run", `src/${fixtureName}`],
      {
        cwd: packageRoot,
        env,
        encoding: "utf8",
      },
    );
    const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;

    if (result.error) {
      throw new Error(`${testCase.name}: could not start Vitest: ${result.error.message}`);
    }
    if (result.status === 0) {
      throw new Error(`${testCase.name}: Vitest unexpectedly accepted the unsafe setup`);
    }
    if (!output.includes(testCase.expectedMessage)) {
      throw new Error(
        `${testCase.name}: expected "${testCase.expectedMessage}" in Vitest output`,
      );
    }
    if (existsSync(markerPath)) {
      throw new Error(`${testCase.name}: a test module loaded before the safety check`);
    }
  }

  console.log(`Verified ${cases.length} unsafe test database configurations are rejected`);
} finally {
  rmSync(fixturePath, { force: true });
  rmSync(markerPath, { force: true });
}