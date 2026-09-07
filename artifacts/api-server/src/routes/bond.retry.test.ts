import { afterEach, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import {
  auditEventsTable,
  bondApplicationsTable,
  casesTable,
  db,
  lenderOffersTable,
  listingsTable,
  offersTable,
  usersTable,
} from "@workspace/db";
import { LENDER_PROVIDERS, type LenderProvider } from "../services/bond-marketplace";
import { fanOutToLenders, recoverInterruptedLenderRetries } from "./bond";

const created = {
  userIds: [] as string[],
  listingIds: [] as string[],
  offerIds: [] as string[],
  caseIds: [] as string[],
};
const originalProviders = [...LENDER_PROVIDERS];

afterEach(async () => {
  LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, ...originalProviders);
  if (created.caseIds.length) await db.delete(casesTable).where(inArray(casesTable.id, created.caseIds));
  if (created.offerIds.length) await db.delete(offersTable).where(inArray(offersTable.id, created.offerIds));
  if (created.listingIds.length) await db.delete(listingsTable).where(inArray(listingsTable.id, created.listingIds));
  if (created.userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, created.userIds));
  Object.values(created).forEach(ids => { ids.length = 0; });
});

async function seedApplication() {
  const suffix = crypto.randomUUID();
  const [seller, buyer] = await db.insert(usersTable).values([
    { email: `retry-seller-${suffix}@test.invalid`, passwordHash: "x", firstName: "Retry", lastName: "Seller", role: "seller" },
    { email: `retry-buyer-${suffix}@test.invalid`, passwordHash: "x", firstName: "Retry", lastName: "Buyer", role: "buyer" },
  ]).returning({ id: usersTable.id });
  created.userIds.push(seller.id, buyer.id);
  const [listing] = await db.insert(listingsTable).values({
    sellerId: seller.id, suburb: "Retry Test", city: "Johannesburg", province: "Gauteng",
    propertyType: "freehold", erfSize: 300, beds: 3, baths: 2, garages: 1,
    askingPrice: 1_000_000_00, status: "under_offer",
  }).returning({ id: listingsTable.id });
  created.listingIds.push(listing.id);
  const [offer] = await db.insert(offersTable).values({
    listingId: listing.id, buyerId: buyer.id, sellerId: seller.id, offerPrice: 900_000_00,
    depositAmount: 90_000_00, financeType: "bond", occupationDate: "2026-10-01", status: "accepted",
  }).returning({ id: offersTable.id });
  created.offerIds.push(offer.id);
  const [txCase] = await db.insert(casesTable).values({
    listingId: listing.id, offerId: offer.id, stage: "bond_application", status: "active",
  }).returning({ id: casesTable.id });
  created.caseIds.push(txCase.id);
  const applicationId = `bond-retry-${suffix}`;
  await db.insert(bondApplicationsTable).values({
    id: applicationId, caseId: txCase.id, buyerId: buyer.id,
    loanAmount: 810_000_00, depositAmount: 90_000_00, propertyValue: 900_000_00,
    incomeMonthly: 80_000_00, expensesMonthly: 20_000_00, employmentType: "employed",
    employmentDurationMonths: 36, termMonths: 240, status: "submitted",
  });
  return {
    applicationId,
    buyerId: buyer.id,
    caseId: txCase.id,
    app: {
      applicationId, caseId: txCase.id, loanAmount: 810_000_00, depositAmount: 90_000_00,
      propertyValue: 900_000_00, incomeMonthly: 80_000_00, expensesMonthly: 20_000_00,
      employmentType: "employed", employmentDurationMonths: 36, termMonths: 240,
    },
  };
}

