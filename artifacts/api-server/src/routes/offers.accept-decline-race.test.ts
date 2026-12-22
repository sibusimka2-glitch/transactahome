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
import { eq, inArray, sql } from "drizzle-orm";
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

async function seedPendingOffer() {
  const suffix = crypto.randomUUID();
  const [seller, buyer] = await db.insert(usersTable).values([
    {
      email: `accept-decline-seller-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Race",
      lastName: "Seller",
      role: "seller",
    },
    {
      email: `accept-decline-buyer-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Race",
      lastName: "Buyer",
      role: "buyer",
      verificationTier: 1,
    },
  ]).returning({ id: usersTable.id });
  created.userIds.push(seller.id, buyer.id);

  const sellerToken = crypto.randomUUID();
  const buyerToken = crypto.randomUUID();
  await db.insert(sessionsTable).values([
    {
      userId: seller.id,
      token: sellerToken,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
    {
      userId: buyer.id,
      token: buyerToken,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  ]);

  const [listing] = await db.insert(listingsTable).values({
    sellerId: seller.id,
    suburb: "Accept Decline Race Test",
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

  const [offer] = await db.insert(offersTable).values({
    listingId: listing.id,
    buyerId: buyer.id,
    sellerId: seller.id,
    proposedBy: buyer.id,
    offerPrice: 900_000_00,
    depositAmount: 90_000_00,
    financeType: "bond",
    occupationDate: "2026-10-01",
    status: "pending",
  }).returning({ id: offersTable.id });
  created.offerIds.push(offer.id);

  const [offerCase] = await db.insert(casesTable).values({
    listingId: listing.id,
    offerId: offer.id,
    stage: "offer_submitted",
    status: "active",
  }).returning({ id: casesTable.id });
  created.caseIds.push(offerCase.id);
  await db.update(offersTable).set({ caseId: offerCase.id }).where(eq(offersTable.id, offer.id));

  return {
    listingId: listing.id,
    offerId: offer.id,
    caseId: offerCase.id,
    sellerToken,
    buyerToken,
  };
}

function acceptRequest(offerId: string, token: string) {
  return supertest(app)
    .post(`/api/offers/${offerId}/accept`)
    .set("Authorization", `Bearer ${token}`);
}

function declineRequest(offerId: string, token: string) {
  return supertest(app)
    .post(`/api/offers/${offerId}/decline`)
    .set("Authorization", `Bearer ${token}`)
    .send({ reason: "Choosing another buyer" });
}

async function holdListingLock(listingId: string) {
  let release!: () => void;
  let locked!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  const acquired = new Promise<void>(resolve => { locked = resolve; });
  const transaction = db.transaction(async tx => {
    await tx.execute(sql`SELECT id FROM listings WHERE id = ${listingId} FOR UPDATE`);
    locked();
    await released;
  });
  await acquired;
  return { release, transaction };
}

async function waitForLifecycleWaiters(minimum: number) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const result = await db.execute(sql`
      SELECT COUNT(*)::int AS count
      FROM pg_stat_activity
      WHERE state = 'active'
        AND wait_event_type = 'Lock'
        AND query ILIKE '%from listings%'
        AND query ILIKE '%for update%'
    `);
    const count = Number((result.rows?.[0] as { count?: number } | undefined)?.count ?? 0);
    if (count >= minimum) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${minimum} lifecycle lock waiter(s)`);
}

async function readDecisionState(seeded: Awaited<ReturnType<typeof seedPendingOffer>>) {
  const [listing] = await db.select().from(listingsTable)
    .where(eq(listingsTable.id, seeded.listingId));
  const [offer] = await db.select().from(offersTable)
    .where(eq(offersTable.id, seeded.offerId));
  const [txCase] = await db.select().from(casesTable)
    .where(eq(casesTable.id, seeded.caseId));
  const events = await db.select().from(auditEventsTable)
    .where(eq(auditEventsTable.caseId, seeded.caseId));
  const tasks = await db.select().from(caseTasksTable)
    .where(eq(caseTasksTable.caseId, seeded.caseId));
  const notifications = await db.select().from(notificationsTable)
    .where(eq(notificationsTable.caseId, seeded.caseId));
  return { listing, offer, txCase, events, tasks, notifications };
}

describe("offer accept and decline race", () => {
  it("lets acceptance win once and rejects the concurrent decline", async () => {
    const seeded = await seedPendingOffer();
    const lock = await holdListingLock(seeded.listingId);

    const acceptance = Promise.resolve(acceptRequest(seeded.offerId, seeded.sellerToken));
    await waitForLifecycleWaiters(1);
    const decline = Promise.resolve(declineRequest(seeded.offerId, seeded.sellerToken));
    await waitForLifecycleWaiters(2);
    lock.release();

    const [acceptanceResponse, declineResponse] = await Promise.all([
      acceptance,
      decline,
      lock.transaction,
    ]).then(([accepted, declined]) => [accepted, declined] as const);

    expect(acceptanceResponse.status).toBe(200);
    expect(acceptanceResponse.body.status).toBe("accepted");
    expect(declineResponse.status).toBe(409);
    expect(declineResponse.body).toEqual({
      error: 'Cannot decline an offer with status "accepted". Only pending offers can be declined.',
      currentStatus: "accepted",
    });

    const state = await readDecisionState(seeded);
    expect(state.offer.status).toBe("accepted");
    expect(state.txCase.status).toBe("active");
    expect(state.txCase.stage).toBe("otp_signing");
    expect(state.listing.status).toBe("under_offer");
    expect(state.events.map(event => event.eventType)).toEqual(["offer_accepted"]);
    expect(state.tasks.map(task => task.title).sort()).toEqual([
      "Sign Offer to Purchase (buyer)",
      "Sign Offer to Purchase (seller)",
    ]);
    expect(state.notifications.map(notification => notification.title)).toEqual(["Offer accepted"]);
  });

  it("lets decline win once and rejects the concurrent acceptance", async () => {
    const seeded = await seedPendingOffer();
    const lock = await holdListingLock(seeded.listingId);

    const decline = Promise.resolve(declineRequest(seeded.offerId, seeded.sellerToken));
    await waitForLifecycleWaiters(1);
    const acceptance = Promise.resolve(acceptRequest(seeded.offerId, seeded.sellerToken));
    await waitForLifecycleWaiters(2);
    lock.release();

    const [declineResponse, acceptanceResponse] = await Promise.all([
      decline,
      acceptance,
      lock.transaction,
    ]).then(([declined, accepted]) => [declined, accepted] as const);

    expect(declineResponse.status).toBe(200);
    expect(declineResponse.body.status).toBe("declined");
    expect(acceptanceResponse.status).toBe(409);
    expect(acceptanceResponse.body).toEqual({
      error: 'Cannot accept an offer with status "declined". Only pending offers can be accepted.',
      currentStatus: "declined",
    });

    const state = await readDecisionState(seeded);
    expect(state.offer.status).toBe("declined");
    expect(state.txCase.status).toBe("cancelled");
    expect(state.txCase.stage).toBe("offer_submitted");
    expect(state.listing.status).toBe("live");
    expect(state.events.map(event => event.eventType)).toEqual(["offer_declined"]);
    expect(state.tasks).toHaveLength(0);
    expect(state.notifications).toHaveLength(0);
  });
});