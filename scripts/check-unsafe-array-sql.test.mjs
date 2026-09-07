import assert from "node:assert/strict";
import test from "node:test";
import { findUnsafeArraySql } from "./check-unsafe-array-sql.mjs";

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