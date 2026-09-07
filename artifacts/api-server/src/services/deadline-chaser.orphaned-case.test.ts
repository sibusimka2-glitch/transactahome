/**
 * Tests for the orphaned-case branch of runGlobalEscalationChaser.
 *
 * Covers:
 *   1. A case with overdue tasks but zero case_parties rows triggers a console.warn
 *      containing the case_id and inserts an admin notification titled
 *      'Orphaned case: no parties found'.
 *   2. Calling the chaser a second time within 24 h does NOT insert a duplicate
 *      notification (deduplication guard).
 *
 * Runs against the real DATABASE_URL.  Each test creates its own isolated data
 * and cleans up afterwards.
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
    // ON DELETE CASCADE removes case_tasks, case_parties, notifications that
    // reference these cases.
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

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("runGlobalEscalationChaser — orphaned case (no parties)", () => {
  it("emits console.warn containing the case_id and inserts an admin notification", async () => {
    const adminId  = trackUser(await seedUser({ email: `admin-orphan-${Date.now()}@test.invalid`, role: "admin" }));
    const sellerId = trackUser(await seedUser({ email: `sel-orphan-${Date.now()}@test.invalid`,   role: "seller" }));
    const buyerId  = trackUser(await seedUser({ email: `buy-orphan-${Date.now()}@test.invalid`,   role: "buyer" }));

    const { caseId } = trackCase(await seedCase(sellerId, buyerId));

    // Intentionally add NO case_parties rows — this is the orphaned-case scenario.
    await seedOverdueTask(caseId);

    await runGlobalEscalationChaser();

    // ── 1. console.warn must have been called with the case_id ──────────────
    const warnCalls = (console.warn as ReturnType<typeof vi.spyOn>).mock.calls;
    const relevantWarn = warnCalls.find((args) =>
      args.some((a) => typeof a === "string" && a.includes(caseId)),
    );
    expect(relevantWarn).toBeDefined();

    // ── 2. Admin notification must have been inserted ────────────────────────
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
    const adminId  = trackUser(await seedUser({ email: `admin-dedup-${Date.now()}@test.invalid`, role: "admin" }));
    const sellerId = trackUser(await seedUser({ email: `sel-dedup-${Date.now()}@test.invalid`,   role: "seller" }));
    const buyerId  = trackUser(await seedUser({ email: `buy-dedup-${Date.now()}@test.invalid`,   role: "buyer" }));

    const { caseId } = trackCase(await seedCase(sellerId, buyerId));

    // No parties — orphaned case.
    await seedOverdueTask(caseId);

    // First run — notification is created.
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

    // Second run within the same 24 h window — no new row should be added.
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
  it("alerts admins without sending an escalation to an unrelated party", async () => {
    const stamp = `${Date.now()}-${Math.random()}`;
    const adminId = trackUser(await seedUser({ email: `admin-missing-role-${stamp}@test.invalid`, role: "admin" }));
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
          eq(notificationsTable.userId, adminId),
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.title, "Missing responsible party: transfer_attorney"),
        ),
      );
    expect(adminAlerts).toHaveLength(1);
    expect(adminAlerts[0]?.message).toContain("transfer_attorney");
  });
});
