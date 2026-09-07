import { afterEach, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import {
  casesTable,
  db,
  listingsTable,
  offersTable,
  usersTable,
} from "@workspace/db";
import { advanceCaseStage } from "./cases";

const created = {
  userIds: [] as string[],
  listingIds: [] as string[],
  offerIds: [] as string[],
  caseIds: [] as string[],
};

afterEach(async () => {
  if (created.caseIds.length) await db.delete(casesTable).where(inArray(casesTable.id, created.caseIds));
  if (created.offerIds.length) await db.delete(offersTable).where(inArray(offersTable.id, created.offerIds));
  if (created.listingIds.length) await db.delete(listingsTable).where(inArray(listingsTable.id, created.listingIds));
  if (created.userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, created.userIds));
  created.caseIds.length = 0;
  created.offerIds.length = 0;
  created.listingIds.length = 0;
  created.userIds.length = 0;
});

async function seedSignedCase() {
  const suffix = crypto.randomUUID();
  const [seller, buyer] = await db.insert(usersTable).values([
    {
      email: `stage-lock-seller-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Stage Lock",
      lastName: "Seller",
      role: "seller",
    },
    {
      email: `stage-lock-buyer-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Stage Lock",
      lastName: "Buyer",
      role: "buyer",
    },
  ]).returning({ id: usersTable.id });
  created.userIds.push(seller.id, buyer.id);

  const [listing] = await db.insert(listingsTable).values({
    sellerId: seller.id,
    suburb: "Stage Lock Test",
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
    stage: "signed",
    status: "active",
  }).returning({ id: casesTable.id });
  created.caseIds.push(txCase.id);
  return txCase.id;
}

describe("progress-stage optimistic lock", () => {
  it("allows only one of two concurrent transitions from the same stage", async () => {
    const caseId = await seedSignedCase();

    const results = await Promise.all([
      advanceCaseStage(caseId, "signed", "suspensive_conditions"),
      advanceCaseStage(caseId, "signed", "suspensive_conditions"),
    ]);

    expect(results.sort()).toEqual([false, true]);

    const [txCase] = await db.select({ stage: casesTable.stage })
      .from(casesTable)
      .where(inArray(casesTable.id, [caseId]));
    expect(txCase.stage).toBe("suspensive_conditions");
  });
});