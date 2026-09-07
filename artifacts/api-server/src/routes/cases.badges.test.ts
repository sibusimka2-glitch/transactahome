/**
 * Integration tests: bond status and health badge values after a fresh case load.
 *
 * Regression guard for the silent-default bug where Drizzle dropped columns
 * not declared in its schema, causing bondApplicationStatus / healthStatus /
 * suspensiveDeadline to return hardcoded defaults instead of real DB values.
 *
 * Each test writes non-default values directly to the DB, calls the real
 * HTTP route, and asserts the API response reflects those values.
 *
 * Runs against the dedicated TEST_DATABASE_URL. Each test creates isolated rows and
 * cleans up in afterEach.
 */

import { describe, it, expect, afterEach } from "vitest";
import supertest from "supertest";
import {
  db,
  usersTable,
  sessionsTable,
  listingsTable,
  offersTable,
  casesTable,
  caseArchivesTable,
  casePartiesTable,
  caseTasksTable,
} from "@workspace/db";
import { eq, inArray, sql } from "drizzle-orm";
import app from "../app";

// ─── Tracking for cleanup ──────────────────────────────────────────────────────

const created: {
  userIds: string[];
  caseIds: string[];
  listingIds: string[];
  offerIds: string[];
} = { userIds: [], caseIds: [], listingIds: [], offerIds: [] };

afterEach(async () => {
  // Delete in reverse FK order.  Sessions cascade from users (onDelete: cascade),
  // so deleting users is sufficient — no need to delete sessions explicitly.
  // Case-children (parties, tasks, audit_events, notifications) cascade from cases.
  if (created.caseIds.length) {
    await db.delete(casesTable).where(inArray(casesTable.id, created.caseIds));
  }
  if (created.offerIds.length) {
    await db.delete(offersTable).where(inArray(offersTable.id, created.offerIds));
  }
  if (created.listingIds.length) {
    await db.delete(listingsTable).where(inArray(listingsTable.id, created.listingIds));
  }
  if (created.userIds.length) {
    await db.delete(usersTable).where(inArray(usersTable.id, created.userIds));
  }

  created.userIds.length = 0;
  created.caseIds.length = 0;
  created.listingIds.length = 0;
  created.offerIds.length = 0;
});

// ─── Seed helpers ──────────────────────────────────────────────────────────────

async function seedAdmin(tag: string) {
  const email = `admin-badges-${tag}-${Date.now()}@test.invalid`;
  const [user] = await db
    .insert(usersTable)
    .values({ email, passwordHash: "x", firstName: "Admin", lastName: "Test", role: "admin" as any })
    .returning({ id: usersTable.id });
  created.userIds.push(user.id);

  const token = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour from now
  await db.insert(sessionsTable).values({ userId: user.id, token, expiresAt });
  // Session cascades from the user row — no need to track it separately.

  return { userId: user.id, token };
}

