import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  auditEventsTable,
  caseTasksTable,
  casesTable,
  db,
  listingsTable,
  notificationsTable,
  offersTable,
  usersTable,
} from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { ensureTables } from "../lib/ensure-tables";
import { resolveExpired72HourClauses } from "./clause-72-resolver";

const ids = {
  users: [] as string[],
  listings: [] as string[],
  offers: [] as string[],
  cases: [] as string[],
};

beforeAll(async () => {
  await ensureTables();
});

afterAll(async () => {
  if (ids.cases.length) await db.delete(casesTable).where(inArray(casesTable.id, ids.cases));
  if (ids.offers.length) await db.delete(offersTable).where(inArray(offersTable.id, ids.offers));
  if (ids.listings.length) await db.delete(listingsTable).where(inArray(listingsTable.id, ids.listings));
  if (ids.users.length) await db.delete(usersTable).where(inArray(usersTable.id, ids.users));
});

describe("72-hour clause startup recovery", () => {
  it("resolves downtime expiry once when startup recovery runs repeatedly", async () => {
    const [seller, originalBuyer, competingBuyer] = await db.insert(usersTable).values([
      {
        email: `clause-restart-seller-${crypto.randomUUID()}@test.invalid`,
        passwordHash: "x",
        firstName: "Restart",
        lastName: "Seller",
        role: "seller",
      },
      {
        email: `clause-restart-original-${crypto.randomUUID()}@test.invalid`,
        passwordHash: "x",
        firstName: "Original",
        lastName: "Buyer",
        role: "buyer",
      },
      {
        email: `clause-restart-competing-${crypto.randomUUID()}@test.invalid`,
        passwordHash: "x",
        firstName: "Competing",
        lastName: "Buyer",
        role: "buyer",
      },
    ]).returning();
    ids.users.push(seller.id, originalBuyer.id, competingBuyer.id);

    const [listing] = await db.insert(listingsTable).values({
      sellerId: seller.id,
      suburb: "Restart",
      city: "Test City",
      province: "Gauteng",
      propertyType: "freehold",
      erfSize: 100,
      beds: 2,
      baths: 1,
      garages: 0,
      askingPrice: 1_000_000,
    }).returning();
    ids.listings.push(listing.id);

    const [originalOffer, competingOffer] = await db.insert(offersTable).values([
      {
        listingId: listing.id,
        buyerId: originalBuyer.id,
        sellerId: seller.id,
        status: "accepted",
        offerPrice: 1_000_000,
        depositAmount: 0,
        financeType: "bond",
        occupationDate: "2026-10-01",
        has72HourClause: true,
      },
      {
        listingId: listing.id,
        buyerId: competingBuyer.id,
        sellerId: seller.id,
        status: "pending",
        offerPrice: 1_100_000,
        depositAmount: 0,
        financeType: "cash",
        occupationDate: "2026-10-01",
      },
    ]).returning();
    ids.offers.push(originalOffer.id, competingOffer.id);

    const [competingCase] = await db.insert(casesTable).values({
      listingId: listing.id,
      offerId: competingOffer.id,
      status: "active",
      stage: "negotiating",
    }).returning();
    const [originalCase] = await db.insert(casesTable).values({
      listingId: listing.id,
      offerId: originalOffer.id,
      status: "active",
      stage: "suspensive_conditions",
      clause72Resolution: "pending",
      clause72ExpiresAt: new Date("2020-01-01T00:00:00.000Z"),
      competingCaseId: competingCase.id,
    }).returning();
    ids.cases.push(originalCase.id, competingCase.id);

    expect(await resolveExpired72HourClauses()).toBe(1);
    expect(await resolveExpired72HourClauses()).toBe(0);

    const [recoveredOriginal] = await db.select().from(casesTable)
      .where(eq(casesTable.id, originalCase.id));
    const [advancedCompeting] = await db.select().from(casesTable)
      .where(eq(casesTable.id, competingCase.id));
    const [lapsedOffer] = await db.select().from(offersTable)
      .where(eq(offersTable.id, originalOffer.id));
    const [acceptedOffer] = await db.select().from(offersTable)
      .where(eq(offersTable.id, competingOffer.id));

    expect(recoveredOriginal).toMatchObject({
      status: "cancelled",
      clause72Resolution: "expired",
    });
    expect(recoveredOriginal.clause72ResolvedAt).toBeInstanceOf(Date);
    expect(advancedCompeting.stage).toBe("otp_signing");
    expect(lapsedOffer.status).toBe("lapsed");
    expect(acceptedOffer.status).toBe("accepted");

    const auditEvents = await db.select().from(auditEventsTable)
      .where(inArray(auditEventsTable.caseId, [originalCase.id, competingCase.id]));
    expect(auditEvents.map(event => event.eventType).sort()).toEqual([
      "72_hour_clause_expired",
      "competing_offer_accepted_after_clause_expiry",
    ]);

    const tasks = await db.select().from(caseTasksTable)
      .where(eq(caseTasksTable.caseId, competingCase.id));
    expect(tasks.map(task => task.title).sort()).toEqual([
      "Sign Offer to Purchase (buyer)",
      "Sign Offer to Purchase (seller)",
    ]);

    const notifications = await db.select().from(notificationsTable)
      .where(inArray(notificationsTable.caseId, [originalCase.id, competingCase.id]));
    expect(notifications).toHaveLength(3);
    expect(notifications.map(notification => notification.userId).sort()).toEqual(
      [originalBuyer.id, seller.id, competingBuyer.id].sort(),
    );
  });
});