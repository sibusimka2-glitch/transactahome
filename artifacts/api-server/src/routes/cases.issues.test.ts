import { afterEach, describe, expect, it } from "vitest";
import express from "express";
import supertest from "supertest";
import { eq, inArray } from "drizzle-orm";
import {
  caseIssuesTable,
  casePartiesTable,
  casesTable,
  db,
  listingsTable,
  offersTable,
  sessionsTable,
  usersTable,
} from "@workspace/db";
import casesRouter from "./cases";

const app = express();
app.use(express.json());
app.use("/api", casesRouter);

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

async function seedIssueCase() {
  const suffix = `${Date.now()}-${crypto.randomUUID()}`;
  const [seller, buyer, outsider] = await db.insert(usersTable).values([
    {
      email: `issue-seller-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Issue",
      lastName: "Seller",
      role: "seller",
    },
    {
      email: `issue-buyer-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Buyer",
      lastName: "Reporter",
      role: "buyer",
    },
    {
      email: `issue-outsider-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Outside",
      lastName: "User",
      role: "buyer",
    },
  ]).returning({ id: usersTable.id });
  created.userIds.push(seller.id, buyer.id, outsider.id);

  const sellerToken = crypto.randomUUID();
  const outsiderToken = crypto.randomUUID();
  await db.insert(sessionsTable).values([
    { userId: seller.id, token: sellerToken, expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    { userId: outsider.id, token: outsiderToken, expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
  ]);

  const [listing] = await db.insert(listingsTable).values({
    sellerId: seller.id,
    suburb: "Issue Test Suburb",
    city: "Test City",
    province: "Gauteng",
    propertyType: "freehold",
    erfSize: 300,
    beds: 3,
    baths: 2,
    garages: 1,
    askingPrice: 1_000_000,
    status: "live",
  }).returning({ id: listingsTable.id });
  created.listingIds.push(listing.id);

  const [offer] = await db.insert(offersTable).values({
    listingId: listing.id,
    buyerId: buyer.id,
    sellerId: seller.id,
    offerPrice: 900_000,
    depositAmount: 90_000,
    financeType: "bond",
    occupationDate: "2026-10-01",
    status: "accepted",
  }).returning({ id: offersTable.id });
  created.offerIds.push(offer.id);

  const [txCase] = await db.insert(casesTable).values({
    listingId: listing.id,
    offerId: offer.id,
    stage: "attorneys_appointed",
    status: "active",
  }).returning({ id: casesTable.id });
  created.caseIds.push(txCase.id);

  await db.insert(casePartiesTable).values([
    { caseId: txCase.id, role: "seller", userId: seller.id, name: "Issue Seller", status: "active" },
    { caseId: txCase.id, role: "buyer", userId: buyer.id, name: "Buyer Reporter", status: "active" },
  ]);

  return {
    caseId: txCase.id,
    sellerId: seller.id,
    buyerId: buyer.id,
    sellerToken,
    outsiderToken,
  };
}

describe("/api/cases/:caseId/issues", () => {
  it("lets an authenticated party raise an issue and persists the expected fields", async () => {
    const seeded = await seedIssueCase();

    const response = await supertest(app)
      .post(`/api/cases/${seeded.caseId}/issues`)
      .set("Authorization", `Bearer ${seeded.sellerToken}`)
      .send({ title: "  Missing transfer document  ", description: "The signed copy is absent." })
      .expect(201);

    expect(response.body).toMatchObject({
      caseId: seeded.caseId,
      title: "Missing transfer document",
      description: "The signed copy is absent.",
      status: "open",
    });

    const [stored] = await db.select().from(caseIssuesTable).where(eq(caseIssuesTable.id, response.body.id));
    expect(stored).toMatchObject({
      id: response.body.id,
      caseId: seeded.caseId,
      raisedByUserId: seeded.sellerId,
      title: "Missing transfer document",
      description: "The signed copy is absent.",
      status: "open",
    });
  });

  it("returns newest issues first with the raiser's joined name", async () => {
    const seeded = await seedIssueCase();
    const olderId = `issue-older-${crypto.randomUUID()}`;
    const newerId = `issue-newer-${crypto.randomUUID()}`;

    await db.insert(caseIssuesTable).values([
      {
        id: olderId,
        caseId: seeded.caseId,
        raisedByUserId: seeded.sellerId,
        title: "Older issue",
        status: "open",
        createdAt: new Date("2026-09-01T08:00:00.000Z"),
      },
      {
        id: newerId,
        caseId: seeded.caseId,
        raisedByUserId: seeded.buyerId,
        title: "Newer issue",
        status: "open",
        createdAt: new Date("2026-09-02T08:00:00.000Z"),
      },
    ]);

    const response = await supertest(app)
      .get(`/api/cases/${seeded.caseId}/issues`)
      .set("Authorization", `Bearer ${seeded.sellerToken}`)
      .expect(200);

    expect(response.body.map((issue: { id: string }) => issue.id)).toEqual([newerId, olderId]);
    expect(response.body).toEqual([
      expect.objectContaining({ id: newerId, title: "Newer issue", raisedByName: "Buyer Reporter" }),
      expect.objectContaining({ id: olderId, title: "Older issue", raisedByName: "Issue Seller" }),
    ]);
  });

  it("denies authenticated users who are not active case parties", async () => {
    const seeded = await seedIssueCase();
    const authorization = { Authorization: `Bearer ${seeded.outsiderToken}` };

    await supertest(app)
      .get(`/api/cases/${seeded.caseId}/issues`)
      .set(authorization)
      .expect(403, { error: "Access denied" });

    await supertest(app)
      .post(`/api/cases/${seeded.caseId}/issues`)
      .set(authorization)
      .send({ title: "Should not be saved" })
      .expect(403, { error: "Access denied" });

    const stored = await db.select().from(caseIssuesTable).where(eq(caseIssuesTable.caseId, seeded.caseId));
    expect(stored).toHaveLength(0);
  });
});