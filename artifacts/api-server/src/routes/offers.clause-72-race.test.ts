import express from "express";
import supertest from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import {
  auditEventsTable,
  caseTasksTable,
  casesTable,
  db,
  listingsTable,
  notificationsTable,
  offersTable,
  sessionsTable,
  usersTable,
} from "@workspace/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { resolveExpired72HourClauses } from "../services/clause-72-resolver";
import offersRouter from "./offers";

const app = express();
app.use(express.json());
app.use("/api", offersRouter);

const created = {
  userIds: [] as string[],
  listingIds: [] as string[],
  offerIds: [] as string[],
  caseIds: [] as string[],
};

afterEach(async () => {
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
  created.listingIds.length = 0;
  created.offerIds.length = 0;
  created.caseIds.length = 0;
});

async function seedActiveClause() {
  const suffix = crypto.randomUUID();
  const [seller, originalBuyer, competingBuyer] = await db.insert(usersTable).values([
    {
      email: `clause-race-seller-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Clause",
      lastName: "Seller",
      role: "seller",
    },
    {
      email: `clause-race-original-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Original",
      lastName: "Buyer",
      role: "buyer",
    },
    {
      email: `clause-race-competing-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Competing",
      lastName: "Buyer",
      role: "buyer",
    },
  ]).returning({ id: usersTable.id });
  created.userIds.push(seller.id, originalBuyer.id, competingBuyer.id);

  const token = crypto.randomUUID();
  await db.insert(sessionsTable).values({
    userId: originalBuyer.id,
    token,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });

  const [listing] = await db.insert(listingsTable).values({
    sellerId: seller.id,
    suburb: "Clause Race Test",
    city: "Johannesburg",
    province: "Gauteng",
    propertyType: "freehold",
    erfSize: 300,
    beds: 3,
    baths: 2,
    garages: 1,
    askingPrice: 1_000_000_00,
    status: "under_offer",
  }).returning({ id: listingsTable.id });
  created.listingIds.push(listing.id);

  const [originalOffer, competingOffer] = await db.insert(offersTable).values([
    {
      listingId: listing.id,
      buyerId: originalBuyer.id,
      sellerId: seller.id,
      offerPrice: 900_000_00,
      depositAmount: 90_000_00,
      financeType: "bond",
      occupationDate: "2026-10-01",
      suspensiveConditions: "Subject to bond approval",
      has72HourClause: true,
      status: "accepted",
    },
    {
      listingId: listing.id,
      buyerId: competingBuyer.id,
      sellerId: seller.id,
      offerPrice: 950_000_00,
      depositAmount: 95_000_00,
      financeType: "bond",
      occupationDate: "2026-10-15",
      status: "pending",
    },
  ]).returning({ id: offersTable.id });
  created.offerIds.push(originalOffer.id, competingOffer.id);

  const [originalCase, competingCase] = await db.insert(casesTable).values([
    {
      listingId: listing.id,
      offerId: originalOffer.id,
      stage: "suspensive_conditions",
      status: "active",
    },
    {
      listingId: listing.id,
      offerId: competingOffer.id,
      stage: "offer_submitted",
      status: "active",
    },
  ]).returning({ id: casesTable.id });
  created.caseIds.push(originalCase.id, competingCase.id);

  await db.update(offersTable).set({ caseId: originalCase.id })
    .where(eq(offersTable.id, originalOffer.id));
  await db.update(offersTable).set({ caseId: competingCase.id })
    .where(eq(offersTable.id, competingOffer.id));

  return {
    token,
    originalCaseId: originalCase.id,
    competingCaseId: competingCase.id,
    originalOfferId: originalOffer.id,
    competingOfferId: competingOffer.id,
  };
}

async function waitUntil(timestamp: number) {
  const delay = timestamp - Date.now();
  if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
}

async function waitForBlockedCaseUpdates(minimum: number) {
  const timeoutAt = Date.now() + 5_000;
  while (Date.now() < timeoutAt) {
    const result = await db.execute(sql`
      SELECT COUNT(*)::int AS count
      FROM pg_stat_activity
      WHERE state = 'active'
        AND wait_event_type = 'Lock'
        AND query ILIKE 'update%cases%'
    `);
    const count = Number((result.rows?.[0] as { count?: number } | undefined)?.count ?? 0);
    if (count >= minimum) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${minimum} blocked case update(s)`);
}

describe("72-hour clause resolution race", () => {
  it("allows an on-time buyer response to finish when expiry is already waiting", async () => {
    const seeded = await seedActiveClause();
    const expiresAt = new Date(Date.now() + 300);
    await db.update(casesTable).set({
      clause72ExpiresAt: expiresAt,
      clause72Resolution: "pending",
      competingCaseId: seeded.competingCaseId,
    }).where(eq(casesTable.id, seeded.originalCaseId));

    let releaseCompetingCase!: () => void;
    let competingCaseLocked!: () => void;
    const release = new Promise<void>(resolve => { releaseCompetingCase = resolve; });
    const locked = new Promise<void>(resolve => { competingCaseLocked = resolve; });
    const lockTransaction = db.transaction(async trx => {
      await trx.execute(sql`SELECT id FROM cases WHERE id = ${seeded.competingCaseId} FOR UPDATE`);
      competingCaseLocked();
      await release;
    });
    await locked;

    const buyerResponse = Promise.resolve(
      supertest(app)
        .post(`/api/offers/${seeded.originalOfferId}/remove-suspensive-conditions`)
        .set("Authorization", `Bearer ${seeded.token}`),
    );

    // The buyer transaction claims the original case, updates the competing
    // offer, and then waits on the competing case lock held above.
    await waitForBlockedCaseUpdates(1);
    await waitUntil(expiresAt.getTime() + 25);
    const expiryResolution = resolveExpired72HourClauses();
    // The second blocked update is the resolver queued behind the buyer's
    // uncommitted claim of the original case.
    await waitForBlockedCaseUpdates(2);
    releaseCompetingCase();

    const [response, resolvedCount] = await Promise.all([
      buyerResponse,
      expiryResolution,
      lockTransaction,
    ]).then(([buyerResult, resolverResult]) => [buyerResult, resolverResult] as const);

    expect(response.status).toBe(200);
    expect(resolvedCount).toBe(0);

    const [originalCase] = await db.select().from(casesTable)
      .where(eq(casesTable.id, seeded.originalCaseId));
    const [competingCase] = await db.select().from(casesTable)
      .where(eq(casesTable.id, seeded.competingCaseId));
    const [originalOffer] = await db.select().from(offersTable)
      .where(eq(offersTable.id, seeded.originalOfferId));
    const [competingOffer] = await db.select().from(offersTable)
      .where(eq(offersTable.id, seeded.competingOfferId));

    expect(originalCase.clause72Resolution).toBe("conditions_removed");
    expect(originalCase.status).toBe("active");
    expect(originalOffer.status).toBe("accepted");
    expect(originalOffer.suspensiveConditions).toBeNull();
    expect(competingCase.status).toBe("cancelled");
    expect(competingCase.stage).toBe("offer_submitted");
    expect(competingOffer.status).toBe("declined");

    const events = await db.select().from(auditEventsTable)
      .where(inArray(auditEventsTable.caseId, created.caseIds));
    expect(events.map(event => event.eventType).sort()).toEqual([
      "72_hour_conditions_removed",
      "competing_offer_declined",
    ]);

    const notifications = await db.select().from(notificationsTable)
      .where(inArray(notificationsTable.caseId, created.caseIds));
    expect(notifications.map(notification => notification.title).sort()).toEqual([
      "Competing offer did not proceed",
      "Original transaction retained",
    ]);

    const signingTasks = await db.select().from(caseTasksTable).where(and(
      eq(caseTasksTable.caseId, seeded.competingCaseId),
      inArray(caseTasksTable.title, [
        "Sign Offer to Purchase (buyer)",
        "Sign Offer to Purchase (seller)",
      ]),
    ));
    expect(signingTasks).toHaveLength(0);

    const retryResponse = await supertest(app)
      .post(`/api/offers/${seeded.originalOfferId}/remove-suspensive-conditions`)
      .set("Authorization", `Bearer ${seeded.token}`);
    expect(retryResponse.status).toBe(409);
    expect(await resolveExpired72HourClauses()).toBe(0);

    const eventsAfterRetry = await db.select().from(auditEventsTable)
      .where(inArray(auditEventsTable.caseId, created.caseIds));
    const notificationsAfterRetry = await db.select().from(notificationsTable)
      .where(inArray(notificationsTable.caseId, created.caseIds));
    const tasksAfterRetry = await db.select().from(caseTasksTable)
      .where(eq(caseTasksTable.caseId, seeded.competingCaseId));
    expect(eventsAfterRetry).toHaveLength(events.length);
    expect(notificationsAfterRetry).toHaveLength(notifications.length);
    expect(tasksAfterRetry).toHaveLength(0);
  });

  it("allows only expiry to win when the buyer response is queued at the deadline", async () => {
    const seeded = await seedActiveClause();
    const expiresAt = new Date(Date.now() + 250);
    await db.update(casesTable).set({
      clause72ExpiresAt: expiresAt,
      clause72Resolution: "pending",
      competingCaseId: seeded.competingCaseId,
    }).where(eq(casesTable.id, seeded.originalCaseId));

    let releaseRow!: () => void;
    let rowLocked!: () => void;
    const release = new Promise<void>(resolve => { releaseRow = resolve; });
    const locked = new Promise<void>(resolve => { rowLocked = resolve; });
    const lockTransaction = db.transaction(async trx => {
      await trx.execute(sql`SELECT id FROM cases WHERE id = ${seeded.originalCaseId} FOR UPDATE`);
      rowLocked();
      await release;
    });
    await locked;

    const buyerResponse = Promise.resolve(
      supertest(app)
        .post(`/api/offers/${seeded.originalOfferId}/remove-suspensive-conditions`)
        .set("Authorization", `Bearer ${seeded.token}`),
    );

    await new Promise(resolve => setTimeout(resolve, 50));
    await waitUntil(expiresAt.getTime() + 25);
    const expiryResolution = resolveExpired72HourClauses();
    await new Promise(resolve => setTimeout(resolve, 25));
    releaseRow();

    const [response, resolvedCount] = await Promise.all([
      buyerResponse,
      expiryResolution,
      lockTransaction,
    ]).then(([buyerResult, resolverResult]) => [buyerResult, resolverResult] as const);

    expect(response.status).toBe(409);
    expect(resolvedCount).toBe(1);

    const [originalCase] = await db.select().from(casesTable)
      .where(eq(casesTable.id, seeded.originalCaseId));
    const [competingCase] = await db.select().from(casesTable)
      .where(eq(casesTable.id, seeded.competingCaseId));
    const [originalOffer] = await db.select().from(offersTable)
      .where(eq(offersTable.id, seeded.originalOfferId));
    const [competingOffer] = await db.select().from(offersTable)
      .where(eq(offersTable.id, seeded.competingOfferId));

    expect(originalCase.clause72Resolution).toBe("expired");
    expect(originalCase.status).toBe("cancelled");
    expect(originalOffer.status).toBe("lapsed");
    expect(originalOffer.suspensiveConditions).toBe("Subject to bond approval");
    expect(competingCase.status).toBe("active");
    expect(competingCase.stage).toBe("otp_signing");
    expect(competingOffer.status).toBe("accepted");

    const events = await db.select().from(auditEventsTable)
      .where(inArray(auditEventsTable.caseId, created.caseIds));
    expect(events.map(event => event.eventType).sort()).toEqual([
      "72_hour_clause_expired",
      "competing_offer_accepted_after_clause_expiry",
    ]);

    const notifications = await db.select().from(notificationsTable)
      .where(inArray(notificationsTable.caseId, created.caseIds));
    expect(notifications.map(notification => notification.title).sort()).toEqual([
      "72-hour clause expired",
      "Competing offer may proceed",
      "Your offer may proceed",
    ]);

    const signingTasks = await db.select().from(caseTasksTable).where(and(
      eq(caseTasksTable.caseId, seeded.competingCaseId),
      inArray(caseTasksTable.title, [
        "Sign Offer to Purchase (buyer)",
        "Sign Offer to Purchase (seller)",
      ]),
    ));
    expect(signingTasks).toHaveLength(2);

    const retryResponse = await supertest(app)
      .post(`/api/offers/${seeded.originalOfferId}/remove-suspensive-conditions`)
      .set("Authorization", `Bearer ${seeded.token}`);
    expect(retryResponse.status).toBe(409);
    expect(await resolveExpired72HourClauses()).toBe(0);

    const eventsAfterRetry = await db.select().from(auditEventsTable)
      .where(inArray(auditEventsTable.caseId, created.caseIds));
    const notificationsAfterRetry = await db.select().from(notificationsTable)
      .where(inArray(notificationsTable.caseId, created.caseIds));
    const tasksAfterRetry = await db.select().from(caseTasksTable)
      .where(eq(caseTasksTable.caseId, seeded.competingCaseId));
    expect(eventsAfterRetry).toHaveLength(events.length);
    expect(notificationsAfterRetry).toHaveLength(notifications.length);
    expect(tasksAfterRetry).toHaveLength(signingTasks.length);
  });
});