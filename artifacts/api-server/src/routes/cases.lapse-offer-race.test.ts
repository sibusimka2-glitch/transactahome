import { afterEach, describe, expect, it } from "vitest";
import express from "express";
import supertest from "supertest";
import { inArray, sql } from "drizzle-orm";
import {
  casePartiesTable,
  casesTable,
  db,
  listingsTable,
  offersTable,
  pool,
  sessionsTable,
  usersTable,
} from "@workspace/db";
import casesRouter from "./cases";
import offersRouter from "./offers";

const app = express();
app.use(express.json());
app.use("/api", casesRouter);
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

  created.caseIds.length = 0;
  created.offerIds.length = 0;
  created.listingIds.length = 0;
  created.userIds.length = 0;
});

async function seedLapseRace() {
  const suffix = crypto.randomUUID();
  const [seller, originalBuyer, competingBuyer] = await db.insert(usersTable).values([
    {
      email: `lapse-race-seller-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Lapse Race",
      lastName: "Seller",
      role: "seller",
      capabilities: ["seller"],
      verificationTier: 1,
    },
    {
      email: `lapse-race-original-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Original",
      lastName: "Buyer",
      role: "buyer",
      capabilities: ["buyer"],
      verificationTier: 1,
    },
    {
      email: `lapse-race-competing-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Competing",
      lastName: "Buyer",
      role: "buyer",
      capabilities: ["buyer"],
      verificationTier: 1,
    },
  ]).returning({ id: usersTable.id });
  created.userIds.push(seller.id, originalBuyer.id, competingBuyer.id);

  const originalToken = crypto.randomUUID();
  const competingToken = crypto.randomUUID();
  await db.insert(sessionsTable).values([
    { userId: originalBuyer.id, token: originalToken, expiresAt: new Date(Date.now() + 60_000) },
    { userId: competingBuyer.id, token: competingToken, expiresAt: new Date(Date.now() + 60_000) },
  ]);

  const [listing] = await db.insert(listingsTable).values({
    sellerId: seller.id,
    suburb: "Lapse Race Test",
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
    proposedBy: originalBuyer.id,
    offerPrice: 900_000_00,
    depositAmount: 90_000_00,
    financeType: "bond",
    occupationDate: "2026-10-01",
    status: "accepted",
  }).returning({ id: offersTable.id });
  created.offerIds.push(offer.id);

  const [txCase] = await db.insert(casesTable).values({
    listingId: listing.id,
    offerId: offer.id,
    stage: "bond_application",
    status: "active",
  }).returning({ id: casesTable.id });
  created.caseIds.push(txCase.id);

  await db.insert(casePartiesTable).values({
    caseId: txCase.id,
    role: "buyer",
    userId: originalBuyer.id,
    name: "Original Buyer",
    status: "active",
  });

  return { listingId: listing.id, caseId: txCase.id, originalToken, competingToken };
}

function submitOffer(listingId: string, token: string) {
  return supertest(app)
    .post(`/api/listings/${listingId}/offers`)
    .set("Authorization", `Bearer ${token}`)
    .send({
      offerPrice: 950_000_00,
      depositAmount: 95_000_00,
      financeType: "bond",
      occupationDate: "2026-11-01",
    });
}

function lapseCase(caseId: string, token: string) {
  return supertest(app)
    .post(`/api/cases/${caseId}/lapse`)
    .set("Authorization", `Bearer ${token}`)
    .send({ reason: "Suspensive condition not met" });
}

async function waitUntilListingIsLocked(listingId: string) {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    const probe = await pool.connect();
    try {
      await probe.query("BEGIN");
      await probe.query("SELECT id FROM listings WHERE id = $1 FOR UPDATE NOWAIT", [listingId]);
      await probe.query("ROLLBACK");
    } catch (error: any) {
      await probe.query("ROLLBACK");
      if (error?.code === "55P03") return;
      throw error;
    } finally {
      probe.release();
    }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for the listing row lock");
}

async function expectAtMostOneNonCancelledCase(listingId: string) {
  const result = await db.execute(sql`
    SELECT COUNT(*)::int AS count
    FROM cases
    WHERE listing_id = ${listingId} AND status <> 'cancelled'
  `);
  expect(Number(result.rows[0]?.count ?? 0)).toBeLessThanOrEqual(1);
}

describe("lapse and new-offer lock ordering", () => {
  it("serializes an offer behind a lapse that has already locked the listing", async () => {
    const seeded = await seedLapseRace();
    const blocker = await pool.connect();
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM cases WHERE id = $1 FOR UPDATE", [seeded.caseId]);

    try {
      const lapsePromise = lapseCase(seeded.caseId, seeded.originalToken);
      await waitUntilListingIsLocked(seeded.listingId);

      const offerPromise = submitOffer(seeded.listingId, seeded.competingToken);
      await new Promise(resolve => setTimeout(resolve, 30));
      await expectAtMostOneNonCancelledCase(seeded.listingId);

      await blocker.query("COMMIT");
      const [lapseResponse, offerResponse] = await Promise.all([lapsePromise, offerPromise]);

      expect(lapseResponse.status).toBe(200);
      expect(offerResponse.status).toBe(201);
      created.caseIds.push(offerResponse.body.caseId);
      created.offerIds.push(offerResponse.body.id);
      await expectAtMostOneNonCancelledCase(seeded.listingId);
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
    }
  });

  it("rejects an offer that locks first while the old case is still active", async () => {
    const seeded = await seedLapseRace();
    const blocker = await pool.connect();
    await blocker.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [seeded.listingId]);

    try {
      const offerPromise = submitOffer(seeded.listingId, seeded.competingToken);
      await waitUntilListingIsLocked(seeded.listingId);

      const lapsePromise = lapseCase(seeded.caseId, seeded.originalToken);
      await new Promise(resolve => setTimeout(resolve, 30));
      await expectAtMostOneNonCancelledCase(seeded.listingId);

      await blocker.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [seeded.listingId]);
      const [offerResponse, lapseResponse] = await Promise.all([offerPromise, lapsePromise]);

      expect(offerResponse.status).toBe(409);
      expect(lapseResponse.status).toBe(200);
      await expectAtMostOneNonCancelledCase(seeded.listingId);
    } finally {
      await blocker.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [seeded.listingId]).catch(() => undefined);
      blocker.release();
    }
  });
});
