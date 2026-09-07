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

async function getAdminCase(token: string, caseId: string) {
  const response = await supertest(app)
    .get("/api/admin/cases")
    .set("Authorization", `Bearer ${token}`)
    .expect(200);
  return response.body.cases.find((item: { id: string }) => item.id === caseId);
}

describe("GET /api/admin/cases — live professional assignments", () => {
  it("reopens a missing role after removal and closes it after replacement", async () => {
    const { caseId, token } = await seedActiveCase();
    await addProfessional(caseId, "transfer_attorney", "original-transfer");
    const originalBondAttorney = await addProfessional(caseId, "bond_attorney", "original-bond");

    const fullyAssigned = await getAdminCase(token, caseId);
    expect(fullyAssigned).toBeDefined();
    expect(fullyAssigned.unassignedPros).toBe(false);
    expect(fullyAssigned.missingRoles).toEqual([]);

    await db.delete(casePartiesTable).where(and(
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
});