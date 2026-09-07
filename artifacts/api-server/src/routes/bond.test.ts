import { afterEach, describe, expect, it } from "vitest";
import express from "express";
import supertest from "supertest";
import { eq, inArray } from "drizzle-orm";
import {
  bondApplicationsTable,
  casePartiesTable,
  casesTable,
  db,
  lenderOffersTable,
  listingsTable,
  offersTable,
  sessionsTable,
  usersTable,
} from "@workspace/db";
import {
  LENDER_PROVIDERS,
  type LenderProvider,
} from "../services/bond-marketplace";
import bondRouter from "./bond";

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

  created.caseIds.length = 0;
  created.offerIds.length = 0;
  created.listingIds.length = 0;
  created.userIds.length = 0;
});


async function seedCaseWithoutBondApplication() {
  const suffix = crypto.randomUUID();
  const [seller, buyer] = await db
    .insert(usersTable)
    .values([
      {
        email: `bond-lock-seller-${suffix}@test.invalid`,
        passwordHash: "x",
        firstName: "Bond Lock",
        lastName: "Seller",
        role: "seller",
      },
      {
        email: `bond-lock-buyer-${suffix}@test.invalid`,
        passwordHash: "x",
        firstName: "Bond Lock",
        lastName: "Buyer",
        role: "buyer",
      },
    ])
    .returning({ id: usersTable.id });
  created.userIds.push(seller.id, buyer.id);

  const token = crypto.randomUUID();
  await db.insert(sessionsTable).values({
    userId: buyer.id,
    token,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });

  const [listing] = await db
    .insert(listingsTable)
    .values({
      sellerId: seller.id,
      suburb: "Bond Lock Test",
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

  await db.insert(casePartiesTable).values({
    caseId: txCase.id,
    role: "buyer",
    userId: buyer.id,
    name: "Bond Lock Buyer",
    status: "active",
  });

  return { buyerId: buyer.id, caseId: txCase.id, token };
}

async function addCasePartySession(caseId: string, role: "seller" | "conveyancer") {
  const suffix = crypto.randomUUID();
  const [user] = await db
    .insert(usersTable)
    .values({
      email: `bond-authorization-${role}-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Bond Authorization",
      lastName: role,
      role,
    })
    .returning({ id: usersTable.id });
  created.userIds.push(user.id);

  const token = crypto.randomUUID();
  await db.insert(sessionsTable).values({
    userId: user.id,
    token,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  await db.insert(casePartiesTable).values({
    caseId,
    role,
    userId: user.id,
    name: `Bond Authorization ${role}`,
    status: "active",
  });

  return token;
}

async function seedCaseWithDeclinedBondApplication() {
  const seeded = await seedCaseWithoutBondApplication();
  const applicationId = `bond-lock-declined-${crypto.randomUUID()}`;

  await db.insert(bondApplicationsTable).values({
    id: applicationId,
    caseId: seeded.caseId,
    buyerId: seeded.buyerId,
    loanAmount: 800_000_00,
    depositAmount: 100_000_00,
    propertyValue: 900_000_00,
    incomeMonthly: 75_000_00,
    expensesMonthly: 20_000_00,
    employmentType: "employed",
    employmentDurationMonths: 24,
    termMonths: 240,
    status: "declined",
  });

  const priorOffers = await db
    .insert(lenderOffersTable)
    .values([
      {
        applicationId,
        caseId: seeded.caseId,
        lenderCode: "PRIOR_A",
        lenderName: "Prior Lender A",
        status: "declined",
        declineReason: "Prior test decline A",
      },
      {
        applicationId,
        caseId: seeded.caseId,
        lenderCode: "PRIOR_B",
        lenderName: "Prior Lender B",
        status: "declined",
        declineReason: "Prior test decline B",
      },
    ])
    .returning({ id: lenderOffersTable.id });

  return {
    ...seeded,
    declinedApplicationId: applicationId,
    priorOfferIds: priorOffers.map(offer => offer.id),
  };
}

async function waitForOffers(applicationId: string, expectedCount: number) {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    const offers = await db
      .select()
      .from(lenderOffersTable)
      .where(eq(lenderOffersTable.applicationId, applicationId));
    if (offers.length === expectedCount) return offers;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${expectedCount} lender offers`);
}

describe("POST /api/bond/apply submission lock", () => {
  it("accepts exactly one of two concurrent first applications and creates one lender-offer set", async () => {
    const { caseId, token } = await seedCaseWithoutBondApplication();

    const applicationsBefore = await db
      .select()
      .from(bondApplicationsTable)
      .where(eq(bondApplicationsTable.caseId, caseId));
    expect(applicationsBefore).toHaveLength(0);

    const providers: LenderProvider[] = [
      {
        code: "RETRY_A",
        name: "Retry Test Lender A",
        evaluate: async () => ({
          lenderCode: "RETRY_A",
          lenderName: "Retry Test Lender A",
          status: "approved_in_principle",
          approvedAmount: 810_000_00,
          interestRate: 10.25,
          termMonths: 240,
          monthlyPayment: 79_000_00,
          delayMs: 0,
        }),
      },
      {
        code: "RETRY_B",
        name: "Retry Test Lender B",
        evaluate: async () => ({
          lenderCode: "RETRY_B",
          lenderName: "Retry Test Lender B",
          status: "declined",
          declineReason: "Retry test decline",
          delayMs: 0,
        }),
      },
    ];
    LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, ...providers);

    const payload = {
      caseId,
      loanAmount: 810_000_00,
      depositAmount: 90_000_00,
      propertyValue: 900_000_00,
      incomeMonthly: 80_000_00,
      expensesMonthly: 20_000_00,
      employmentType: "employed",
      employmentDurationMonths: 36,
      termMonths: 240,
    };

    const responses = await Promise.all([
      supertest(app)
        .post("/api/bond/apply")
        .set("Authorization", `Bearer ${token}`)
        .send(payload),
      supertest(app)
        .post("/api/bond/apply")
        .set("Authorization", `Bearer ${token}`)
        .send(payload),
    ]);

    expect(responses.map(response => response.status).sort()).toEqual([202, 409]);

    const accepted = responses.find(response => response.status === 202)!;
    const conflict = responses.find(response => response.status === 409)!;
    expect(conflict.body.applicationId).toBe(accepted.body.applicationId);

    const applications = await db
      .select()
      .from(bondApplicationsTable)
      .where(eq(bondApplicationsTable.caseId, caseId));
    expect(applications).toHaveLength(1);
    expect(applications[0].id).toBe(accepted.body.applicationId);

    const lenderOffers = await waitForOffers(accepted.body.applicationId, providers.length);
    expect(lenderOffers).toHaveLength(providers.length);
    expect(new Set(lenderOffers.map(offer => offer.applicationId))).toEqual(
      new Set([accepted.body.applicationId]),
    );
    expect(new Set(lenderOffers.map(offer => offer.lenderCode))).toEqual(
      new Set(providers.map(provider => provider.code)),
    );
  });

  it("accepts exactly one of two concurrent retries and preserves the declined round", async () => {
    const {
      caseId,
      token,
      declinedApplicationId,
      priorOfferIds,
    } = await seedCaseWithDeclinedBondApplication();

    const providers: LenderProvider[] = [
      {
        code: "RETRY_A",
        name: "Retry Test Lender A",
        evaluate: async () => ({
          lenderCode: "RETRY_A",
          lenderName: "Retry Test Lender A",
          status: "approved_in_principle",
          approvedAmount: 810_000_00,
          interestRate: 10.25,
          termMonths: 240,
          monthlyPayment: 79_000_00,
          delayMs: 0,
        }),
      },
      {
        code: "RETRY_B",
        name: "Retry Test Lender B",
        evaluate: async () => ({
          lenderCode: "RETRY_B",
          lenderName: "Retry Test Lender B",
          status: "declined",
          declineReason: "Retry test decline",
          delayMs: 0,
        }),
      },
    ];
    LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, ...providers);

    const payload = {
      caseId,
      loanAmount: 810_000_00,
      depositAmount: 90_000_00,
      propertyValue: 900_000_00,
      incomeMonthly: 80_000_00,
      expensesMonthly: 20_000_00,
      employmentType: "employed",
      employmentDurationMonths: 36,
      termMonths: 240,
    };

    const responses = await Promise.all([
      supertest(app)
        .post("/api/bond/apply")
        .set("Authorization", `Bearer ${token}`)
        .send(payload),
      supertest(app)
        .post("/api/bond/apply")
        .set("Authorization", `Bearer ${token}`)
        .send(payload),
    ]);

    expect(responses.map(response => response.status).sort()).toEqual([202, 409]);

    const accepted = responses.find(response => response.status === 202)!;
    const conflict = responses.find(response => response.status === 409)!;
    expect(conflict.body.applicationId).toBe(accepted.body.applicationId);
    expect(accepted.body.applicationId).not.toBe(declinedApplicationId);

    const applications = await db
      .select()
      .from(bondApplicationsTable)
      .where(eq(bondApplicationsTable.caseId, caseId));
    expect(applications).toHaveLength(2);
    expect(applications).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: declinedApplicationId,
        status: "declined",
      }),
      expect.objectContaining({
        id: accepted.body.applicationId,
      }),
    ]));

    const retryOffers = await waitForOffers(accepted.body.applicationId, providers.length);
    expect(retryOffers).toHaveLength(providers.length);
    expect(new Set(retryOffers.map(offer => offer.lenderCode))).toEqual(
      new Set(providers.map(provider => provider.code)),
    );

    const priorOffers = await db
      .select()
      .from(lenderOffersTable)
      .where(eq(lenderOffersTable.applicationId, declinedApplicationId));
    expect(priorOffers).toHaveLength(priorOfferIds.length);
    expect(new Set(priorOffers.map(offer => offer.id))).toEqual(new Set(priorOfferIds));
  });
});