describe("bond lender outage retries", () => {
  it("recovers after a temporary total outage without duplicating a lender decision", async () => {
    const seeded = await seedApplication();
    let evaluations = 0;
    const provider: LenderProvider = {
      code: "RECOVERY", name: "Recovery Lender",
      evaluate: async () => {
        evaluations += 1;
        if (evaluations === 1) throw new Error("temporary outage");
        return {
          lenderCode: "RECOVERY", lenderName: "Recovery Lender", status: "approved_in_principle",
          approvedAmount: 810_000_00, interestRate: 10.5, termMonths: 240,
          monthlyPayment: 80_000_00, delayMs: 0,
        };
      },
    };
    LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, provider);

    await fanOutToLenders(seeded.applicationId, seeded.caseId, seeded.app, { maxAttempts: 3, retryDelayMs: 1 });

    const decisions = await db.select().from(lenderOffersTable)
      .where(eq(lenderOffersTable.applicationId, seeded.applicationId));
    expect(evaluations).toBe(2);
    expect(decisions).toHaveLength(1);
    expect(decisions[0].lenderCode).toBe("RECOVERY");
  });

  it("stops after the configured number of attempts when every lender remains unavailable", async () => {
    const seeded = await seedApplication();
    let evaluations = 0;
    LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, {
      code: "DOWN", name: "Unavailable Lender",
      evaluate: async () => {
        evaluations += 1;
        throw new Error("still unavailable");
      },
    });

    await fanOutToLenders(seeded.applicationId, seeded.caseId, seeded.app, { maxAttempts: 3, retryDelayMs: 1 });

    const decisions = await db.select().from(lenderOffersTable)
      .where(eq(lenderOffersTable.applicationId, seeded.applicationId));
    const [application] = await db.select().from(bondApplicationsTable)
      .where(eq(bondApplicationsTable.id, seeded.applicationId));
    expect(evaluations).toBe(3);
    expect(decisions).toHaveLength(0);
    expect(application.status).toBe("submitted");
    expect(application.lenderRetryAttempts).toBe(3);
  });

  it("resumes only the remaining attempts after a restart", async () => {
    const seeded = await seedApplication();
    await db.update(bondApplicationsTable)
      .set({ lenderRetryAttempts: 2 })
      .where(eq(bondApplicationsTable.id, seeded.applicationId));
    let evaluations = 0;
    LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, {
      code: "RESTART", name: "Restart Recovery Lender",
      evaluate: async () => {
        evaluations += 1;
        return {
          lenderCode: "RESTART", lenderName: "Restart Recovery Lender",
          status: "approved_in_principle", approvedAmount: seeded.app.loanAmount,
          interestRate: 10.25, termMonths: 240, monthlyPayment: 75_000_00, delayMs: 0,
        };
      },
    });

    const recovered = await recoverInterruptedLenderRetries({ maxAttempts: 3, retryDelayMs: 1 });

    const [application] = await db.select().from(bondApplicationsTable)
      .where(eq(bondApplicationsTable.id, seeded.applicationId));
    expect(recovered).toBe(1);
    expect(evaluations).toBe(1);
    expect(application.lenderRetryAttempts).toBe(3);
    expect(application.status).toBe("responses_received");
  });

  it("does not restart an application whose retry allowance is exhausted", async () => {
    const seeded = await seedApplication();
    await db.update(bondApplicationsTable)
      .set({ lenderRetryAttempts: 3 })
      .where(eq(bondApplicationsTable.id, seeded.applicationId));
    let evaluations = 0;
    LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, {
      code: "EXHAUSTED", name: "Exhausted Lender",
      evaluate: async () => {
        evaluations += 1;
        throw new Error("must not run");
      },
    });

    const recovered = await recoverInterruptedLenderRetries({ maxAttempts: 3, retryDelayMs: 1 });

    expect(recovered).toBe(0);
    expect(evaluations).toBe(0);
  });

  it("marks the matching outage recovered exactly once after a later lender response", async () => {
    const seeded = await seedApplication();
    const other = await seedApplication();
    const unavailable: LenderProvider = {
      code: "RECOVERY", name: "Recovery Lender",
      evaluate: async () => { throw new Error("temporary outage"); },
    };
    LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, unavailable);

    await fanOutToLenders(seeded.applicationId, seeded.caseId, seeded.app, { maxAttempts: 1 });
    await fanOutToLenders(other.applicationId, other.caseId, other.app, { maxAttempts: 1 });

    LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, {
      code: "RECOVERY", name: "Recovery Lender",
      evaluate: async () => ({
        lenderCode: "RECOVERY", lenderName: "Recovery Lender", status: "approved_in_principle",
        approvedAmount: 810_000_00, interestRate: 10.5, termMonths: 240,
        monthlyPayment: 80_000_00, delayMs: 0,
      }),
    });

    await fanOutToLenders(seeded.applicationId, seeded.caseId, seeded.app, { maxAttempts: 1 });
    await fanOutToLenders(seeded.applicationId, seeded.caseId, seeded.app, { maxAttempts: 1 });

    const events = await db.select().from(auditEventsTable)
      .where(eq(auditEventsTable.caseId, seeded.caseId));
    const failure = events.find(event => event.eventType === "bond_marketplace_total_failure");
    const recoveries = events.filter(event => event.eventType === "bond_marketplace_recovered");
    const otherEvents = await db.select().from(auditEventsTable)
      .where(eq(auditEventsTable.caseId, other.caseId));

    expect(failure?.metadata).toMatchObject({
      applicationId: seeded.applicationId,
      recovered: true,
      recoveryEventId: recoveries[0]?.id,
    });
    expect((failure?.metadata as { recoveredAt?: string } | null)?.recoveredAt).toBeTruthy();
    expect(recoveries).toHaveLength(1);
    expect(recoveries[0].metadata).toMatchObject({
      applicationId: seeded.applicationId,
      failureEventId: failure?.id,
    });
    expect(otherEvents.filter(event => event.eventType === "bond_marketplace_recovered")).toHaveLength(0);
    expect(otherEvents.find(event => event.eventType === "bond_marketplace_total_failure")?.metadata)
      .not.toMatchObject({ recovered: true });
  });

  it("does not retry after the case is cancelled during a total outage", async () => {
    const seeded = await seedApplication();
    let evaluations = 0;
    LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, {
      code: "CANCELLED", name: "Cancellation Lender",
      evaluate: async () => {
        evaluations += 1;
        await db.update(casesTable).set({ status: "cancelled" }).where(eq(casesTable.id, seeded.caseId));
        throw new Error("outage followed by cancellation");
      },
    });

    await fanOutToLenders(seeded.applicationId, seeded.caseId, seeded.app, { maxAttempts: 3, retryDelayMs: 1 });
    expect(evaluations).toBe(1);
  });

  it("does not retry an application after a newer round supersedes it", async () => {
    const seeded = await seedApplication();
    let evaluations = 0;
    LENDER_PROVIDERS.splice(0, LENDER_PROVIDERS.length, {
      code: "SUPERSEDED", name: "Superseded Lender",
      evaluate: async () => {
        evaluations += 1;
        await new Promise(resolve => setTimeout(resolve, 2));
        await db.insert(bondApplicationsTable).values({
          id: `${seeded.applicationId}-new`,
          caseId: seeded.caseId,
          buyerId: seeded.buyerId,
          loanAmount: seeded.app.loanAmount,
          depositAmount: seeded.app.depositAmount,
          propertyValue: seeded.app.propertyValue,
          incomeMonthly: seeded.app.incomeMonthly,
          expensesMonthly: seeded.app.expensesMonthly,
          employmentType: seeded.app.employmentType,
          employmentDurationMonths: seeded.app.employmentDurationMonths,
          termMonths: seeded.app.termMonths,
          status: "submitted",
        });
        throw new Error("outage followed by a newer round");
      },
    });

    await fanOutToLenders(seeded.applicationId, seeded.caseId, seeded.app, { maxAttempts: 3, retryDelayMs: 1 });
    expect(evaluations).toBe(1);
  });
});