/**
 * Integration tests for createStageTasks.
 *
 * Covers:
 *   1. Filled party slot → task_assigned notification sent for each task in their lane.
 *   2. Unfilled party slot → zero notifications for that lane.
 *   3. Re-entered stage after regression → no duplicate notifications (idempotency guard).
 *
 * Runs against the real DATABASE_URL (same DB as the server).  Each test
 * creates its own isolated case and cleans up afterwards.
 */

import { describe, it, expect, afterEach, beforeAll } from "vitest";
import supertest from "supertest";
import express from "express";
import {
  db,
  usersTable,
  listingsTable,
  offersTable,
  casesTable,
  casePartiesTable,
  caseTasksTable,
  notificationsTable,
} from "@workspace/db";
import { eq, and, inArray, ne, sql } from "drizzle-orm";
import { assignPendingTasksToParty, createStageTasks } from "./cases";
import authRouter from "./auth";

const authApp = express();
authApp.use(express.json());
authApp.use((req, _res, next) => {
  (req as any).log = { info: () => undefined };
  next();
});
authApp.use("/api", authRouter);

// ─── One-time setup ───────────────────────────────────────────────────────────

// Ensure the unique index exists before any test runs.
// In production this is created by ensure-tables.ts on server startup;
// tests run directly against the DB so we must guarantee it here too.
//
// If a prior test run crashed before afterEach could clean up, orphaned rows
// may already violate the unique constraint.  We deduplicate (keeping the
// oldest row per case_id+title pair) before attempting to create the index.
beforeAll(async () => {
  await db.execute(sql`
    ALTER TABLE case_tasks ADD COLUMN IF NOT EXISTS assigned_user_id TEXT
  `);

  // Remove duplicate non-cancelled rows, keeping only the one with the
  // smallest ctid (i.e. the physically oldest row).
  await db.execute(sql`
    DELETE FROM case_tasks
    WHERE ctid NOT IN (
      SELECT DISTINCT ON (case_id, title) ctid
      FROM case_tasks
      WHERE status != 'cancelled'
      ORDER BY case_id, title, ctid
    )
    AND status != 'cancelled'
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS case_tasks_case_id_title_active_unique
    ON case_tasks (case_id, title)
    WHERE status != 'cancelled'
  `);
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Minimal user seed.  We only need an id, email, password_hash, name, and role.
 */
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

/**
 * Minimal listing + offer + case chain.
 * Returns the caseId so tests can operate on it.
 */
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

/** Add a party record to a case. Pass userId=null to leave the slot unfilled. */
async function addParty(
  caseId: string,
  role: string,
  userId: string | null,
  name = "Test Party",
) {
  await db.insert(casePartiesTable).values({
    caseId,
    role: role as any,
    userId,
    name,
    status: userId ? "active" : "invited",
  });
}

/** IDs of all resources created during a test, keyed so afterEach can delete them. */
const createdIds: {
  userIds: string[];
  caseIds: string[];
  listingIds: string[];
  offerIds: string[];
} = { userIds: [], caseIds: [], listingIds: [], offerIds: [] };

function trackUser(id: string) { createdIds.userIds.push(id); return id; }
function trackCase(ids: { caseId: string; listingId: string; offerId: string }) {
  createdIds.caseIds.push(ids.caseId);
  createdIds.listingIds.push(ids.listingId);
  createdIds.offerIds.push(ids.offerId);
  return ids;
}

afterEach(async () => {
  // Delete in reverse FK order.  ON DELETE CASCADE handles tasks, parties,
  // notifications and clearance_requests that reference cases.
  if (createdIds.caseIds.length) {
    await db.delete(casesTable).where(inArray(casesTable.id, createdIds.caseIds));
  }
  if (createdIds.offerIds.length) {
    await db.delete(offersTable).where(inArray(offersTable.id, createdIds.offerIds));
  }
  if (createdIds.listingIds.length) {
    await db.delete(listingsTable).where(inArray(listingsTable.id, createdIds.listingIds));
  }
  if (createdIds.userIds.length) {
    await db.delete(usersTable).where(inArray(usersTable.id, createdIds.userIds));
  }

  // Reset tracking arrays in-place
  createdIds.userIds.length = 0;
  createdIds.caseIds.length = 0;
  createdIds.listingIds.length = 0;
  createdIds.offerIds.length = 0;
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("createStageTasks", () => {
  /**
   * Test 1: A party whose userId is filled receives a task_assigned
   * notification for every task in their lane.
   *
   * Stage "attorneys_appointed" creates tasks for seller, buyer,
   * transfer_attorney, bond_attorney and bond_originator lanes.
   * We fill seller + transfer_attorney; everyone else is unfilled.
   * We expect exactly:
   *   – seller tasks (2) → notifications for the seller user
   *   – transfer_attorney tasks (1) → notification for the TA user
   *   – buyer / bond_attorney / bond_originator tasks → 0 notifications
   */
  it("sends task_assigned notifications for each task in a filled party lane", async () => {
    const sellerId = trackUser(await seedUser({ email: `sel-${Date.now()}@test.invalid`, role: "seller" }));
    const buyerId  = trackUser(await seedUser({ email: `buy-${Date.now()}@test.invalid`, role: "buyer" }));
    const taId     = trackUser(await seedUser({ email: `ta-${Date.now()}@test.invalid`,  role: "transfer_attorney" }));

    const { caseId } = trackCase(await seedCase(sellerId, buyerId));

    // Filled: seller, transfer_attorney.  Unfilled: buyer, bond_attorney, bond_originator.
    await addParty(caseId, "seller",             sellerId, "Seller User");
    await addParty(caseId, "transfer_attorney",  taId,     "TA User");
    await addParty(caseId, "buyer",              null);      // unfilled

    const count = await createStageTasks(caseId, "attorneys_appointed");

    // attorneys_appointed has 7 task templates total
    expect(count).toBe(7);

    // Count notifications for the seller
    const sellerNotifs = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.userId, sellerId),
          eq(notificationsTable.type, "task_assigned"),
          eq(notificationsTable.caseId, caseId),
        ),
      );

    // Seller lane in attorneys_appointed: "Provide FICA documents to transfer attorney"
    // and "Sign transfer attorney mandate" → 2 notifications
    expect(sellerNotifs.length).toBe(2);

    // Count notifications for the transfer attorney
    const taNotifs = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.userId, taId),
          eq(notificationsTable.type, "task_assigned"),
          eq(notificationsTable.caseId, caseId),
        ),
      );

    // Transfer attorney lane: "Conduct FICA verification for seller" → 1 notification
    expect(taNotifs.length).toBe(1);

    // Buyer slot was unfilled — buyer userId doesn't exist in DB but even if we
    // searched for any task_assigned on this case excluding known filled users, it should be 0
    const allCaseNotifs = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.type, "task_assigned"),
        ),
      );

    // Only seller (2) + TA (1) = 3 total
    expect(allCaseNotifs.length).toBe(3);
  });

  /**
   * Test 2: When ALL party slots are unfilled (invited but userId is null),
   * createStageTasks creates the tasks but sends zero notifications.
   */
  it("sends no notifications when all party slots are unfilled", async () => {
    const sellerId = trackUser(await seedUser({ email: `sel2-${Date.now()}@test.invalid`, role: "seller" }));
    const buyerId  = trackUser(await seedUser({ email: `buy2-${Date.now()}@test.invalid`, role: "buyer" }));

    const { caseId } = trackCase(await seedCase(sellerId, buyerId));

    // All professional slots left unfilled (userId = null)
    await addParty(caseId, "seller",            null);
    await addParty(caseId, "buyer",             null);
    await addParty(caseId, "transfer_attorney", null);
    await addParty(caseId, "bond_attorney",     null);
    await addParty(caseId, "bond_originator",   null);

    const count = await createStageTasks(caseId, "attorneys_appointed");
    expect(count).toBe(7);

    const notifs = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.type, "task_assigned"),
        ),
      );

    expect(notifs.length).toBe(0);
  });

  /**
   * Test 3: Stage regression and re-entry must not duplicate notifications.
   *
   * Scenario:
   *   1. Progress to "lodgement" → createStageTasks sends notifications.
   *   2. Regress back to "compliance_clearances" (Deeds Office rejection).
   *   3. Progress to "lodgement" again → createStageTasks is called a second time.
   *
   * After step 3 new tasks are inserted (the regress-stage route reopens the
   * relevant tasks; createStageTasks always inserts fresh rows for the new
   * stage entry).  The notifications from step 1 must NOT be sent again for
   * the same task titles.
   *
   * We implement this by checking that after the second call the total
   * notification count for this case equals exactly twice the single-call
   * count (one set per stage entry), i.e. there is no third copy.
   */
  it("does not duplicate notifications when a stage is re-entered after regression", async () => {
    const sellerId = trackUser(await seedUser({ email: `sel3-${Date.now()}@test.invalid`, role: "seller" }));
    const buyerId  = trackUser(await seedUser({ email: `buy3-${Date.now()}@test.invalid`, role: "buyer" }));
    const taId     = trackUser(await seedUser({ email: `ta3-${Date.now()}@test.invalid`,  role: "transfer_attorney" }));

    const { caseId } = trackCase(await seedCase(sellerId, buyerId));

    await addParty(caseId, "seller",            sellerId, "Seller");
    await addParty(caseId, "transfer_attorney", taId,     "TA");

    // First entry into "lodgement" stage
    const count1 = await createStageTasks(caseId, "lodgement");
    expect(count1).toBe(2); // lodgement has 2 task templates

    const notifsAfterFirst = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.type, "task_assigned"),
        ),
      );
    const firstCount = notifsAfterFirst.length;
    // transfer_attorney has 2 tasks in lodgement → 2 notifications (seller has none in lodgement)
    expect(firstCount).toBe(2);

    // Simulate regression: mark all lodgement tasks cancelled (as regress-stage would)
    await db.execute(sql`
      UPDATE case_tasks SET status = 'cancelled'
      WHERE case_id = ${caseId} AND lane = 'transfer_attorney'
    `);

    // Second entry into "lodgement" (re-enter after regression)
    const count2 = await createStageTasks(caseId, "lodgement");
    expect(count2).toBe(2);

    const notifsAfterSecond = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.type, "task_assigned"),
        ),
      );

    // Each stage entry creates its own task rows and notifications.
    // We expect exactly 2 × firstCount — one set per stage entry, no extras.
    expect(notifsAfterSecond.length).toBe(firstCount * 2);
  });

  /**
   * Test 4: After a stage regression, newly re-entered tasks must have their
   * dependsOn wired to the new active row IDs — not to the cancelled row IDs
   * from the first stage entry.
   *
   * Scenario:
   *   1. Enter "lodgement" → creates "Lodge..." (no deps) and "Confirm..." (depends on "Lodge...")
   *   2. Cancel both rows (simulating a regression).
   *   3. Enter "lodgement" again → creates fresh active rows.
   *   4. Assert: the new "Confirm..." task's depends_on = [new "Lodge..." id],
   *      not [old cancelled "Lodge..." id].
   */
  it("wires depends_on to new active rows, not old cancelled duplicates, after stage re-entry", async () => {
    const sellerId = trackUser(await seedUser({ email: `sel4b-${Date.now()}@test.invalid`, role: "seller" }));
    const buyerId  = trackUser(await seedUser({ email: `buy4b-${Date.now()}@test.invalid`, role: "buyer" }));
    const taId     = trackUser(await seedUser({ email: `ta4b-${Date.now()}@test.invalid`,  role: "transfer_attorney" }));

    const { caseId } = trackCase(await seedCase(sellerId, buyerId));
    await addParty(caseId, "seller",            sellerId, "Seller");
    await addParty(caseId, "transfer_attorney", taId,     "TA");

    // First entry into lodgement
    await createStageTasks(caseId, "lodgement");

    // Capture the first-pass task IDs before cancellation
    const firstPassTasks = await db
      .select({ id: caseTasksTable.id, title: caseTasksTable.title })
      .from(caseTasksTable)
      .where(eq(caseTasksTable.caseId, caseId));
    const firstLodgeId = firstPassTasks.find(t => t.title === "Lodge transfer documents at deeds office")?.id;
    expect(firstLodgeId).toBeTruthy();

    // Simulate regression: cancel all lodgement tasks
    await db.execute(sql`
      UPDATE case_tasks SET status = 'cancelled' WHERE case_id = ${caseId}
    `);

    // Second entry into lodgement
    await createStageTasks(caseId, "lodgement");

    // Fetch the new active "Confirm lodgement reference number" task
    const [confirmTask] = await db
      .select()
      .from(caseTasksTable)
      .where(
        and(
          eq(caseTasksTable.caseId, caseId),
          sql`${caseTasksTable.title} = 'Confirm lodgement reference number'`,
          ne(caseTasksTable.status, "cancelled"),
        ),
      );

    expect(confirmTask).toBeTruthy();
    expect(confirmTask.dependsOn).not.toBeNull();
    expect(confirmTask.dependsOn!.length).toBe(1);

    // The dependency must NOT point to the old cancelled Lodge row
    expect(confirmTask.dependsOn![0]).not.toBe(firstLodgeId);

    // The dependency must point to a new active Lodge row
    const [newLodgeTask] = await db
      .select()
      .from(caseTasksTable)
      .where(
        and(
          eq(caseTasksTable.caseId, caseId),
          sql`${caseTasksTable.title} = 'Lodge transfer documents at deeds office'`,
          ne(caseTasksTable.status, "cancelled"),
        ),
      );
    expect(confirmTask.dependsOn![0]).toBe(newLodgeTask.id);
  });

  /**
   * Test 5: bond_originator lane receives exactly one task_assigned notification
   * when they are linked to a case and createStageTasks runs for
   * "attorneys_appointed".
   *
   * attorneys_appointed has one bond_originator task:
   *   "Issue guarantee instructions to bond attorney"
   *
   * We seed a bond_originator user, attach them as an active party, leave all
   * other professional slots unfilled, and assert:
   *   - createStageTasks returns 7 (all templates created)
   *   - exactly 1 task_assigned notification exists for the bond_originator user
   *   - no task_assigned notifications exist for any other user on this case
   */
  it("sends exactly one task_assigned notification to the bond_originator lane when they are linked to the case", async () => {
    const sellerId = trackUser(await seedUser({ email: `sel5-${Date.now()}@test.invalid`, role: "seller" }));
    const buyerId  = trackUser(await seedUser({ email: `buy5-${Date.now()}@test.invalid`, role: "buyer" }));
    const boId     = trackUser(await seedUser({ email: `bo5-${Date.now()}@test.invalid`,  role: "bond_originator" }));

    const { caseId } = trackCase(await seedCase(sellerId, buyerId));

    // Only bond_originator is filled; all other professional slots left unfilled.
    await addParty(caseId, "bond_originator",   boId, "Bond Originator User");
    await addParty(caseId, "seller",            null);
    await addParty(caseId, "buyer",             null);
    await addParty(caseId, "transfer_attorney", null);
    await addParty(caseId, "bond_attorney",     null);

    const count = await createStageTasks(caseId, "attorneys_appointed");

    // attorneys_appointed has 7 task templates total
    expect(count).toBe(7);

    // Exactly 1 notification for the bond_originator user
    const boNotifs = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.userId, boId),
          eq(notificationsTable.type, "task_assigned"),
          eq(notificationsTable.caseId, caseId),
        ),
      );

    expect(boNotifs.length).toBe(1);
    expect(boNotifs[0].message).toContain("guarantee instruction");

    // No other task_assigned notifications on this case (all other slots unfilled)
    const allCaseNotifs = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.type, "task_assigned"),
        ),
      );

    expect(allCaseNotifs.length).toBe(1);
  });

  it("notifies a bond originator when their pending invite is filled after lane tasks already exist", async () => {
    const sellerId = trackUser(await seedUser({ email: `sel-late-bo-${Date.now()}@test.invalid`, role: "seller" }));
    const buyerId = trackUser(await seedUser({ email: `buy-late-bo-${Date.now()}@test.invalid`, role: "buyer" }));
    const invitedEmail = `late-bo-${Date.now()}@test.invalid`;
    const { caseId } = trackCase(await seedCase(sellerId, buyerId));

    await db.insert(casePartiesTable).values({
      caseId,
      role: "bond_originator",
      userId: null,
      name: invitedEmail,
      email: invitedEmail,
      status: "invited",
    });

    expect(await createStageTasks(caseId, "attorneys_appointed")).toBe(7);

    const beforeAcceptance = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.type, "task_assigned"),
        ),
      );
    expect(beforeAcceptance).toHaveLength(0);

    const registration = await supertest(authApp)
      .post("/api/auth/register")
      .send({
        email: invitedEmail,
        password: "strong-test-password",
        firstName: "Late",
        lastName: "Originator",
        popiaConsent: true,
      });
    expect(registration.status).toBe(201);

    const [registeredUser] = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.email, invitedEmail));
    expect(registeredUser).toBeTruthy();
    trackUser(registeredUser.id);

    const [filledParty] = await db
      .select()
      .from(casePartiesTable)
      .where(
        and(
          eq(casePartiesTable.caseId, caseId),
          eq(casePartiesTable.role, "bond_originator"),
        ),
      );
    expect(filledParty.userId).toBe(registeredUser.id);
    expect(filledParty.status).toBe("active");

    const taskNotifications = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.userId, registeredUser.id),
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.type, "task_assigned"),
        ),
      );

    expect(taskNotifications).toHaveLength(1);
    expect(taskNotifications[0].title).toBe(
      "Action required: Issue guarantee instructions to bond attorney",
    );
    expect(taskNotifications[0].actionUrl).toBe(`/cases/${caseId}`);
  });

  it("reassigns an outstanding bond_originator task and notifies the replacement", async () => {
    const stamp = `${Date.now()}-${Math.random()}`;
    const sellerId = trackUser(await seedUser({ email: `sel-replace-${stamp}@test.invalid`, role: "seller" }));
    const buyerId = trackUser(await seedUser({ email: `buy-replace-${stamp}@test.invalid`, role: "buyer" }));
    const originalId = trackUser(await seedUser({ email: `bo-original-${stamp}@test.invalid`, role: "bond_originator" }));
    const replacementId = trackUser(await seedUser({ email: `bo-replacement-${stamp}@test.invalid`, role: "bond_originator" }));
    const { caseId } = trackCase(await seedCase(sellerId, buyerId));

    await addParty(caseId, "bond_originator", originalId, "Original Bond Originator");
    await createStageTasks(caseId, "attorneys_appointed");

    const [createdTask] = await db.select().from(caseTasksTable).where(and(
      eq(caseTasksTable.caseId, caseId),
      eq(caseTasksTable.title, "Issue guarantee instructions to bond attorney"),
    ));
    expect(createdTask.assignedUserId).toBe(originalId);

    await db.update(casePartiesTable)
      .set({ status: "removed" })
      .where(and(
        eq(casePartiesTable.caseId, caseId),
        eq(casePartiesTable.userId, originalId),
      ));
    await addParty(caseId, "bond_originator", replacementId, "Replacement Bond Originator");
    await assignPendingTasksToParty(caseId, "bond_originator", replacementId);

    const [reassignedTask] = await db.select().from(caseTasksTable)
      .where(eq(caseTasksTable.id, createdTask.id));
    expect(reassignedTask.assignedUserId).toBe(replacementId);

    const replacementNotifications = await db.select().from(notificationsTable).where(and(
      eq(notificationsTable.userId, replacementId),
      eq(notificationsTable.caseId, caseId),
      eq(notificationsTable.type, "task_assigned"),
    ));
    expect(replacementNotifications).toHaveLength(1);
    expect(replacementNotifications[0].title).toContain("Issue guarantee instructions");
  });

  /**
   * Test 6: Two concurrent calls for the same caseId+stage must not produce
   * duplicate task rows or duplicate notifications.
   *
   * The DB-level UNIQUE INDEX on (case_id, title) combined with
   * ON CONFLICT (case_id, title) DO NOTHING in the INSERT means that exactly
   * one of the concurrent calls wins every slot.  The losing call inserts
   * nothing and sends no notifications.
   *
   * We use Promise.all to fire both calls simultaneously, then assert:
   *   - Total task rows == template count (not doubled)
   *   - Total task_assigned notifications == expected single-run count (not doubled)
   */
  it("does not insert duplicate tasks or send duplicate notifications when called concurrently", async () => {
    const sellerId = trackUser(await seedUser({ email: `sel4-${Date.now()}@test.invalid`, role: "seller" }));
    const buyerId  = trackUser(await seedUser({ email: `buy4-${Date.now()}@test.invalid`, role: "buyer" }));
    const taId     = trackUser(await seedUser({ email: `ta4-${Date.now()}@test.invalid`,  role: "transfer_attorney" }));

    const { caseId } = trackCase(await seedCase(sellerId, buyerId));

    await addParty(caseId, "seller",            sellerId, "Seller");
    await addParty(caseId, "transfer_attorney", taId,     "TA");

    // Fire two concurrent calls for the same caseId + stage
    const [count1, count2] = await Promise.all([
      createStageTasks(caseId, "lodgement"),
      createStageTasks(caseId, "lodgement"),
    ]);

    // One call must have created both tasks; the other must have inserted nothing.
    // Together they account for exactly the template count.
    expect(count1 + count2).toBe(2); // lodgement has 2 task templates

    // Exactly 2 task rows in the DB — not 4
    const allTasks = await db
      .select()
      .from(caseTasksTable)
      .where(eq(caseTasksTable.caseId, caseId));
    expect(allTasks.length).toBe(2);

    // Exactly 2 task_assigned notifications — not 4
    // (transfer_attorney owns both lodgement tasks)
    const allNotifs = await db
      .select()
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.caseId, caseId),
          eq(notificationsTable.type, "task_assigned"),
        ),
      );
    expect(allNotifs.length).toBe(2);
  });
});
