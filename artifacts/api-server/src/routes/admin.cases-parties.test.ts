import { afterEach, describe, expect, it } from "vitest";
import supertest from "supertest";
import {
  db,
  usersTable,
  sessionsTable,
  listingsTable,
  offersTable,
  casesTable,
  casePartiesTable,
  caseTasksTable,
} from "@workspace/db";
import { and, eq, inArray } from "drizzle-orm";
import app from "../app";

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

async function seedUser(role: string, tag: string) {
  const [user] = await db
    .insert(usersTable)
    .values({
      email: `${role}-${tag}-${crypto.randomUUID()}@test.invalid`,
      passwordHash: "x",
      firstName: role,
      lastName: "Test",
      role: role as any,
    })
    .returning({ id: usersTable.id, email: usersTable.email });
  created.userIds.push(user.id);
  return user;
}

async function seedActiveCase() {
  const admin = await seedUser("admin", "admin-cases-parties");
  const seller = await seedUser("seller", "admin-cases-parties");
  const buyer = await seedUser("buyer", "admin-cases-parties");

  const token = crypto.randomUUID();
  await db.insert(sessionsTable).values({
    userId: admin.id,
    token,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });

  const [listing] = await db
    .insert(listingsTable)
    .values({
      sellerId: seller.id,
      suburb: "Admin Parties Test",
      city: "Johannesburg",
      province: "Gauteng",
      propertyType: "freehold",
      erfSize: 300,
      beds: 3,
      baths: 2,
      garages: 1,
      askingPrice: 1_000_000,
      status: "live",
    })
    .returning({ id: listingsTable.id });
  created.listingIds.push(listing.id);

  const [offer] = await db
    .insert(offersTable)
    .values({
      listingId: listing.id,
      buyerId: buyer.id,
      sellerId: seller.id,
      offerPrice: 900_000,
      depositAmount: 90_000,
      financeType: "bond",
      occupationDate: "2026-11-01",
      status: "accepted",
    })
    .returning({ id: offersTable.id });
  created.offerIds.push(offer.id);

  const [txCase] = await db
    .insert(casesTable)
    .values({
      listingId: listing.id,
      offerId: offer.id,
      status: "active",
      stage: "attorneys_appointed",
    })
    .returning({ id: casesTable.id });
  created.caseIds.push(txCase.id);

  return { caseId: txCase.id, token };
}

async function addProfessional(caseId: string, role: "transfer_attorney" | "bond_attorney", tag: string) {
  const professional = await seedUser(role, tag);
  await db.insert(casePartiesTable).values({
    caseId,
    role,
    userId: professional.id,
    name: `${role} Test`,
    email: professional.email,
    status: "active",
  });
  return professional;
}

async function inviteProfessional(
  caseId: string,
  role: "transfer_attorney" | "bond_attorney",
  details: { name: string; email: string; createdAt: Date },
) {
  await db.insert(casePartiesTable).values({
    caseId,
    role,
    name: details.name,
    email: details.email,
    status: "invited",
    createdAt: details.createdAt,
  });
}
async function getAdminCase(token: string, caseId: string) {
  const response = await supertest(app)
    .get("/api/admin/cases")
    .set("Authorization", `Bearer ${token}`)
    .expect(200);
  return response.body.cases.find((item: { id: string }) => item.id === caseId);
}

