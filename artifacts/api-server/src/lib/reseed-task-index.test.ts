import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { pool } from "@workspace/db";
import {
  DuplicateCasePartyRoleError,
  ensureTables,
  listDuplicateCasePartyRoles,
} from "./ensure-tables";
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

async function insertDuplicateCaseParties() {
  await isolatedDb.execute(sql`
    INSERT INTO case_parties (id, case_id, role, user_id, name, email, status)
    VALUES
      ('party-a', 'dirty-case', 'transfer_attorney', 'attorney-a', 'Attorney A', 'a@example.test', 'active'),
      ('party-b', 'dirty-case', 'transfer_attorney', 'attorney-b', 'Attorney B', 'b@example.test', 'accepted'),
      ('party-removed', 'dirty-case', 'transfer_attorney', 'attorney-old', 'Attorney Old', 'old@example.test', 'removed'),
      ('party-other-role', 'dirty-case', 'bond_attorney', 'bond-attorney', 'Bond Attorney', 'bond@example.test', 'active')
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

describe("case party uniqueness during database preparation", () => {
  it("reports every conflicting case role and only its non-removed assignments", async () => {
    await insertDuplicateCaseParties();

    await expect(listDuplicateCasePartyRoles(isolatedDb as typeof import("@workspace/db").db))
      .resolves.toEqual([
        {
          caseId: "dirty-case",
          role: "transfer_attorney",
          parties: [
            {
              id: "party-a",
              userId: "attorney-a",
              name: "Attorney A",
              email: "a@example.test",
              status: "active",
              createdAt: expect.anything(),
            },
            {
              id: "party-b",
              userId: "attorney-b",
              name: "Attorney B",
              email: "b@example.test",
              status: "accepted",
              createdAt: expect.anything(),
            },
          ],
        },
      ]);
  });

  it("blocks index creation with explicit guidance and leaves assignments unchanged", async () => {
    await insertDuplicateCaseParties();

    let error: unknown;
    try {
      await ensureTables(isolatedDb as typeof import("@workspace/db").db);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(DuplicateCasePartyRoleError);
    expect((error as Error).message).toContain("case dirty-case, role transfer_attorney");
    expect((error as Error).message).toContain("party-a");
    expect((error as Error).message).toContain("party-b");
    expect((error as Error).message).toContain("No party assignments were changed.");
    expect((error as Error).message).toContain("mark every other historical assignment");

    expect(rows(await isolatedDb.execute(sql`
      SELECT id, status
      FROM case_parties
      WHERE case_id = 'dirty-case'
      ORDER BY id
    `))).toEqual([
      { id: "party-a", status: "active" },
      { id: "party-b", status: "accepted" },
      { id: "party-other-role", status: "active" },
      { id: "party-removed", status: "removed" },
    ]);
    expect(rows(await isolatedDb.execute(sql`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = current_schema()
        AND indexname = 'case_parties_case_id_role_active_unique'
    `))).toHaveLength(0);
  });

  it("applies the index after an operator explicitly removes the losing assignment", async () => {
    await insertDuplicateCaseParties();
    await isolatedDb.execute(sql`
      UPDATE case_parties
      SET status = 'removed'
      WHERE id = 'party-b'
    `);

    await expect(ensureTables(isolatedDb as typeof import("@workspace/db").db)).resolves.toBeUndefined();

    expect(rows(await isolatedDb.execute(sql`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = current_schema()
        AND indexname = 'case_parties_case_id_role_active_unique'
    `))).toHaveLength(1);
  });
});