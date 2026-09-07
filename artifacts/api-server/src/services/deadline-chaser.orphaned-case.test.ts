/**
 * Tests for the orphaned-case branch of runGlobalEscalationChaser.
 *
 * Covers:
 *   1. A case with overdue tasks but zero case_parties rows triggers a console.warn
 *      containing the case_id and inserts an admin notification titled
 *      'Orphaned case: no parties found'.
 *   2. Calling the chaser a second time within 24 h does NOT insert a duplicate
 *      notification (deduplication guard).
 *   3. With no admin accounts available, the warning still fires and no
 *      notification is inserted.
 *
 * Database-backed tests create isolated data and clean up afterwards. The
 * zero-admin test stubs database responses so it does not mutate shared users.
 */

import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import {
  db,
  usersTable,
  listingsTable,
  offersTable,
  casesTable,
  casePartiesTable,
  notificationsTable,
} from "@workspace/db";
import { eq, inArray, sql, and } from "drizzle-orm";
import { runGlobalEscalationChaser } from "./deadline-chaser";

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function seedUser(overrides: { email: string; role: string }) {
  const [user] = await db
    .insert(usersTable)
    .values({
      email: overrides.email,
      passwordHash: "x",
      firstName: "Test",
      lastName: "User",
      role: overrides.role as any,
    })
    .returning({ id: usersTable.id });
  return user.id;
}

async function seedCase(sellerId: string, buyerId: string) {
  const [listing] = await db
    .insert(listingsTable)
    .values({
      sellerId,
      suburb: "Test Suburb",
      city: "Test City",
      province: "Gauteng",
      propertyType: "freehold",
      erfSize: 300,
      beds: 3,
      baths: 2,
      garages: 1,
      askingPrice: 100000,
      status: "live",
    })
    .returning({ id: listingsTable.id });

  const [offer] = await db
    .insert(offersTable)
    .values({
      listingId: listing.id,
      buyerId,
      sellerId,
      offerPrice: 90000,
      depositAmount: 9000,
      financeType: "bond",
      occupationDate: "2026-09-01",
      status: "accepted",
    })
    .returning({ id: offersTable.id });

  const [txCase] = await db
    .insert(casesTable)
    .values({
      listingId: listing.id,
      offerId: offer.id,
      stage: "attorneys_appointed",
      status: "active",
    })
    .returning({ id: casesTable.id });

  return { caseId: txCase.id, listingId: listing.id, offerId: offer.id };
}

/**
 * Insert a task that is already overdue and has target_days set, so the global
 * escalation chaser will pick it up.  We use raw SQL because target_days may
 * not be modelled on the Drizzle table type.
 */
async function seedOverdueTask(caseId: string, assignedRole = "seller") {
  await db.execute(sql`
    INSERT INTO case_tasks (id, case_id, title, assigned_role, status, due_date, target_days, lane)
    VALUES (
      gen_random_uuid()::text,
      ${caseId},
      'Overdue test task',
      ${assignedRole},
      'pending',
      NOW() - INTERVAL '10 days',
      5,
      ${assignedRole}
    )
  `);
}

// ─── Tracking for cleanup ──────────────────────────────────────────────────────

const created: {
  userIds: string[];
  caseIds: string[];
  listingIds: string[];
  offerIds: string[];
} = { userIds: [], caseIds: [], listingIds: [], offerIds: [] };

function trackUser(id: string) { created.userIds.push(id); return id; }
function trackCase(ids: { caseId: string; listingId: string; offerId: string }) {
  created.caseIds.push(ids.caseId);
  created.listingIds.push(ids.listingId);
  created.offerIds.push(ids.offerId);
  return ids;
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();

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

describe("runGlobalEscalationChaser — orphaned case (no parties)", () => {
  it("still warns and inserts no notifications when there are no admin accounts", async () => {
    const caseId = "case-with-no-admin-accounts";
    const execute = vi.spyOn(db, "execute")
      .mockResolvedValueOnce({ rows: [{
        id: "overdue-task",
        case_id: caseId,
        title: "Overdue test task",
        assigned_role: "seller",
        due_date: new Date(Date.now() - 10 * 86400000),
        target_days: 5,
        health_status: "on_track",
      }] } as any)
      .mockResolvedValueOnce({ rows: [] } as any)
      .mockResolvedValueOnce({ rows: [] } as any);

    await runGlobalEscalationChaser();

    const warnCalls = (console.warn as ReturnType<typeof vi.spyOn>).mock.calls;
    const relevantWarn = warnCalls.find((args) =>
      args.some((a) => typeof a === "string" && a.includes(caseId)),
    );
    expect(relevantWarn).toBeDefined();
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it("emits console.warn containing the case_id and inserts an admin notification", async () => {
    const stamp = `${Date.now()}-${Math.random()}`;
    const adminId = trackUser(await seedUser({ email: `admin-dedup-${stamp}@test.invalid`, role: "admin" }));
    const sellerId = trackUser(await seedUser({ email: `sel-missing-role-${stamp}@test.invalid`, role: "seller" }));
    const buyerId = trackUser(await seedUser({ email: `buy-missing-role-${stamp}@test.invalid`, role: "buyer" }));
    const { caseId } = trackCase(await seedCase(sellerId, buyerId));

    await seedOverdueTask(caseId);
    await runGlobalEscalationChaser();

    const warnCalls = (console.warn as ReturnType<typeof vi.spyOn>).mock.calls;
    const relevantWarn = warnCalls.find((args) =>
      args.some((a) => typeof a === "string" && a.includes(caseId)),
    );
    expect(relevantWarn).toBeDefined();

    const adminNotifs = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.userId, adminId),
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.title, "Orphaned case: no parties found"),
        ),
      );

    expect(adminNotifs).toHaveLength(1);
  });

  it("does not insert a duplicate notification when the chaser runs again within 24 h", async () => {
    const stamp = `${Date.now()}-${Math.random()}`;
    const adminId = trackUser(await seedUser({ email: `admin-dedup-${stamp}@test.invalid`, role: "admin" }));
    const sellerId = trackUser(await seedUser({ email: `sel-missing-role-${stamp}@test.invalid`, role: "seller" }));
    const buyerId = trackUser(await seedUser({ email: `buy-missing-role-${stamp}@test.invalid`, role: "buyer" }));
    const { caseId } = trackCase(await seedCase(sellerId, buyerId));

    await seedOverdueTask(caseId);
    await runGlobalEscalationChaser();

    const afterFirst = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.userId, adminId),
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.title, "Orphaned case: no parties found"),
        ),
      );
    expect(afterFirst).toHaveLength(1);

    await runGlobalEscalationChaser();

    const afterSecond = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.userId, adminId),
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.title, "Orphaned case: no parties found"),
        ),
      );
    expect(afterSecond).toHaveLength(1);
  });
});

