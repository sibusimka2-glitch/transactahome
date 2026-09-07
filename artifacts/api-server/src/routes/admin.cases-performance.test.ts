import { afterAll, describe, expect, it } from "vitest";
import supertest from "supertest";
import {
  bondApplicationsTable,
  casePartiesTable,
  casesTable,
  caseTasksTable,
  db,
  listingsTable,
  offersTable,
  sessionsTable,
  usersTable,
} from "@workspace/db";
import { inArray } from "drizzle-orm";
import app from "../app";

const PORTFOLIO_SIZE = 500;
const ADMIN_CASES_RESPONSE_BUDGET_MS = 2_000;
const runId = crypto.randomUUID();
const created = {
  userIds: [] as string[],
  caseIds: [] as string[],
  listingIds: [] as string[],
  offerIds: [] as string[],
};

afterAll(async () => {
  if (created.caseIds.length) await db.delete(casesTable).where(inArray(casesTable.id, created.caseIds));
  if (created.offerIds.length) await db.delete(offersTable).where(inArray(offersTable.id, created.offerIds));
  if (created.listingIds.length) await db.delete(listingsTable).where(inArray(listingsTable.id, created.listingIds));
  if (created.userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, created.userIds));
});

async function seedUser(role: "admin" | "seller" | "buyer" | "transfer_attorney" | "bond_attorney") {
  const [user] = await db.insert(usersTable).values({
    email: `${role}-${runId}@test.invalid`,
    passwordHash: "x",
    firstName: role,
    lastName: "Performance",
    role,
  }).returning({ id: usersTable.id, email: usersTable.email });
  created.userIds.push(user.id);
  return user;
}

describe("GET /api/admin/cases — large portfolio performance", () => {
  it("returns a 500-case portfolio within the 2 second API budget", async () => {
    const [admin, seller, buyer, transferAttorney, bondAttorney] = await Promise.all([
      seedUser("admin"),
      seedUser("seller"),
      seedUser("buyer"),
      seedUser("transfer_attorney"),
      seedUser("bond_attorney"),
    ]);
    const token = crypto.randomUUID();
    await db.insert(sessionsTable).values({
      userId: admin.id,
      token,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });

    const listings = await db.insert(listingsTable).values(
      Array.from({ length: PORTFOLIO_SIZE }, (_, index) => ({
        sellerId: seller.id,
        suburb: `Performance ${runId} ${index}`,
        city: "Johannesburg",
        province: "Gauteng",
        propertyType: "freehold" as const,
        erfSize: 300,
        beds: 3,
        baths: 2,
        garages: 1,
        askingPrice: 1_000_000 + index,
        status: "live" as const,
      })),
    ).returning({ id: listingsTable.id });
    created.listingIds.push(...listings.map(row => row.id));

    const offers = await db.insert(offersTable).values(
      listings.map((listing, index) => ({
        listingId: listing.id,
        buyerId: buyer.id,
        sellerId: seller.id,
        offerPrice: 900_000 + index,
        depositAmount: 90_000,
        financeType: "bond" as const,
        occupationDate: "2026-11-01",
        status: "accepted" as const,
      })),
    ).returning({ id: offersTable.id });
    created.offerIds.push(...offers.map(row => row.id));

    const cases = await db.insert(casesTable).values(
      listings.map((listing, index) => ({
        listingId: listing.id,
        offerId: offers[index].id,
        status: "active" as const,
        stage: "attorneys_appointed" as const,
        healthStatus: index % 20 === 0 ? "stalled" : index % 5 === 0 ? "at_risk" : "on_track",
      })),
    ).returning({ id: casesTable.id });
    created.caseIds.push(...cases.map(row => row.id));

    await db.insert(casePartiesTable).values(cases.flatMap(({ id: caseId }) => [
      {
        caseId,
        role: "transfer_attorney" as const,
        userId: transferAttorney.id,
        name: "Transfer Attorney",
        email: transferAttorney.email,
        status: "active" as const,
      },
      {
        caseId,
        role: "bond_attorney" as const,
        userId: bondAttorney.id,
        name: "Bond Attorney",
        email: bondAttorney.email,
        status: "active" as const,
      },
    ]));

    const now = Date.now();
    await db.insert(caseTasksTable).values(cases.flatMap(({ id: caseId }, caseIndex) =>
      Array.from({ length: 4 }, (_, taskIndex) => ({
        caseId,
        title: `Performance task ${caseIndex}-${taskIndex}`,
        assignedRole: taskIndex % 2 === 0 ? "transfer_attorney" : "bond_attorney",
        status: "pending" as const,
        lane: taskIndex % 2 === 0 ? "transfer_attorney" as const : "bond_attorney" as const,
        dueDate: new Date(now - (taskIndex + 1) * 24 * 60 * 60 * 1000),
      })),
    ));

    await db.insert(bondApplicationsTable).values(cases.flatMap(({ id: caseId }, index) =>
      [0, 1].map(version => ({
        id: `${runId}-${index}-${version}`,
        caseId,
        buyerId: buyer.id,
        loanAmount: 800_000,
        propertyValue: 1_000_000,
        incomeMonthly: 80_000,
        expensesMonthly: 30_000,
        createdAt: new Date(now - (1 - version) * 60_000),
      })),
    ));

    const startedAt = performance.now();
    const response = await supertest(app)
      .get("/api/admin/cases")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    const elapsedMs = performance.now() - startedAt;

    const caseIds = new Set(cases.map(row => row.id));
    expect(response.body.cases.filter((row: { id: string }) => caseIds.has(row.id))).toHaveLength(PORTFOLIO_SIZE);
    expect(elapsedMs).toBeLessThan(ADMIN_CASES_RESPONSE_BUDGET_MS);
  }, 30_000);
});