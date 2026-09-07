import { afterEach, describe, expect, it } from "vitest";
import supertest from "supertest";
import express from "express";
import {
  casePartiesTable,
  casesTable,
  db,
  listingsTable,
  notificationsTable,
  offersTable,
  usersTable,
} from "@workspace/db";
import { eq, inArray, sql } from "drizzle-orm";
import authRouter from "./auth";

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as any).log = {
    info: () => undefined,
    debug: () => undefined,
  };
  next();
});
app.use("/api", authRouter);

const created = {
  userIds: [] as string[],
  caseIds: [] as string[],
  listingIds: [] as string[],
  offerIds: [] as string[],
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
  created.caseIds.length = 0;
  created.listingIds.length = 0;
  created.offerIds.length = 0;
});

async function seedCaseWithMixedCaseInvite(email: string) {
  const unique = crypto.randomUUID();
  const [seller] = await db.insert(usersTable).values({
    email: `seller-invite-${unique}@test.invalid`,
    passwordHash: "x",
    firstName: "Seller",
    lastName: "Invite",
    role: "seller" as any,
  }).returning({ id: usersTable.id });
  const [buyer] = await db.insert(usersTable).values({
    email: `buyer-invite-${unique}@test.invalid`,
    passwordHash: "x",
    firstName: "Buyer",
    lastName: "Invite",
    role: "buyer" as any,
  }).returning({ id: usersTable.id });
  created.userIds.push(seller.id, buyer.id);

  const listingId = crypto.randomUUID();
  await db.execute(sql`
    INSERT INTO listings (
      id, seller_id, status, suburb, city, province, property_type,
      erf_size, beds, baths, garages, asking_price
    ) VALUES (
      ${listingId}, ${seller.id}, 'live', 'Invite Test', 'Johannesburg',
      'Gauteng', 'freehold', 300, 3, 2, 1, 1000000
    )
  `);
  created.listingIds.push(listingId);

  const [offer] = await db.insert(offersTable).values({
    listingId,
    buyerId: buyer.id,
    sellerId: seller.id,
    offerPrice: 950_000,
    depositAmount: 50_000,
    financeType: "bond",
    occupationDate: "2026-10-01",
    status: "accepted",
  }).returning({ id: offersTable.id });
  created.offerIds.push(offer.id);

  const [txCase] = await db.insert(casesTable).values({
    listingId,
    offerId: offer.id,
    status: "active",
    stage: "signed",
  }).returning({ id: casesTable.id });
  created.caseIds.push(txCase.id);

  const [invite] = await db.insert(casePartiesTable).values({
    caseId: txCase.id,
    role: "transfer_attorney",
    userId: null,
    name: email,
    email,
    status: "invited",
  }).returning({ id: casePartiesTable.id });

  return { caseId: txCase.id, inviteId: invite.id };
}

describe("POST /api/auth/register — pending invite backfill", () => {
  it("links an invite whose email capitalization differs from registration", async () => {
    const localPart = `case-invite-${crypto.randomUUID()}`;
    const registeredEmail = `${localPart}@firm.co.za`;
    const invitedEmail = `${localPart.toUpperCase()}@Firm.CO.ZA`;
    const { caseId, inviteId } = await seedCaseWithMixedCaseInvite(invitedEmail);

    const response = await supertest(app)
      .post("/api/auth/register")
      .send({
        email: registeredEmail,
        password: "Password123!",
        firstName: "John",
        lastName: "Attorney",
        popiaConsent: true,
      })
      .expect(201);
    created.userIds.push(response.body.user.id);

    const [linkedParty] = await db
      .select()
      .from(casePartiesTable)
      .where(eq(casePartiesTable.id, inviteId));
    expect(linkedParty.userId).toBe(response.body.user.id);
    expect(linkedParty.status).toBe("active");

    const notifications = await db
      .select()
      .from(notificationsTable)
      .where(eq(notificationsTable.userId, response.body.user.id));
    expect(notifications).toEqual(expect.arrayContaining([
      expect.objectContaining({
        caseId,
        title: "You have been added to a case",
      }),
    ]));
  });
});