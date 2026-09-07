import { afterEach, describe, expect, it } from "vitest";
import express from "express";
import supertest from "supertest";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  auditEventsTable,
  casePartiesTable,
  casesTable,
  db,
  listingsTable,
  notificationsTable,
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
  if (created.caseIds.length) {
    await db.delete(notificationsTable).where(inArray(notificationsTable.caseId, created.caseIds));
    await db.delete(auditEventsTable).where(inArray(auditEventsTable.caseId, created.caseIds));
    await db.delete(casePartiesTable).where(inArray(casePartiesTable.caseId, created.caseIds));
    await db.delete(casesTable).where(inArray(casesTable.id, created.caseIds));
  }
  if (created.offerIds.length) await db.delete(offersTable).where(inArray(offersTable.id, created.offerIds));
  if (created.listingIds.length) await db.delete(listingsTable).where(inArray(listingsTable.id, created.listingIds));
  if (created.userIds.length) {
    await db.delete(sessionsTable).where(inArray(sessionsTable.userId, created.userIds));
    await db.delete(usersTable).where(inArray(usersTable.id, created.userIds));
  }
  created.userIds.length = 0;
  created.listingIds.length = 0;
  created.offerIds.length = 0;
  created.caseIds.length = 0;
});

async function seedLodgementCase(role: "transfer_attorney" | "admin") {
  const suffix = crypto.randomUUID();
  const [seller, caller] = await db.insert(usersTable).values([
    {
      email: `regress-auth-seller-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Seller",
      lastName: "Test",
      role: "seller",
    },
    {
      email: `regress-auth-${role}-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Caller",
      lastName: "Test",
      role,
    },
  ]).returning({ id: usersTable.id });
  created.userIds.push(seller.id, caller.id);

  const [listing] = await db.insert(listingsTable).values({
    sellerId: seller.id,
    suburb: "Regression Authorization Test",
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
    buyerId: caller.id,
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
    stage: "lodgement",
    status: "active",
  }).returning({ id: casesTable.id });
  created.caseIds.push(txCase.id);

  if (role === "transfer_attorney") {
    await db.insert(casePartiesTable).values({
      caseId: txCase.id,
      role,
      userId: caller.id,
      name: "Transfer Attorney",
      status: "active",
    });
  }

  const token = crypto.randomUUID();
  await db.insert(sessionsTable).values({
    userId: caller.id,
    token,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  return { callerId: caller.id, caseId: txCase.id, token };
}

describe("POST /api/cases/:caseId/regress-stage authorization", () => {
  it("rejects a transfer attorney whose removal commits before the locked transition", async () => {
    const { callerId, caseId, token } = await seedLodgementCase("transfer_attorney");

    let releaseRemoval!: () => void;
    const removalMayCommit = new Promise<void>(resolve => {
      releaseRemoval = resolve;
    });
    let signalCaseLocked!: () => void;
    const caseLocked = new Promise<void>(resolve => {
      signalCaseLocked = resolve;
    });

    const removal = db.transaction(async tx => {
      await tx.execute(sql`SELECT id FROM ${casesTable} WHERE ${casesTable.id} = ${caseId} FOR UPDATE`);
      signalCaseLocked();
      await removalMayCommit;
      await tx.update(casePartiesTable)
        .set({ status: "removed" })
        .where(and(
          eq(casePartiesTable.caseId, caseId),
          eq(casePartiesTable.userId, callerId),
        ));
    });

    await caseLocked;
    let rejectionSettled = false;
    const rejection = supertest(app)
      .post(`/api/cases/${caseId}/regress-stage`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: "Documents rejected by Deeds Office" })
      .then(response => {
        rejectionSettled = true;
        return response;
      });

    await new Promise(resolve => setTimeout(resolve, 50));
    expect(rejectionSettled).toBe(false);
    releaseRemoval();
    await removal;

    const response = await rejection;
    expect(response.status).toBe(403);

    const [txCase] = await db.select({ stage: casesTable.stage })
      .from(casesTable)
      .where(eq(casesTable.id, caseId));
    expect(txCase.stage).toBe("lodgement");

    const events = await db.select({ id: auditEventsTable.id })
      .from(auditEventsTable)
      .where(and(
        eq(auditEventsTable.caseId, caseId),
        eq(auditEventsTable.eventType, "stage_regressed"),
      ));
    expect(events).toHaveLength(0);
  });

  it("allows an admin without case-party membership to regress the locked case", async () => {
    const { caseId, token } = await seedLodgementCase("admin");

    const response = await supertest(app)
      .post(`/api/cases/${caseId}/regress-stage`)
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: "Admin-recorded Deeds Office rejection" });

    expect(response.status).toBe(200);
    expect(response.body.stage).toBe("compliance_clearances");
  });
});