async function seedListingOfferCase(
  sellerId: string,
  buyerId: string,
  caseOverrides: Record<string, unknown> = {},
) {
  const [listing] = await db
    .insert(listingsTable)
    .values({
      sellerId,
      suburb: "Badge Test Suburb",
      city: "Test City",
      province: "Gauteng",
      propertyType: "freehold",
      erfSize: 300,
      beds: 3,
      baths: 2,
      garages: 1,
      askingPrice: 1_000_000,
      status: "live",
    })
    .returning({ id: listingsTable.id });
  created.listingIds.push(listing.id);

  const [offer] = await db
    .insert(offersTable)
    .values({
      listingId: listing.id,
      buyerId,
      sellerId,
      offerPrice: 900_000,
      depositAmount: 90_000,
      financeType: "bond",
      occupationDate: "2026-09-01",
      status: "accepted",
    })
    .returning({ id: offersTable.id });
  created.offerIds.push(offer.id);

  // Insert the case with Drizzle — columns already declared in schema so
  // drizzle will include them in the INSERT.
  const [txCase] = await db
    .insert(casesTable)
    .values({
      listingId: listing.id,
      offerId: offer.id,
      stage: "bond_application",
      status: "active",
      // Non-default badge values to assert against:
      ...(caseOverrides as any),
    })
    .returning({ id: casesTable.id });
  created.caseIds.push(txCase.id);

  return { caseId: txCase.id, listingId: listing.id, offerId: offer.id };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("GET /api/cases/:caseId — badge columns round-trip", () => {
  /**
   * The core regression test: if Drizzle drops any of the three columns from
   * its SELECT projection, the response will contain the default ("not_started" /
   * "on_track" / null) instead of the values we wrote.
   */
  it("returns the correct bondApplicationStatus, healthStatus, and suspensiveDeadline written to the DB", async () => {
    const { userId: sellerId, token } = await seedAdmin("case-badges-a");

    // Seed a second user as buyer (admin already exists for the session)
    const [buyer] = await db
      .insert(usersTable)
      .values({ email: `buyer-b-${Date.now()}@test.invalid`, passwordHash: "x", firstName: "Buyer", lastName: "B", role: "buyer" as any })
      .returning({ id: usersTable.id });
    created.userIds.push(buyer.id);

    const { caseId } = await seedListingOfferCase(sellerId, buyer.id, {
      bondApplicationStatus: "submitted",
      healthStatus: "at_risk",
      suspensiveDeadline: "2026-08-15",
    });

    const res = await supertest(app)
      .get(`/api/cases/${caseId}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    // These are the non-default values we explicitly wrote — any regression that
    // causes Drizzle to drop the column will return the default instead.
    expect(res.body.bondApplicationStatus).toBe("submitted");
    expect(res.body.healthStatus).toBe("at_risk");
    expect(res.body.suspensiveDeadline).toBe("2026-08-15");
  });

  it("returns the default badge values when none have been overridden", async () => {
    const { userId: sellerId, token } = await seedAdmin("case-badges-b");

    const [buyer] = await db
      .insert(usersTable)
      .values({ email: `buyer-c-${Date.now()}@test.invalid`, passwordHash: "x", firstName: "Buyer", lastName: "C", role: "buyer" as any })
      .returning({ id: usersTable.id });
    created.userIds.push(buyer.id);

    // No overrides — insert with schema defaults
    const { caseId } = await seedListingOfferCase(sellerId, buyer.id);

    const res = await supertest(app)
      .get(`/api/cases/${caseId}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(res.body.bondApplicationStatus).toBe("not_started");
    expect(res.body.healthStatus).toBe("on_track");
    expect(res.body.suspensiveDeadline).toBeNull();
  });

  it("reflects a badge update written directly via SQL without going through the API", async () => {
    // Simulates a background job or migration that updates the column via raw SQL
    // to confirm the read path is not hardcoding defaults from the application layer.
    const { userId: sellerId, token } = await seedAdmin("case-badges-c");

    const [buyer] = await db
      .insert(usersTable)
      .values({ email: `buyer-d-${Date.now()}@test.invalid`, passwordHash: "x", firstName: "Buyer", lastName: "D", role: "buyer" as any })
      .returning({ id: usersTable.id });
    created.userIds.push(buyer.id);

    const { caseId } = await seedListingOfferCase(sellerId, buyer.id);

    // Update via raw SQL — bypasses Drizzle ORM entirely
    await db.execute(sql`
      UPDATE cases
      SET bond_application_status = 'granted',
          health_status            = 'delayed',
          suspensive_deadline      = '2026-07-31'
      WHERE id = ${caseId}
    `);

    const res = await supertest(app)
      .get(`/api/cases/${caseId}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(res.body.bondApplicationStatus).toBe("granted");
    expect(res.body.healthStatus).toBe("delayed");
    expect(res.body.suspensiveDeadline).toBe("2026-07-31");
  });
});

describe("GET /api/cases — badge columns round-trip", () => {
  it("returns the stored bondApplicationStatus and healthStatus for a listed case", async () => {
    const { userId: sellerId, token } = await seedAdmin("case-list-badges");

    const [buyer] = await db
      .insert(usersTable)
      .values({ email: `buyer-list-${Date.now()}@test.invalid`, passwordHash: "x", firstName: "Buyer", lastName: "List", role: "buyer" as any })
      .returning({ id: usersTable.id });
    created.userIds.push(buyer.id);

    const { caseId } = await seedListingOfferCase(sellerId, buyer.id, {
      bondApplicationStatus: "submitted",
      healthStatus: "at_risk",
    });

    await db.insert(casePartiesTable).values({
      caseId,
      role: "seller",
      userId: sellerId,
      name: "Admin Test",
      email: `admin-case-party-${caseId}@test.invalid`,
      status: "active",
    });

    const res = await supertest(app)
      .get("/api/cases")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    const listedCase = res.body.find((item: any) => item.id === caseId);
    expect(listedCase).toBeDefined();
    expect(listedCase.bondApplicationStatus).toBe("submitted");
    expect(listedCase.healthStatus).toBe("at_risk");
  });

  it("reflects badge updates written directly via SQL for a listed case", async () => {
    const { userId: sellerId, token } = await seedAdmin("case-list-sql-badges");

    const [buyer] = await db
      .insert(usersTable)
      .values({
        email: `buyer-list-sql-${Date.now()}@test.invalid`,
        passwordHash: "x",
        firstName: "Buyer",
        lastName: "SQL",
        role: "buyer" as any,
      })
      .returning({ id: usersTable.id });
    created.userIds.push(buyer.id);

    const { caseId } = await seedListingOfferCase(sellerId, buyer.id);

    await db.insert(casePartiesTable).values({
      caseId,
      role: "seller",
      userId: sellerId,
      name: "Admin Test",
      email: `admin-case-party-sql-${caseId}@test.invalid`,
      status: "active",
    });

    await db.execute(sql`
      UPDATE cases
      SET bond_application_status = 'granted',
          health_status = 'delayed'
      WHERE id = ${caseId}
    `);

    const res = await supertest(app)
      .get("/api/cases")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    const listedCase = res.body.find((item: any) => item.id === caseId);
    expect(listedCase).toBeDefined();
    expect(listedCase.bondApplicationStatus).toBe("granted");
    expect(listedCase.healthStatus).toBe("delayed");
  });

  it("reflects direct SQL badge updates when archived cases are included", async () => {
    const { userId: sellerId, token } = await seedAdmin("archived-case-list-sql-badges");

    const [buyer] = await db
      .insert(usersTable)
      .values({
        email: `buyer-archived-list-sql-${Date.now()}@test.invalid`,
        passwordHash: "x",
        firstName: "Buyer",
        lastName: "Archived SQL",
        role: "buyer" as any,
      })
      .returning({ id: usersTable.id });
    created.userIds.push(buyer.id);

    const { caseId } = await seedListingOfferCase(sellerId, buyer.id);

    await db.insert(casePartiesTable).values({
      caseId,
      role: "seller",
      userId: sellerId,
      name: "Admin Test",
      email: `admin-archived-case-party-sql-${caseId}@test.invalid`,
      status: "active",
    });
    await db.insert(caseArchivesTable).values({ caseId, userId: sellerId });

    await db.execute(sql`
      UPDATE cases
      SET bond_application_status = 'granted',
          health_status = 'delayed'
      WHERE id = ${caseId}
    `);

    const res = await supertest(app)
      .get("/api/cases")
      .query({ includeArchived: "true" })
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    const listedCase = res.body.find((item: any) => item.id === caseId);
    expect(listedCase).toBeDefined();
    expect(listedCase.isArchived).toBe(true);
    expect(listedCase.bondApplicationStatus).toBe("granted");
    expect(listedCase.healthStatus).toBe("delayed");
  });
});

describe("GET /api/cases/:caseId/tasks — targetDays round-trip", () => {
  it("returns the correct targetDays value written to the DB for a case task", async () => {
    const { userId: sellerId, token } = await seedAdmin("task-target-a");

    const [buyer] = await db
      .insert(usersTable)
      .values({ email: `buyer-e-${Date.now()}@test.invalid`, passwordHash: "x", firstName: "Buyer", lastName: "E", role: "buyer" as any })
      .returning({ id: usersTable.id });
    created.userIds.push(buyer.id);

    const { caseId } = await seedListingOfferCase(sellerId, buyer.id);

    // Insert a task with a non-null targetDays value
    await db.insert(caseTasksTable).values({
      caseId,
      title: "Test badge task",
      description: "Regression guard for targetDays column",
      assignedRole: "seller",
      lane: "seller",
      status: "pending",
      targetDays: 14,
    });

    const res = await supertest(app)
      .get(`/api/cases/${caseId}/tasks`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);

    const task = res.body.find((t: any) => t.title === "Test badge task");
    expect(task).toBeDefined();
    expect(task.targetDays).toBe(14);
  });

  it("returns null for targetDays when it was not set on a task", async () => {
    const { userId: sellerId, token } = await seedAdmin("task-target-b");

    const [buyer] = await db
      .insert(usersTable)
      .values({ email: `buyer-f-${Date.now()}@test.invalid`, passwordHash: "x", firstName: "Buyer", lastName: "F", role: "buyer" as any })
      .returning({ id: usersTable.id });
    created.userIds.push(buyer.id);

    const { caseId } = await seedListingOfferCase(sellerId, buyer.id);

    // Insert a task with no targetDays (should be null)
    await db.insert(caseTasksTable).values({
      caseId,
      title: "Task without target days",
      assignedRole: "seller",
      lane: "seller",
      status: "pending",
      // targetDays omitted → defaults to null in DB
    });

    const res = await supertest(app)
      .get(`/api/cases/${caseId}/tasks`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    const task = res.body.find((t: any) => t.title === "Task without target days");
    expect(task).toBeDefined();
    expect(task.targetDays).toBeNull();
  });

  it("reflects a targetDays update written directly via SQL without going through the API", async () => {
    const { userId: sellerId, token } = await seedAdmin("task-target-c");

    const [buyer] = await db
      .insert(usersTable)
      .values({ email: `buyer-g-${Date.now()}@test.invalid`, passwordHash: "x", firstName: "Buyer", lastName: "G", role: "buyer" as any })
      .returning({ id: usersTable.id });
    created.userIds.push(buyer.id);

    const { caseId } = await seedListingOfferCase(sellerId, buyer.id);

    // Insert task without targetDays, then set it via raw SQL
    const [task] = await db
      .insert(caseTasksTable)
      .values({
        caseId,
        title: "Raw SQL target days task",
        assignedRole: "seller",
        lane: "seller",
        status: "pending",
      })
      .returning({ id: caseTasksTable.id });

    await db.execute(sql`
      UPDATE case_tasks SET target_days = 30 WHERE id = ${task.id}
    `);

    const res = await supertest(app)
      .get(`/api/cases/${caseId}/tasks`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    const found = res.body.find((t: any) => t.title === "Raw SQL target days task");
    expect(found).toBeDefined();
    expect(found.targetDays).toBe(30);
  });
});
