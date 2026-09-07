import express from "express";
import supertest from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import {
  casesTable,
  db,
  listingsTable,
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
  const [seller, originalBuyer, replacementBuyer] = await db.insert(usersTable).values([
    {
      email: `offer-race-seller-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Race",
      lastName: "Seller",
      role: "seller",
    },
    {
      email: `offer-race-original-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Original",
      lastName: "Buyer",
      role: "buyer",
      verificationTier: 1,
    },
    {
      email: `offer-race-replacement-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Replacement",
      lastName: "Buyer",
      role: "buyer",
      verificationTier: 1,
    },
  ]).returning({ id: usersTable.id });
  created.userIds.push(seller.id, originalBuyer.id, replacementBuyer.id);

  const sellerToken = crypto.randomUUID();
  const replacementToken = crypto.randomUUID();
  await db.insert(sessionsTable).values([
    {
      userId: seller.id,
      token: sellerToken,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
    {
      userId: replacementBuyer.id,
      token: replacementToken,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  ]);

  const [listing] = await db.insert(listingsTable).values({
    sellerId: seller.id,
    suburb: "Offer Race Test",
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
    buyerId: originalBuyer.id,
    sellerId: seller.id,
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
    originalOfferId: offer.id,
    originalCaseId: offerCase.id,
    sellerToken,
    replacementToken,
  };
}

function declineRequest(offerId: string, token: string) {
  return Promise.resolve(supertest(app)
    .post(`/api/offers/${offerId}/decline`)
    .set("Authorization", `Bearer ${token}`)
    .send({ reason: "Choosing another buyer" }));
}

function createRequest(listingId: string, token: string) {
  return Promise.resolve(supertest(app)
    .post(`/api/listings/${listingId}/offers`)
    .set("Authorization", `Bearer ${token}`)
    .send({
      offerPrice: 925_000_00,
      depositAmount: 92_500_00,
      financeType: "bond",
      occupationDate: "2026-11-01",
    }));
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

async function readState(seeded: Awaited<ReturnType<typeof seedPendingOffer>>) {
  const [listing] = await db.select().from(listingsTable)
    .where(eq(listingsTable.id, seeded.listingId));
  const offers = await db.select().from(offersTable)
    .where(eq(offersTable.listingId, seeded.listingId));
  const cases = await db.select().from(casesTable)
    .where(eq(casesTable.listingId, seeded.listingId));
  created.offerIds.push(...offers.map(offer => offer.id).filter(id => !created.offerIds.includes(id)));
  created.caseIds.push(...cases.map(item => item.id).filter(id => !created.caseIds.includes(id)));
  return { listing, offers, cases };
}

describe("decline and replacement-offer race", () => {
  it("rejects the queued replacement deterministically when creation reaches the listing first", async () => {
    const seeded = await seedPendingOffer();
    const lock = await holdListingLock(seeded.listingId);

    const replacement = createRequest(seeded.listingId, seeded.replacementToken);
    await new Promise(resolve => setTimeout(resolve, 50));
    const decline = declineRequest(seeded.originalOfferId, seeded.sellerToken);
    await new Promise(resolve => setTimeout(resolve, 25));
    lock.release();

    const [replacementResponse, declineResponse] = await Promise.all([
      replacement,
      decline,
      lock.transaction,
    ]).then(([replacementResult, declineResult]) => [replacementResult, declineResult] as const);

    expect(replacementResponse.status).toBe(409);
    expect(replacementResponse.body).toEqual({
      error: "This listing is not available for offers.",
      currentStatus: "under_offer",
    });
    expect(declineResponse.status).toBe(200);
    expect(declineResponse.body.status).toBe("declined");

    const { listing, offers, cases } = await readState(seeded);
    expect(listing.status).toBe("live");
    expect(offers).toHaveLength(1);
    expect(offers[0].status).toBe("declined");
    expect(cases).toHaveLength(1);
    expect(cases[0].status).toBe("cancelled");
  });

  it("creates the sole active replacement when decline reaches the listing first", async () => {
    const seeded = await seedPendingOffer();
    const lock = await holdListingLock(seeded.listingId);

    const decline = declineRequest(seeded.originalOfferId, seeded.sellerToken);
    await new Promise(resolve => setTimeout(resolve, 50));
    const replacement = createRequest(seeded.listingId, seeded.replacementToken);
    await new Promise(resolve => setTimeout(resolve, 25));
    lock.release();

    const [declineResponse, replacementResponse] = await Promise.all([
      decline,
      replacement,
      lock.transaction,
    ]).then(([declineResult, replacementResult]) => [declineResult, replacementResult] as const);

    expect(declineResponse.status).toBe(200);
    expect(declineResponse.body.status).toBe("declined");
    expect(replacementResponse.status).toBe(201);
    expect(replacementResponse.body.status).toBe("pending");
    expect(replacementResponse.body.caseId).toEqual(expect.any(String));

    const { listing, offers, cases } = await readState(seeded);
    expect(listing.status).toBe("under_offer");
    expect(offers.map(offer => offer.status).sort()).toEqual(["declined", "pending"]);
    expect(cases.map(item => item.status).sort()).toEqual(["active", "cancelled"]);
    expect(offers.filter(offer => offer.status !== "declined")).toHaveLength(1);
  });
});