describe("GET /api/admin/cases — live professional assignments", () => {
  it("returns pending invitee details and timestamps without exposing active professionals", async () => {
    const { caseId, token } = await seedActiveCase();

    const invitedAt = new Date("2026-09-01T10:00:00.000Z");
    await addProfessional(caseId, "transfer_attorney", "original-transfer");
    const originalBondAttorney = await addProfessional(caseId, "bond_attorney", "original-bond");

    const fullyAssigned = await getAdminCase(token, caseId);
    expect(fullyAssigned).toBeDefined();
    expect(fullyAssigned.unassignedPros).toBe(false);
    expect(fullyAssigned.missingRoles).toEqual([]);

    await db.update(casePartiesTable)
      .set({ status: "removed" })
      .where(and(
        eq(casePartiesTable.caseId, caseId),
        eq(casePartiesTable.userId, originalBondAttorney.id),
      ));

    const afterRemoval = await getAdminCase(token, caseId);
    expect(afterRemoval).toBeDefined();
    expect(afterRemoval.unassignedPros).toBe(true);
    expect(afterRemoval.missingRoles).toEqual(["bond_attorney"]);

    await addProfessional(caseId, "bond_attorney", "replacement-bond");

    const afterReplacement = await getAdminCase(token, caseId);
    expect(afterReplacement).toBeDefined();
    expect(afterReplacement.unassignedPros).toBe(false);
    expect(afterReplacement.missingRoles).toEqual([]);
  });

  it("uses only an active professional for overdue-task responsibility details", async () => {
    const { caseId, token } = await seedActiveCase();
    const removedAttorney = await addProfessional(caseId, "transfer_attorney", "removed-transfer");

    await db.insert(caseTasksTable).values({
      caseId,
      title: "Overdue transfer task",
      assignedRole: "transfer_attorney",
      status: "pending",
      lane: "transfer_attorney",
      dueDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });

    await db.update(casePartiesTable)
      .set({ status: "removed" })
      .where(and(
        eq(casePartiesTable.caseId, caseId),
        eq(casePartiesTable.userId, removedAttorney.id),
      ));

    const afterRemoval = await getAdminCase(token, caseId);
    expect(afterRemoval.overdueTasks).toHaveLength(1);
    expect(afterRemoval.overdueTasks[0]).toMatchObject({
      assignedRole: "transfer_attorney",
      responsiblePartyName: null,
      responsiblePartyEmail: null,
    });

    const replacementAttorney = await addProfessional(caseId, "transfer_attorney", "replacement-transfer");

    const afterReplacement = await getAdminCase(token, caseId);
    expect(afterReplacement.overdueTasks).toHaveLength(1);
    expect(afterReplacement.overdueTasks[0]).toMatchObject({
      assignedRole: "transfer_attorney",
      responsiblePartyName: "transfer_attorney Test",
      responsiblePartyEmail: replacementAttorney.email,
    });
  });

  it("aggregates parties and overdue tasks for more than 20 active cases", async () => {
    const admin = await seedUser("admin", "large-portfolio");
    const seller = await seedUser("seller", "large-portfolio");
    const buyer = await seedUser("buyer", "large-portfolio");
    const transferAttorney = await seedUser("transfer_attorney", "large-portfolio");

    const token = crypto.randomUUID();
    await db.insert(sessionsTable).values({
      userId: admin.id,
      token,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });

    const portfolioSize = 21;
    const listings = await db
      .insert(listingsTable)
      .values(Array.from({ length: portfolioSize }, (_, index) => ({
        sellerId: seller.id,
        suburb: `Large Portfolio ${index + 1}`,
        city: "Johannesburg",
        province: "Gauteng",
        propertyType: "freehold" as const,
        erfSize: 300,
        beds: 3,
        baths: 2,
        garages: 1,
        askingPrice: 1_000_000 + index,
        status: "live" as const,
      })))
      .returning({ id: listingsTable.id });
    created.listingIds.push(...listings.map(({ id }) => id));

    const offers = await db
      .insert(offersTable)
      .values(listings.map((listing, index) => ({
        listingId: listing.id,
        buyerId: buyer.id,
        sellerId: seller.id,
        offerPrice: 900_000 + index,
        depositAmount: 90_000,
        financeType: "bond" as const,
        occupationDate: "2026-11-01",
        status: "accepted" as const,
      })))
      .returning({ id: offersTable.id });
    created.offerIds.push(...offers.map(({ id }) => id));

    const cases = await db
      .insert(casesTable)
      .values(listings.map((listing, index) => ({
        listingId: listing.id,
        offerId: offers[index].id,
        status: "active" as const,
        stage: "attorneys_appointed" as const,
      })))
      .returning({ id: casesTable.id });
    created.caseIds.push(...cases.map(({ id }) => id));

    await db.insert(casePartiesTable).values(cases.map(({ id: caseId }, index) => ({
      caseId,
      role: "transfer_attorney" as const,
      userId: transferAttorney.id,
      name: `Portfolio Attorney ${index + 1}`,
      email: transferAttorney.email,
      status: "active" as const,
    })));

    await db.insert(caseTasksTable).values(cases.map(({ id: caseId }, index) => ({
      caseId,
      title: `Overdue portfolio task ${index + 1}`,
      assignedRole: "transfer_attorney",
      status: "pending" as const,
      lane: "transfer_attorney" as const,
      dueDate: new Date(Date.now() - (index + 1) * 24 * 60 * 60 * 1000),
    })));

    const response = await supertest(app)
      .get("/api/admin/cases")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    const createdCaseIds = new Set(cases.map(({ id }) => id));
    const portfolioCases = response.body.cases.filter(
      (item: { id: string }) => createdCaseIds.has(item.id),
    );

    expect(portfolioCases).toHaveLength(portfolioSize);
    for (const portfolioCase of portfolioCases) {
      expect(portfolioCase.pendingTaskCount).toBe(1);
      expect(portfolioCase.overdueTasks).toHaveLength(1);
      expect(portfolioCase.overdueTasks[0]).toMatchObject({
        assignedRole: "transfer_attorney",
        responsiblePartyEmail: transferAttorney.email,
      });
      expect(portfolioCase.overdueTasks[0].responsiblePartyName).toMatch(/^Portfolio Attorney \d+$/);
      expect(portfolioCase.overdueTasks[0].daysOverdue).toBeGreaterThanOrEqual(1);
    }
  });
});