describe("POST /api/bond/apply authorization", () => {
  it("allows the buyer but forbids seller and professional case parties without side effects", async () => {
    const { caseId, token: buyerToken } = await seedCaseWithoutBondApplication();
    const sellerToken = await addCasePartySession(caseId, "seller");
    const professionalToken = await addCasePartySession(caseId, "conveyancer");
    const payload = {
      caseId,
      loanAmount: 810_000_00,
      depositAmount: 90_000_00,
      propertyValue: 900_000_00,
      incomeMonthly: 80_000_00,
      expensesMonthly: 20_000_00,
      employmentType: "employed",
      employmentDurationMonths: 36,
      termMonths: 240,
    };

    const [sellerResponse, professionalResponse] = await Promise.all([
      supertest(app)
        .post("/api/bond/apply")
        .set("Authorization", `Bearer ${sellerToken}`)
        .send(payload),
      supertest(app)
        .post("/api/bond/apply")
        .set("Authorization", `Bearer ${professionalToken}`)
        .send(payload),
    ]);

    expect(sellerResponse.status).toBe(403);
    expect(professionalResponse.status).toBe(403);
    expect(await db.select().from(bondApplicationsTable).where(eq(bondApplicationsTable.caseId, caseId))).toHaveLength(0);
    expect(await db.select().from(lenderOffersTable).where(eq(lenderOffersTable.caseId, caseId))).toHaveLength(0);

    LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, {
      code: "AUTH_BUYER",
      name: "Authorization Test Lender",
      evaluate: async () => ({
        lenderCode: "AUTH_BUYER",
        lenderName: "Authorization Test Lender",
        status: "approved_in_principle",
        approvedAmount: 810_000_00,
        interestRate: 10.5,
        termMonths: 240,
        monthlyPayment: 80_000_00,
        delayMs: 0,
      }),
    });

    const buyerResponse = await supertest(app)
      .post("/api/bond/apply")
      .set("Authorization", `Bearer ${buyerToken}`)
      .send(payload);

    expect(buyerResponse.status).toBe(202);
    expect(await db.select().from(bondApplicationsTable).where(eq(bondApplicationsTable.caseId, caseId))).toHaveLength(1);
    expect(await waitForOffers(buyerResponse.body.applicationId, 1)).toHaveLength(1);
  });
});