describe("runGlobalEscalationChaser — missing responsible role", () => {
  it("alerts admins once for each distinct missing professional role", async () => {
    const stamp = `${Date.now()}-${Math.random()}`;
    const adminId = trackUser(await seedUser({ email: `admin-missing-roles-${stamp}@test.invalid`, role: "admin" }));
    const sellerId = trackUser(await seedUser({ email: `sel-missing-roles-${stamp}@test.invalid`, role: "seller" }));
    const buyerId = trackUser(await seedUser({ email: `buy-missing-roles-${stamp}@test.invalid`, role: "buyer" }));
    const { caseId } = trackCase(await seedCase(sellerId, buyerId));

    await db.insert(casePartiesTable).values({
      caseId,
      userId: buyerId,
      role: "buyer",
      name: "Test Buyer",
      email: `buy-party-missing-roles-${stamp}@test.invalid`,
    });
    await seedOverdueTask(caseId, "transfer_attorney");
    await seedOverdueTask(caseId, "bond_attorney");

    await runGlobalEscalationChaser();

    const adminAlerts = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.userId, adminId),
          eq(notificationsTable.caseId, caseId),
          inArray(notificationsTable.title, [
            "Missing responsible party: transfer_attorney",
            "Missing responsible party: bond_attorney",
          ]),
        ),
      );

    expect(adminAlerts).toHaveLength(2);
    expect(adminAlerts.map((alert) => alert.title).sort()).toEqual([
      "Missing responsible party: bond_attorney",
      "Missing responsible party: transfer_attorney",
    ]);
  });

  it("alerts every admin once across repeated runs without escalating to an unrelated party", async () => {
    const stamp = `${Date.now()}-${Math.random()}`;
    const firstAdminId = trackUser(await seedUser({ email: `admin-one-missing-role-${stamp}@test.invalid`, role: "admin" }));
    const secondAdminId = trackUser(await seedUser({ email: `admin-two-missing-role-${stamp}@test.invalid`, role: "admin" }));
    const sellerId = trackUser(await seedUser({ email: `sel-missing-role-${stamp}@test.invalid`, role: "seller" }));
    const buyerId = trackUser(await seedUser({ email: `buy-missing-role-${stamp}@test.invalid`, role: "buyer" }));
    const { caseId } = trackCase(await seedCase(sellerId, buyerId));

    await db.insert(casePartiesTable).values({
      caseId,
      userId: buyerId,
      role: "buyer",
      name: "Test Buyer",
      email: `buy-party-${stamp}@test.invalid`,
    });
    await seedOverdueTask(caseId, "transfer_attorney");

    await runGlobalEscalationChaser();
    await runGlobalEscalationChaser();

    const buyerEscalations = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.userId, buyerId),
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.title, "SLA reminder: Overdue test task"),
        ),
      );
    expect(buyerEscalations).toHaveLength(0);

    const adminAlerts = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          inArray(notificationsTable.userId, [firstAdminId, secondAdminId]),
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.title, "Missing responsible party: transfer_attorney"),
        ),
      );
    expect(adminAlerts).toHaveLength(2);
    expect(adminAlerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          userId: firstAdminId,
          message: expect.stringContaining("transfer_attorney"),
        }),
        expect.objectContaining({
          userId: secondAdminId,
          message: expect.stringContaining("transfer_attorney"),
        }),
      ]),
    );
  });
});
