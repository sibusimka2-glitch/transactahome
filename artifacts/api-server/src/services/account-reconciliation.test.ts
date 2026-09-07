import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import * as databaseSchema from "@workspace/db";
import { pool, usersTable } from "@workspace/db";
import {
  ACCOUNT_REFERENCE_POLICIES,
  AccountReconciliationConflictError,
  reconcileCanonicalEmailAccounts,
} from "./account-reconciliation";
import { ensureUserReferenceConstraints } from "../lib/user-reference-constraints";

const schemaName = `reconcile_test_${process.pid}`;
const tables = [
  "users", "listings", "saved_searches", "favorites", "viewing_requests", "offers",
  "case_parties", "case_tasks", "case_documents", "audit_events", "bond_applications",
  "case_issues", "case_archives", "sessions", "otp_codes", "notifications",
  "verification_records",
];
let client: Awaited<ReturnType<typeof pool.connect>>;
let isolatedDb: ReturnType<typeof drizzle>;

function resultRows(result: unknown): any[] {
  return ((result as { rows?: unknown[] }).rows ?? []) as any[];
}

function queryText(query: any): string {
  return query.toQuery({
    casing: { getColumnCasing: (column: { name: string }) => column.name },
    escapeName: (name: string) => `"${name}"`,
    escapeParam: (index: number) => `$${index + 1}`,
    escapeString: (value: string) => `'${value.replaceAll("'", "''")}'`,
  }).sql.replace(/\s+/g, " ").trim();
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

async function seedAccounts() {
  const canonicalEmail = "owner@example.test";
  await isolatedDb.execute(sql`
    INSERT INTO users
      (id, email, password_hash, first_name, last_name, phone, role, capabilities,
       verification_tier, email_verified, phone_verified, popia_consent_at)
    VALUES
      ('survivor', ' Owner@Example.Test ', 'survivor-password', 'Survivor', 'Profile',
       '+27110000001', 'buyer', ARRAY['buyer'], 1, false, true, '2026-02-01'),
      ('duplicate', 'owner@example.test', 'discarded-password', 'Discarded', 'Profile',
       '+27110000002', 'seller', ARRAY['seller'], 2, true, true, '2026-01-01'),
      ('other', 'other@example.test', 'x', 'Other', 'User', NULL, 'buyer',
       ARRAY['buyer'], 0, false, false, NULL)
  `);
  return canonicalEmail;
}

async function seedOwnedRecords() {
  await isolatedDb.execute(sql`
    INSERT INTO listings
      (id, seller_id, suburb, city, property_type, erf_size, beds, baths, asking_price)
    VALUES ('listing', 'duplicate', 'Test', 'Test City', 'freehold', 100, 2, 1, 100000);
    INSERT INTO offers
      (id, listing_id, buyer_id, seller_id, proposed_by, offer_price, deposit_amount,
       finance_type, occupation_date)
    VALUES ('offer', 'listing', 'other', 'duplicate', 'duplicate', 100000, 0, 'cash', '2026-10-01');
    INSERT INTO cases (id, listing_id, offer_id) VALUES ('case', 'listing', 'offer');
  `);
  // cases is not touched by reconciliation, but the cloned fixture table is needed
  // for realistic case-owned rows.
}

async function addCasesTable() {
  await client.query(`CREATE TABLE cases (LIKE public.cases INCLUDING DEFAULTS INCLUDING GENERATED)`);
}

async function snapshot() {
  const result = await isolatedDb.execute(sql`
    SELECT json_build_object(
      'users', (SELECT json_agg(u ORDER BY id) FROM users u),
      'listings', (SELECT json_agg(l ORDER BY id) FROM listings l),
      'offers', (SELECT json_agg(o ORDER BY id) FROM offers o),
      'parties', (SELECT json_agg(p ORDER BY id) FROM case_parties p),
      'verifications', (SELECT json_agg(v ORDER BY id) FROM verification_records v)
    ) AS state
  `);
  return resultRows(result)[0].state;
}

beforeAll(async () => {
  client = await pool.connect();
  isolatedDb = drizzle(client);
});

beforeEach(async () => {
  await rebuildSchema();
  await addCasesTable();
});

afterAll(async () => {
  try {
    await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
  } finally {
    client.release();
  }
});

describe("account reconciliation", () => {
  it("classifies every schema and documented legacy user reference", () => {
    const schemaReferences = Object.values(databaseSchema).flatMap(value => {
      try {
        const config = getTableConfig(value as Parameters<typeof getTableConfig>[0]);
        return config.foreignKeys.flatMap(foreignKey => {
          const reference = foreignKey.reference();
          return reference.foreignTable === usersTable
            ? reference.columns.map(column => `${config.name}.${column.name}`)
            : [];
        });
      } catch {
        return [];
      }
    });
    const legacySoftReferences = ACCOUNT_REFERENCE_POLICIES
      .filter(policy => "legacySoftReference" in policy && policy.legacySoftReference)
      .map(policy => `${policy.table}.${policy.column}`);
    const inventoriedReferences = [...new Set([
      ...schemaReferences,
      ...legacySoftReferences,
    ])].sort();
    const classifiedReferences = ACCOUNT_REFERENCE_POLICIES
      .map(policy => `${policy.table}.${policy.column}`)
      .sort();
    const unclassified = inventoriedReferences.filter(reference =>
      !classifiedReferences.includes(reference),
    );
    const stalePolicies = classifiedReferences.filter(reference =>
      !inventoriedReferences.includes(reference),
    );

    expect(
      unclassified,
      `Account reconciliation has unclassified user reference(s): ${unclassified.join(", ")}. ` +
        "Add each reference to ACCOUNT_REFERENCE_POLICIES with an explicit reconciliation policy.",
    ).toEqual([]);
    expect(
      stalePolicies,
      `Account reconciliation policies refer to missing user reference(s): ${stalePolicies.join(", ")}.`,
    ).toEqual([]);
    expect(new Set(classifiedReferences).size).toBe(ACCOUNT_REFERENCE_POLICIES.length);
  });

  it("keeps every declared reference policy aligned with merge behavior", async () => {
    const statements: string[] = [];
    const tx = {
      execute: async (query: unknown) => {
        const text = queryText(query);
        statements.push(text);
        if (text.includes("SELECT id, email FROM users")) {
          return {
            rows: [
              { id: "survivor", email: "owner@example.test" },
              { id: "duplicate", email: "owner@example.test" },
            ],
          };
        }
        return { rows: [] };
      },
    };
    const contractDb = {
      transaction: async (callback: (executor: typeof tx) => unknown) => callback(tx),
    };

    await reconcileCanonicalEmailAccounts(
      {
        survivorId: "survivor",
        duplicateId: "duplicate",
        canonicalEmail: "owner@example.test",
      },
      contractDb as typeof import("@workspace/db").db,
    );

    const firstMutation = statements.findIndex(statement =>
      /^(UPDATE|DELETE FROM|DELETE FROM \w+ \w+ USING)/.test(statement),
    );
    expect(firstMutation).toBeGreaterThan(-1);

    for (const reference of ACCOUNT_REFERENCE_POLICIES) {
      const tableColumn = `${reference.table}.${reference.column}`;
      if (reference.policy === "reassigned") {
        expect(
          statements,
          `${tableColumn} promises to be reassigned to the survivor`,
        ).toContainEqual(expect.stringMatching(
          new RegExp(`^UPDATE ${reference.table} SET ${reference.column} = \\$1 WHERE ${reference.column} = \\$2$`),
        ));
      } else if (reference.policy === "revoked") {
        expect(
          statements,
          `${tableColumn} promises to be revoked rather than reassigned`,
        ).toContainEqual(expect.stringMatching(
          new RegExp(`^DELETE FROM ${reference.table} WHERE ${reference.column} = \\$1$`),
        ));
      } else if (reference.policy === "conflict-checked") {
        expect(
          statements.slice(0, firstMutation),
          `${tableColumn} promises to be checked before the merge mutates records`,
        ).toContainEqual(expect.stringMatching(
          new RegExp(`FROM ${reference.table} .*\\b${reference.column}\\b`),
        ));
      } else {
        const mutations = statements.filter(statement =>
          statement.startsWith(`UPDATE ${reference.table} `) ||
          statement.startsWith(`DELETE FROM ${reference.table} `),
        );
        expect(
          mutations.some(statement => new RegExp(`\\b${reference.column}\\b`).test(statement)),
          `${tableColumn} promises to retain its historical duplicate-account value`,
        ).toBe(false);
      }
    }
  });

  it("preserves owned records and the survivor profile while revoking discarded credentials", async () => {
    const canonicalEmail = await seedAccounts();
    await seedOwnedRecords();
    await isolatedDb.execute(sql`
      INSERT INTO case_parties (id, case_id, role, user_id, name)
        VALUES ('party', 'case', 'seller', 'duplicate', 'Seller');
      INSERT INTO case_tasks (id, case_id, title, assigned_role, assigned_user_id, lane)
        VALUES ('task', 'case', 'Complete transfer', 'seller', 'duplicate', 'seller');
      INSERT INTO notifications (id, user_id, type, title, message)
        VALUES ('notification', 'duplicate', 'system', 'Update', 'Preserve me');
      INSERT INTO verification_records
        (id, user_id, tier, status, provider, completed_at)
        VALUES ('verification', 'duplicate', '2', 'approved', 'test', now());
      INSERT INTO sessions (id, user_id, token, expires_at) VALUES
        ('survivor-session', 'survivor', 'survivor-token', now() + interval '1 day'),
        ('duplicate-session', 'duplicate', 'duplicate-token', now() + interval '1 day');
      INSERT INTO otp_codes (id, user_id, channel, code, expires_at) VALUES
        ('survivor-otp', 'survivor', 'email', '111111', now() + interval '1 day'),
        ('duplicate-otp', 'duplicate', 'email', '222222', now() + interval '1 day');
    `);

    await reconcileCanonicalEmailAccounts(
      { survivorId: "survivor", duplicateId: "duplicate", canonicalEmail },
      isolatedDb as typeof import("@workspace/db").db,
    );

    const users = resultRows(await isolatedDb.execute(sql`
      SELECT id, email, password_hash, first_name, last_name, phone, role, capabilities,
             verification_tier, email_verified, phone_verified, popia_consent_at
      FROM users ORDER BY id
    `));
    expect(users).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "survivor",
        email: canonicalEmail,
        password_hash: "survivor-password",
        first_name: "Survivor",
        last_name: "Profile",
        phone: "+27110000001",
        role: "buyer",
        capabilities: ["buyer", "seller"],
        verification_tier: 2,
        email_verified: true,
        phone_verified: true,
      }),
    ]));
    expect(users.some(user => user.id === "duplicate")).toBe(false);

    for (const [table, column] of [
      ["listings", "seller_id"], ["offers", "seller_id"], ["offers", "proposed_by"],
      ["case_parties", "user_id"], ["case_tasks", "assigned_user_id"],
      ["notifications", "user_id"], ["verification_records", "user_id"],
    ]) {
      const rows = resultRows(await isolatedDb.execute(
        sql.raw(`SELECT ${column} AS owner FROM ${table}`),
      ));
      expect(rows.map(row => row.owner)).toContain("survivor");
      expect(rows.map(row => row.owner)).not.toContain("duplicate");
    }
    expect(resultRows(await isolatedDb.execute(sql`SELECT token FROM sessions ORDER BY token`)))
      .toEqual([{ token: "survivor-token" }]);
    expect(resultRows(await isolatedDb.execute(sql`SELECT code FROM otp_codes ORDER BY code`)))
      .toEqual([{ code: "111111" }]);

    await expect(isolatedDb.execute(sql`
      INSERT INTO case_tasks (id, case_id, title, assigned_role, assigned_user_id, lane)
      VALUES ('stale-task', 'case', 'Stale write', 'seller', 'duplicate', 'seller')
    `)).rejects.toThrow();
  });

  it.each([
    {
      name: "same-role case parties",
      seed: sql`
        INSERT INTO case_parties (id, case_id, role, user_id, name) VALUES
          ('party-a', 'case', 'seller', 'survivor', 'A'),
          ('party-b', 'case', 'seller', 'duplicate', 'B')
      `,
      type: "case_party_role",
    },
    {
      name: "opposite offer parties",
      seed: sql`
        INSERT INTO offers
          (id, listing_id, buyer_id, seller_id, offer_price, deposit_amount, finance_type, occupation_date)
        VALUES ('conflict-offer', 'listing', 'survivor', 'duplicate', 1, 0, 'cash', '2026-10-01')
      `,
      type: "offer_parties",
    },
    {
      name: "active verification",
      seed: sql`
        INSERT INTO verification_records (id, user_id, tier, status, provider)
        VALUES ('active-verification', 'duplicate', '1', 'processing', 'test')
      `,
      type: "verification_in_progress",
    },
    {
      name: "dual verification identities",
      seed: sql`
        INSERT INTO verification_records (id, user_id, tier, status, provider) VALUES
          ('verification-a', 'survivor', '1', 'approved', 'test'),
          ('verification-b', 'duplicate', '2', 'rejected', 'test')
      `,
      type: "verification_identity",
    },
  ])("rolls back every change for $name conflicts", async ({ seed, type }) => {
    const canonicalEmail = await seedAccounts();
    await seedOwnedRecords();
    await isolatedDb.execute(seed);
    const before = await snapshot();

    let error: unknown;
    try {
      await reconcileCanonicalEmailAccounts(
        { survivorId: "survivor", duplicateId: "duplicate", canonicalEmail },
        isolatedDb as typeof import("@workspace/db").db,
      );
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(AccountReconciliationConflictError);
    expect((error as AccountReconciliationConflictError).conflicts.map(conflict => conflict.type))
      .toContain(type);
    expect(await snapshot()).toEqual(before);
  });
});
