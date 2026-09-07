import { afterEach, describe, expect, it } from "vitest";
import express from "express";
import supertest from "supertest";
import {
  bondApplicationsTable,
  auditEventsTable,
  casePartiesTable,
  caseTasksTable,
  casesTable,
  db,
  lenderOffersTable,
  listingsTable,
  notificationsTable,
  offersTable,
  sessionsTable,
  usersTable,
} from "@workspace/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { LENDER_PROVIDERS, type LenderOfferResult, type LenderProvider } from "../services/bond-marketplace";
import bondRouter, { classifyApplicationComplexity, createAttorneyHandoff, fanOutToLenders } from "./bond";

const app = express();
app.use(express.json());
app.use("/api", bondRouter);

const created = {
  userIds: [] as string[],
  listingIds: [] as string[],
  offerIds: [] as string[],
  caseIds: [] as string[],
};

const originalProviders = [...LENDER_PROVIDERS];

afterEach(async () => {
  LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, ...originalProviders);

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

async function seedActiveBondApplication() {
  const [seller, buyer] = await db
    .insert(usersTable)
    .values([
      {
        email: `bond-cancel-seller-${crypto.randomUUID()}@test.invalid`,
        passwordHash: "x",
        firstName: "Seller",
        lastName: "Test",
        role: "seller",
      },
      {
        email: `bond-cancel-buyer-${crypto.randomUUID()}@test.invalid`,
        passwordHash: "x",
        firstName: "Buyer",
        lastName: "Test",
        role: "buyer",
      },
    ])
    .returning({ id: usersTable.id });
  created.userIds.push(seller.id, buyer.id);

  const [listing] = await db
    .insert(listingsTable)
    .values({
      sellerId: seller.id,
      suburb: "Bond Cancellation Test",
      city: "Johannesburg",
      province: "Gauteng",
      propertyType: "freehold",
      erfSize: 300,
      beds: 3,
      baths: 2,
      garages: 1,
      askingPrice: 1_000_000_00,
      status: "under_offer",
    })
    .returning({ id: listingsTable.id });
  created.listingIds.push(listing.id);

  const [offer] = await db
    .insert(offersTable)
    .values({
      listingId: listing.id,
      buyerId: buyer.id,
      sellerId: seller.id,
      offerPrice: 900_000_00,
      depositAmount: 90_000_00,
      financeType: "bond",
      occupationDate: "2026-10-01",
      status: "accepted",
    })
    .returning({ id: offersTable.id });
  created.offerIds.push(offer.id);

  const [txCase] = await db
    .insert(casesTable)
    .values({
      listingId: listing.id,
      offerId: offer.id,
      stage: "bond_application",
      status: "active",
    })
    .returning({ id: casesTable.id });
  created.caseIds.push(txCase.id);

  const applicationId = `bond-cancel-${crypto.randomUUID()}`;
  await db.insert(bondApplicationsTable).values({
    id: applicationId,
    caseId: txCase.id,
    buyerId: buyer.id,
    loanAmount: 810_000_00,
    depositAmount: 90_000_00,
    propertyValue: 900_000_00,
    incomeMonthly: 80_000_00,
    expensesMonthly: 20_000_00,
    employmentType: "employed",
    employmentDurationMonths: 36,
    termMonths: 240,
    status: "submitted",
  });

  return { applicationId, buyerId: buyer.id, caseId: txCase.id };
}

async function seedApprovedLenderOffer() {
  const seeded = await seedActiveBondApplication();
  const token = crypto.randomUUID();
  await db.insert(sessionsTable).values({
    userId: seeded.buyerId,
    token,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  await db.insert(casePartiesTable).values({
    caseId: seeded.caseId,
    role: "buyer",
    userId: seeded.buyerId,
    name: "Bond Cancellation Buyer",
    status: "active",
  });
  const [lenderOffer] = await db.insert(lenderOffersTable).values({
    applicationId: seeded.applicationId,
    caseId: seeded.caseId,
    lenderCode: "RACE",
    lenderName: "Race Test Lender",
    status: "approved_in_principle",
    approvedAmount: 810_000_00,
    interestRate: "11.25",
    termMonths: 240,
    monthlyPayment: 85_000_00,
  }).returning({ id: lenderOffersTable.id });

  return { ...seeded, lenderOfferId: lenderOffer.id, token };
}

describe("bond lender processing cancellation", () => {
  it("rejects lender-offer acceptance waiting behind a concurrent cancellation", async () => {
    const { applicationId, caseId, lenderOfferId, token } = await seedApprovedLenderOffer();

    let releaseCancellation!: () => void;
    const cancellationMayCommit = new Promise<void>(resolve => {
      releaseCancellation = resolve;
    });
    let signalCaseLocked!: () => void;
    const caseLocked = new Promise<void>(resolve => {
      signalCaseLocked = resolve;
    });

    const cancellation = db.transaction(async tx => {
      await tx.execute(sql`SELECT id FROM ${casesTable} WHERE ${casesTable.id} = ${caseId} FOR UPDATE`);
      signalCaseLocked();
      await cancellationMayCommit;
      await tx.update(casesTable).set({ status: "cancelled" }).where(eq(casesTable.id, caseId));
    });

    await caseLocked;
    let acceptanceSettled = false;
    const acceptance = supertest(app)
      .post(`/api/cases/${caseId}/bond/accept/${lenderOfferId}`)
      .set("Authorization", `Bearer ${token}`)
      .send()
      .then(response => {
        acceptanceSettled = true;
        return response;
      });

    await new Promise(resolve => setTimeout(resolve, 50));
    expect(acceptanceSettled).toBe(false);
    releaseCancellation();

    await cancellation;
    const response = await acceptance;
    expect(response.status).toBe(409);
    expect(response.body.error).toBe("Cannot accept a bond offer on a cancelled case");

    const [txCase] = await db.select({
      status: casesTable.status,
      bondApplicationStatus: casesTable.bondApplicationStatus,
    }).from(casesTable).where(eq(casesTable.id, caseId));
    expect(txCase.status).toBe("cancelled");
    expect(txCase.bondApplicationStatus).not.toBe("final_grant");

    const [application] = await db.select({ status: bondApplicationsTable.status })
      .from(bondApplicationsTable).where(eq(bondApplicationsTable.id, applicationId));
    expect(application.status).not.toBe("granted");

    const [offer] = await db.select({ buyerAccepted: lenderOffersTable.buyerAccepted })
      .from(lenderOffersTable).where(eq(lenderOffersTable.id, lenderOfferId));
    expect(offer.buyerAccepted).toBe(false);

    const bondGrantedEvents = await db.select({ id: auditEventsTable.id })
      .from(auditEventsTable).where(and(
        eq(auditEventsTable.caseId, caseId),
        eq(auditEventsTable.eventType, "bond_granted"),
      ));
    expect(bondGrantedEvents).toHaveLength(0);

    const bondGrantedNotifications = await db.select({ id: notificationsTable.id })
      .from(notificationsTable).where(and(
        eq(notificationsTable.caseId, caseId),
        eq(notificationsTable.title, "Bond granted"),
      ));
    expect(bondGrantedNotifications).toHaveLength(0);
  });

  it("does not revive the application or notify the buyer when the case is cancelled mid-processing", async () => {
    const { applicationId, caseId } = await seedActiveBondApplication();

    let resolveLender!: (result: LenderOfferResult) => void;
    let signalEvaluationStarted!: () => void;
    const evaluationStarted = new Promise<void>(resolve => {
      signalEvaluationStarted = resolve;
    });
    const lenderResult = new Promise<LenderOfferResult>(resolve => {
      resolveLender = resolve;
    });
    const deferredProvider: LenderProvider = {
      code: "DEFERRED",
      name: "Deferred Test Lender",
      evaluate: async () => {
        signalEvaluationStarted();
        return lenderResult;
      },
    };
    LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, deferredProvider);

    const processing = fanOutToLenders(applicationId, caseId, {
      applicationId,
      caseId,
      loanAmount: 810_000_00,
      depositAmount: 90_000_00,
      propertyValue: 900_000_00,
      incomeMonthly: 80_000_00,
      expensesMonthly: 20_000_00,
      termMonths: 240,
      employmentType: "employed",
      employmentDurationMonths: 36,
    });

    await evaluationStarted;
    await db.update(casesTable).set({ status: "cancelled" }).where(eq(casesTable.id, caseId));

    resolveLender({
      lenderCode: "DEFERRED",
      lenderName: "Deferred Test Lender",
      status: "approved_in_principle",
      approvedAmount: 810_000_00,
      interestRate: 11.25,
      termMonths: 240,
      monthlyPayment: 85_000_00,
      delayMs: 0,
    });
    await processing;

    const [application] = await db
      .select({ status: bondApplicationsTable.status })
      .from(bondApplicationsTable)
      .where(eq(bondApplicationsTable.id, applicationId));
    expect(application.status).toBe("submitted");

    const notifications = await db
      .select({ id: notificationsTable.id })
      .from(notificationsTable)
      .where(and(
        eq(notificationsTable.caseId, caseId),
        eq(notificationsTable.title, "Bond application results ready"),
      ));
    expect(notifications).toHaveLength(0);

    const lateOffers = await db
      .select({ id: lenderOffersTable.id })
      .from(lenderOffersTable)
      .where(eq(lenderOffersTable.applicationId, applicationId));
    expect(lateOffers).toHaveLength(0);
  });
});

describe("app-led bond origination", () => {
  it("keeps ordinary employed applications app-led and explicitly classifies complex applications", () => {
    expect(classifyApplicationComplexity("employed", 0)).toEqual([]);
    expect(classifyApplicationComplexity("self_employed", 0)).toContain("self_employed_income");
    expect(classifyApplicationComplexity("employed", 1)).toContain("repeated_lender_declines");
  });

  it("creates the platform attorney handoff once when processing is retried", async () => {
    const { applicationId, buyerId, caseId } = await seedActiveBondApplication();
    const [attorney] = await db.insert(usersTable).values({
      email: `bond-handoff-attorney-${crypto.randomUUID()}@test.invalid`,
      passwordHash: "x",
      firstName: "Bond",
      lastName: "Attorney",
      role: "bond_attorney",
    }).returning({ id: usersTable.id });
    created.userIds.push(attorney.id);
    await db.insert(casePartiesTable).values({
      caseId,
      role: "bond_attorney",
      userId: attorney.id,
      name: "Bond Attorney",
      status: "active",
    });

    await createAttorneyHandoff(caseId, applicationId, "Test Lender");
    await createAttorneyHandoff(caseId, applicationId, "Test Lender");

    const tasks = await db.select().from(caseTasksTable).where(and(
      eq(caseTasksTable.caseId, caseId),
      eq(caseTasksTable.title, "Review platform guarantee instruction"),
    ));
    const events = await db.select().from(auditEventsTable).where(and(
      eq(auditEventsTable.caseId, caseId),
      eq(auditEventsTable.eventType, "bond_attorney_handoff"),
    ));
    expect(tasks).toHaveLength(1);
    expect(tasks[0].assignedUserId).toBe(attorney.id);
    expect(events).toHaveLength(1);
    expect(events[0].createdBy).toBe(buyerId);
  });
});