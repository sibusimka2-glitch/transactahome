import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { pool } from "@workspace/db";
import { ensureTables } from "./ensure-tables";
import { prepareExplicitReseed, runExplicitReseed } from "../seed";

const schemaName = `reseed_task_index_test_${process.pid}`;
const tables = [
  "users", "listings", "media_assets", "compliance_items", "verification_records",
  "saved_searches", "favorites", "viewing_requests", "offers", "cases",
  "case_parties", "case_tasks", "case_documents", "audit_events", "notifications",
  "suburb_market_stats", "otp_codes", "sessions", "bond_applications",
  "lender_offers", "clearance_requests", "case_issues", "case_archives",
];

let client: Awaited<ReturnType<typeof pool.connect>>;
let isolatedDb: ReturnType<typeof drizzle>;

function rows(result: unknown): any[] {
  return ((result as { rows?: unknown[] }).rows ?? []) as any[];
}

async function rebuildSchema() {
  await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
  await pool.query(`CREATE SCHEMA "${schemaName}"`);
  for (const table of tables) {
    await pool.query(
      `CREATE TABLE "${schemaName}"."${table}" (LIKE public."${table}" INCLUDING DEFAULTS INCLUDING GENERATED)`,
    );
  }
  await pool.query(`ALTER TABLE "${schemaName}".users ADD PRIMARY KEY (id)`);
  await client.query(`SET search_path TO "${schemaName}"`);
}

async function insertDuplicateActiveTasks() {
  await isolatedDb.execute(sql`
    INSERT INTO case_tasks (id, case_id, title, assigned_role, lane, status)
    VALUES
      ('duplicate-a', 'dirty-case', 'Upload identity document', 'buyer', 'buyer', 'pending'),
      ('duplicate-b', 'dirty-case', 'Upload identity document', 'buyer', 'buyer', 'completed')
  `);
}

beforeAll(async () => {
  client = await pool.connect();
  isolatedDb = drizzle(client);
});

beforeEach(rebuildSchema);

afterAll(async () => {
  try {
    await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
  } finally {
    client.release();
  }
});

describe("case task uniqueness during database preparation", () => {
  it("wipes duplicate active tasks before the explicit reseed recreates the unique index", async () => {
    await insertDuplicateActiveTasks();

    await expect(prepareExplicitReseed(isolatedDb as typeof import("@workspace/db").db))
      .resolves.toBeUndefined();

    expect(rows(await isolatedDb.execute(sql`SELECT id FROM case_tasks`))).toHaveLength(0);
    expect(rows(await isolatedDb.execute(sql`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = current_schema()
        AND indexname = 'case_tasks_case_id_title_active_unique'
    `))).toHaveLength(1);
  });

  it("ordinary startup reports dirty active tasks without cancelling or deleting history", async () => {
    await insertDuplicateActiveTasks();

    await expect(ensureTables(isolatedDb as typeof import("@workspace/db").db))
      .rejects.toThrow();

    expect(rows(await isolatedDb.execute(sql`
      SELECT id, status
      FROM case_tasks
      ORDER BY id
    `))).toEqual([
      { id: "duplicate-a", status: "pending" },
      { id: "duplicate-b", status: "completed" },
    ]);
  });

  it("restores the previous database state when reseeding fails after preparation", async () => {
    await isolatedDb.execute(sql`
      INSERT INTO users (id, email, password_hash, first_name, last_name, role)
      VALUES ('existing-user', 'existing@example.test', 'hash', 'Existing', 'User', 'individual')
    `);

    await expect(runExplicitReseed(
      isolatedDb as typeof import("@workspace/db").db,
      () => { throw new Error("forced mid-seed failure"); },
    )).rejects.toThrow("forced mid-seed failure");

    expect(rows(await isolatedDb.execute(sql`
      SELECT id, email FROM users ORDER BY id
    `))).toEqual([{ id: "existing-user", email: "existing@example.test" }]);
  });
});