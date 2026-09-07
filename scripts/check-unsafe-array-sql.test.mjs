import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  checkDirectories,
  findUnsafeArraySql,
  isExcludedSourcePath,
} from "./check-unsafe-array-sql.mjs";

test("rejects interpolated values cast to PostgreSQL arrays inside ANY()", () => {
  const source = `
    const first = sql\`id = ANY(\${ids}::uuid[])\`;
    const second = sql\`status = ANY(CAST(\${statuses} AS text[]))\`;
  `;

  assert.equal(findUnsafeArraySql(source).length, 2);
});

test("rejects multiline and schema-qualified array casts", () => {
  const source = `
    const query = sql\`
      owner_id = ANY(
        \${ownerIds}
        :: pg_catalog.uuid [ ]
      )
    \`;
  `;

  assert.equal(findUnsafeArraySql(source).length, 1);
});

test("allows typed inArray and explicitly parameterized list construction", () => {
  const source = `
    const typed = inArray(users.id, userIds);
    const list = sql\`id IN (\${sql.join(userIds.map(id => sql\`\${id}\`), sql\`, \`)})\`;
    const array = sql\`id = ANY(ARRAY[\${sql.join(userIds.map(id => sql\`\${id}\`), sql\`, \`)}]::uuid[])\`;
  `;

  assert.deepEqual(findUnsafeArraySql(source), []);
});

test("ignores comments, strings, and unrelated tagged templates", () => {
  const source = `
    // sql\`id = ANY(\${ids}::uuid[])\`
    const explanation = "sql\\\`id = ANY(\\\${ids}::uuid[])\\\`";
    const notSql = other\`id = ANY(\${ids}::uuid[])\`;
  `;

  assert.deepEqual(findUnsafeArraySql(source), []);
});

test("scans unsafe queries in routes, services, scripts, and scheduled jobs", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "unsafe-array-sql-"));
  try {
    const files = [
      "routes/cases.ts",
      "services/reconciler.ts",
      "scripts/reseed.ts",
      "jobs/deadline-chaser.ts",
    ];
    await Promise.all(
      files.map(async (file) => {
        const fileName = path.join(root, file);
        await mkdir(path.dirname(fileName), { recursive: true });
        await writeFile(fileName, "const query = sql`id = ANY(${ids}::uuid[])`;");
      }),
    );

    const findings = await checkDirectories([root]);
    assert.deepEqual(
      findings.map(({ fileName }) => path.relative(root, fileName)).sort(),
      files.sort(),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("deliberately excludes generated output and test fixtures", () => {
  [
    "src/generated/client.ts",
    "src/__generated__/schema.ts",
    "src/services/example.generated.ts",
    "src/services/example.test.ts",
    "src/services/example.spec.tsx",
    "src/fixtures/unsafe-query.ts",
    "src/__fixtures__/unsafe-query.ts",
    "src/test-fixtures/unsafe-query.ts",
  ].forEach((fileName) => assert.equal(isExcludedSourcePath(fileName), true));

  [
    "src/services/deadline-chaser.ts",
    "src/scripts/reconcile-accounts.ts",
    "src/routes/cases.ts",
  ].forEach((fileName) => assert.equal(isExcludedSourcePath(fileName), false));
});