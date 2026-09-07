import { afterEach, describe, expect, it } from "vitest";
import express from "express";
import supertest from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import {
  auditEventsTable,
  bondApplicationsTable,
  casePartiesTable,
  caseTasksTable,
  casesTable,
  db,
  lenderOffersTable,
  notificationsTable,
  listingsTable,
  offersTable,
  sessionsTable,
  usersTable,
} from "@workspace/db";
import {
  LENDER_PROVIDERS,
  type LenderProvider,
} from "../services/bond-marketplace";
import bondRouter, { fanOutToLenders } from "./bond";

function createBondApp() {
  const app = express();
  app.use(express.json());
  app.use("/api", bondRouter);
  return app;
}

const app = createBondApp();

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

async function addAdminSession() {
  const suffix = crypto.randomUUID();
  const [admin] = await db
    .insert(usersTable)
    .values({
      email: `bond-authorization-admin-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Bond Authorization",
      lastName: "Admin",
      role: "admin",
    })
    .returning({ id: usersTable.id });
  created.userIds.push(admin.id);

  const token = crypto.randomUUID();
  await db.insert(sessionsTable).values({
    userId: admin.id,
    token,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });

  return { adminId: admin.id, token };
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

async function seedActiveBondEscalation() {
  const seeded = await seedCaseWithoutBondApplication();
  const suffix = crypto.randomUUID();
  const [adminA, adminB, originator] = await db
    .insert(usersTable)
    .values([
      {
        email: `bond-resolution-admin-a-${suffix}@test.invalid`,
        passwordHash: "x",
        firstName: "Bond Resolution",
        lastName: "Admin A",
        role: "admin",
      },
      {
        email: `bond-resolution-admin-b-${suffix}@test.invalid`,
        passwordHash: "x",
        firstName: "Bond Resolution",
        lastName: "Admin B",
        role: "admin",
      },
      {
        email: `bond-resolution-originator-${suffix}@test.invalid`,
        passwordHash: "x",
        firstName: "Bond Resolution",
        lastName: "Originator",
        role: "bond_originator",
      },
    ])
    .returning({ id: usersTable.id });
  created.userIds.push(adminA.id, adminB.id, originator.id);

  const adminAToken = crypto.randomUUID();
  const adminBToken = crypto.randomUUID();
  await db.insert(sessionsTable).values([
    {
      userId: adminA.id,
      token: adminAToken,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
    {
      userId: adminB.id,
      token: adminBToken,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  ]);

  const applicationId = `bond-resolution-${crypto.randomUUID()}`;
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
    status: "submitted",
    originationMode: "human_assisted",
    escalationStatus: "assigned",
    escalationInitiatedBy: seeded.buyerId,
    escalatedAt: new Date(),
  });

  const [originatorParty] = await db.insert(casePartiesTable).values({
    caseId: seeded.caseId,
    role: "bond_originator",
    userId: originator.id,
    name: "Bond Resolution Originator",
    status: "active",
  }).returning({ id: casePartiesTable.id });
  const [originatorTask] = await db.insert(caseTasksTable).values({
    caseId: seeded.caseId,
    title: "Resolve escalated bond application",
    assignedRole: "bond_originator",
    assignedUserId: originator.id,
    lane: "bond_originator",
    description: "Resolve the active human-assistance escalation.",
    status: "in_progress",
  }).returning({ id: caseTasksTable.id });

  return {
    ...seeded,
    adminAToken,
    adminBToken,
    applicationId,
    originatorPartyId: originatorParty.id,
    originatorTaskId: originatorTask.id,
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

async function waitForFailureAlert(applicationId: string) {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    const events = await db
      .select()
      .from(auditEventsTable)
      .where(eq(auditEventsTable.eventType, "bond_marketplace_total_failure"));
    const matching = events.filter(event =>
      (event.metadata as { applicationId?: string } | null)?.applicationId === applicationId
    );
    if (matching.length > 0) return matching;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for total lender failure alert");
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
        code: "AUTH_ADMIN_A",
        name: "Admin Authorization Lender A",
        evaluate: async () => ({
          lenderCode: "AUTH_ADMIN_A",
          lenderName: "Admin Authorization Lender A",
          status: "approved_in_principle",
          approvedAmount: 810_000_00,
          interestRate: 10.5,
          termMonths: 240,
          monthlyPayment: 80_000_00,
          delayMs: 0,
        }),
      },
      {
        code: "AUTH_ADMIN_B",
        name: "Admin Authorization Lender B",
        evaluate: async () => ({
          lenderCode: "AUTH_ADMIN_B",
          lenderName: "Admin Authorization Lender B",
          status: "declined",
          declineReason: "Admin authorization test decline",
          delayMs: 0,
        }),
      },
    ];

    const response = await supertest(app)
      .post("/api/bond/apply")
      .set("Authorization", `Bearer ${token}`)
      .send({
        caseId,
        loanAmount: 810_000_00,
        depositAmount: 90_000_00,
        propertyValue: 900_000_00,
        incomeMonthly: 80_000_00,
        expensesMonthly: 20_000_00,
        employmentType: "employed",
        employmentDurationMonths: 36,
        termMonths: 240,
      });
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
        .post(`/api/cases/${caseId}/bond/resolve-escalation`)
        .set("Authorization", `Bearer ${adminAToken}`)
        .send({ note: resolutionNotes[0] }),
      supertest(app)
        .post(`/api/cases/${caseId}/bond/resolve-escalation`)
        .set("Authorization", `Bearer ${adminBToken}`)
        .send({ note: resolutionNotes[1] }),
    ]);

    const success = responses.find(response => response.status === 200)!;

    expect(responses.map(response => response.status).sort()).toEqual([202, 409]);

    const accepted = responses.find(response => response.status === 202)!;
    const conflict = responses.find(response => response.status === 409)!;

    const [application] = await db
      .select()
      .from(bondApplicationsTable)
      .where(eq(bondApplicationsTable.id, applicationId));
    expect(conflict.body.applicationId).toBe(accepted.body.applicationId);
    expect(accepted.body.applicationId).not.toBe(declinedApplicationId);

    const applications = await db.select().from(bondApplicationsTable)
      .where(eq(bondApplicationsTable.caseId, caseId));

    const offers = await db.select().from(lenderOffersTable)
      .where(eq(lenderOffersTable.caseId, caseId));
    expect(applications).toHaveLength(1);
    expect(applications[0]).toMatchObject({
      id: response.body.applicationId,
      buyerId: adminId,
    });

    const lenderOffers = await waitForOffers(response.body.applicationId, providers.length);
    expect(lenderOffers).toHaveLength(providers.length);
    expect(new Set(lenderOffers.map(offer => offer.applicationId))).toEqual(
      new Set([accepted.body.applicationId]),
    );
    expect(new Set(lenderOffers.map(offer => offer.lenderCode))).toEqual(
      new Set(providers.map(provider => provider.code)),
    );
  });
  it("accepts exactly one of two concurrent retries across separate API servers and preserves the declined round", async () => {
    const {
      caseId,
      token,
      declinedApplicationId,
      priorOfferIds,
    } = await seedCaseWithDeclinedBondApplication();

    const providers: LenderProvider[] = [
      {
        code: "AUTH_ADMIN_A",
        name: "Admin Authorization Lender A",
        evaluate: async () => ({
          lenderCode: "AUTH_ADMIN_A",
          lenderName: "Admin Authorization Lender A",
          status: "approved_in_principle",
          approvedAmount: 810_000_00,
          interestRate: 10.5,
          termMonths: 240,
          monthlyPayment: 80_000_00,
          delayMs: 0,
        }),
      },
      {
        code: "AUTH_ADMIN_B",
        name: "Admin Authorization Lender B",
        evaluate: async () => ({
          lenderCode: "AUTH_ADMIN_B",
          lenderName: "Admin Authorization Lender B",
          status: "declined",
          declineReason: "Admin authorization test decline",
          delayMs: 0,
        }),
      },
    ];

    const response = await supertest(app)
      .post("/api/bond/apply")
      .set("Authorization", `Bearer ${token}`)
      .send({
        caseId,
        loanAmount: 810_000_00,
        depositAmount: 90_000_00,
        propertyValue: 900_000_00,
        incomeMonthly: 80_000_00,
        expensesMonthly: 20_000_00,
        employmentType: "employed",
        employmentDurationMonths: 36,
        termMonths: 240,
      });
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
    const firstServer = createBondApp();
    const secondServer = createBondApp();

    const responses = await Promise.all([
      supertest(app)
        .post(`/api/cases/${caseId}/bond/resolve-escalation`)
        .set("Authorization", `Bearer ${adminAToken}`)
        .send({ note: resolutionNotes[0] }),
      supertest(app)
        .post(`/api/cases/${caseId}/bond/resolve-escalation`)
        .set("Authorization", `Bearer ${adminBToken}`)
        .send({ note: resolutionNotes[1] }),
    ]);

    const success = responses.find(response => response.status === 200)!;

    expect(responses.map(response => response.status).sort()).toEqual([202, 409]);

    const accepted = responses.find(response => response.status === 202)!;
    const conflict = responses.find(response => response.status === 409)!;

    const [application] = await db
      .select()
      .from(bondApplicationsTable)
      .where(eq(bondApplicationsTable.id, applicationId));
    expect(conflict.body.applicationId).toBe(accepted.body.applicationId);
    expect(accepted.body.applicationId).not.toBe(declinedApplicationId);

    const applications = await db.select().from(bondApplicationsTable)
      .where(eq(bondApplicationsTable.caseId, caseId));

    const offers = await db.select().from(lenderOffersTable)
      .where(eq(lenderOffersTable.caseId, caseId));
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

    const { buyerId, caseId, token } = await seedCaseWithoutBondApplication();

    const {
      caseId,
      adminAToken,
      adminBToken,
      applicationId,
      originatorPartyId,
      originatorTaskId,
    } = await seedActiveBondEscalation();
    const { caseId, buyerId } = await seedCaseWithoutBondApplication();
    const suffix = crypto.randomUUID();
    const [admin] = await db.insert(usersTable).values({
      email: `bond-failure-admin-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Bond Failure",
      lastName: "Admin",
      role: "admin",
    }).returning({ id: usersTable.id });
    created.userIds.push(admin.id);

    const providers: LenderProvider[] = [
      {
        code: "AUTH_ADMIN_A",
        name: "Admin Authorization Lender A",
        evaluate: async () => ({
          lenderCode: "AUTH_ADMIN_A",
          lenderName: "Admin Authorization Lender A",
          status: "approved_in_principle",
          approvedAmount: 810_000_00,
          interestRate: 10.5,
          termMonths: 240,
          monthlyPayment: 80_000_00,
          delayMs: 0,
        }),
      },
      {
        code: "AUTH_ADMIN_B",
        name: "Admin Authorization Lender B",
        evaluate: async () => ({
          lenderCode: "AUTH_ADMIN_B",
          lenderName: "Admin Authorization Lender B",
          status: "declined",
          declineReason: "Admin authorization test decline",
          delayMs: 0,
        }),
      },
    ];

    const response = await supertest(app)
      .post("/api/bond/apply")
      .set("Authorization", `Bearer ${token}`)
      .send({
        caseId,
        loanAmount: 810_000_00,
        depositAmount: 90_000_00,
        propertyValue: 900_000_00,
        incomeMonthly: 80_000_00,
        expensesMonthly: 20_000_00,
        employmentType: "employed",
        employmentDurationMonths: 36,
        termMonths: 240,
      });
    LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, ...providers);

    const lenderApp = {
      applicationId: `ba-failure-${crypto.randomUUID()}`,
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
    const applicationId = lenderApp.applicationId;
    await db.insert(bondApplicationsTable).values({
      ...lenderApp,
      buyerId,
      status: "submitted",
    });

    await fanOutToLenders(applicationId, caseId, lenderApp, {
      maxAttempts: 1,
      retryDelayMs: 0,
    });
    const eventsAfterFirstAttempt = await waitForFailureAlert(applicationId);
    expect(eventsAfterFirstAttempt).toHaveLength(1);
    expect(eventsAfterFirstAttempt[0].description).toContain(applicationId);
    expect(eventsAfterFirstAttempt[0].description).toContain(caseId);
    expect(eventsAfterFirstAttempt[0].description).not.toContain(String(lenderApp.incomeMonthly));
    expect(eventsAfterFirstAttempt[0].description).not.toContain(String(lenderApp.loanAmount));

    await fanOutToLenders(applicationId, caseId, lenderApp, {
      maxAttempts: 1,
      retryDelayMs: 0,
    });

    const alerts = await db
      .select()
      .from(notificationsTable)
      .where(and(
        eq(notificationsTable.userId, admin.id),
        eq(notificationsTable.caseId, caseId),
        eq(notificationsTable.title, `Bond marketplace unavailable: ${applicationId}`),
      ));
    const eventsAfterRetry = (await db
      .select()
      .from(auditEventsTable)
      .where(eq(auditEventsTable.eventType, "bond_marketplace_total_failure")))
      .filter(event => (event.metadata as { applicationId?: string } | null)?.applicationId === applicationId);

    const { caseId } = await seedCaseWithoutBondApplication();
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

    const { adminId, token } = await addAdminSession();

    const [originatorParty] = await db
      .select()
      .from(casePartiesTable)
      .where(eq(casePartiesTable.id, originatorPartyId));

    const [originatorTask] = await db
      .select()
      .from(caseTasksTable)
      .where(eq(caseTasksTable.id, originatorTaskId));

    const resolutionNotes = [
      "Resolved by the first administrator.",
      "Resolved by the second administrator.",
    ];

    const resolutionEvents = await db
      .select()
      .from(auditEventsTable)
      .where(and(
        eq(auditEventsTable.caseId, caseId),
        eq(auditEventsTable.eventType, "bond_origination_resolved"),
      ));

    const seededOffers = await db.insert(lenderOffersTable).values([
      {
        applicationId: olderApplicationId,
        caseId,
        lenderCode: "OLDER_DECLINE",
        lenderName: "Older Decline",
        status: "declined",
      },
      {
        applicationId: newerApplicationId,
        caseId,
        lenderCode: "NEWER_PENDING",
        lenderName: "Newer Pending",
        status: "pending",
      },
    ]).returning({ id: lenderOffersTable.id });

    const newerCreatedAt = new Date("2026-09-02T08:00:00.000Z");

    const olderCreatedAt = new Date("2026-09-01T08:00:00.000Z");

    const olderApplicationId = `bond-history-older-${crypto.randomUUID()}`;

    const newerApplicationId = `bond-history-newer-${crypto.randomUUID()}`;
