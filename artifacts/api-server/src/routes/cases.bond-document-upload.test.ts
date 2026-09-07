import fs from "fs";
import path from "path";
import express from "express";
import supertest from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import {
  bondApplicationsTable,
  caseDocumentsTable,
  casePartiesTable,
  casesTable,
  db,
  listingsTable,
  offersTable,
  sessionsTable,
  usersTable,
} from "@workspace/db";
import casesRouter from "./cases";
import uploadRouter from "./upload";

const app = express();
app.use(express.json());
app.use("/api", casesRouter);
app.use("/api", uploadRouter);

const created = {
  userIds: [] as string[],
  listingIds: [] as string[],
  offerIds: [] as string[],
  caseIds: [] as string[],
};

afterEach(async () => {
  if (created.caseIds.length) await db.delete(casesTable).where(inArray(casesTable.id, created.caseIds));
  if (created.offerIds.length) await db.delete(offersTable).where(inArray(offersTable.id, created.offerIds));
  if (created.listingIds.length) await db.delete(listingsTable).where(inArray(listingsTable.id, created.listingIds));
  if (created.userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, created.userIds));
  created.caseIds.length = 0;
  created.offerIds.length = 0;
  created.listingIds.length = 0;
  created.userIds.length = 0;
});

async function seedBondCase() {
  const suffix = crypto.randomUUID();
  const [seller, buyer, outsider] = await db.insert(usersTable).values([
    { email: `bond-doc-seller-${suffix}@test.invalid`, passwordHash: "x", firstName: "Bond", lastName: "Seller", role: "seller" },
    { email: `bond-doc-buyer-${suffix}@test.invalid`, passwordHash: "x", firstName: "Bond", lastName: "Buyer", role: "buyer" },
    { email: `bond-doc-outsider-${suffix}@test.invalid`, passwordHash: "x", firstName: "Bond", lastName: "Outsider", role: "buyer" },
  ]).returning({ id: usersTable.id });
  created.userIds.push(seller.id, buyer.id, outsider.id);

  const buyerToken = crypto.randomUUID();
  const outsiderToken = crypto.randomUUID();
  await db.insert(sessionsTable).values([
    { userId: buyer.id, token: buyerToken, expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    { userId: outsider.id, token: outsiderToken, expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
  ]);

  const [listing] = await db.insert(listingsTable).values({
    sellerId: seller.id,
    suburb: "Private Document Test",
    city: "Test City",
    province: "Gauteng",
    propertyType: "freehold",
    erfSize: 300,
    beds: 3,
    baths: 2,
    garages: 1,
    askingPrice: 1_000_000_00,
    status: "live",
  }).returning({ id: listingsTable.id });
  created.listingIds.push(listing.id);

  const [offer] = await db.insert(offersTable).values({
    listingId: listing.id,
    buyerId: buyer.id,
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
    stage: "bond_application",
    status: "active",
  }).returning({ id: casesTable.id });
  created.caseIds.push(txCase.id);
  await db.insert(casePartiesTable).values([
    { caseId: txCase.id, role: "seller", userId: seller.id, name: "Bond Seller", status: "active" },
    { caseId: txCase.id, role: "buyer", userId: buyer.id, name: "Bond Buyer", status: "active" },
  ]);
  await db.insert(bondApplicationsTable).values({
    id: crypto.randomUUID(),
    caseId: txCase.id,
    buyerId: buyer.id,
    loanAmount: 810_000_00,
    depositAmount: 90_000_00,
    propertyValue: 900_000_00,
    incomeMonthly: 80_000_00,
    expensesMonthly: 20_000_00,
    employmentType: "employed",
  });

  return { caseId: txCase.id, buyerToken, outsiderToken };
}

describe("bond requirement document upload privacy", () => {
  it("keeps an uploaded bond document behind case authorization", async () => {
    const seeded = await seedBondCase();
    const upload = await supertest(app)
      .post(`/api/cases/${seeded.caseId}/documents/upload`)
      .set("Authorization", `Bearer ${seeded.buyerToken}`)
      .field("requirementKey", "identity")
      .field("documentType", "sa_id")
      .attach("file", Buffer.from("%PDF-1.4 private identity document"), {
        filename: "identity.pdf",
        contentType: "application/pdf",
      })
      .expect(201);

    const [stored] = await db.select().from(caseDocumentsTable).where(eq(caseDocumentsTable.id, upload.body.id));
    expect(stored.storageKey).toMatch(/^case-documents\/[^/]+\.pdf$/);

    await supertest(app).get(upload.body.url).expect(401);
    await supertest(app)
      .get(upload.body.url)
      .set("Authorization", `Bearer ${seeded.outsiderToken}`)
      .expect(403);
    await supertest(app)
      .get(`/api/files/${encodeURIComponent(stored.storageKey)}`)
      .expect(response => {
        if (response.status === 200) throw new Error("Private case document was served by the public file route");
      });

    const privatePath = path.join(process.env.PRIVATE_OBJECT_DIR ?? process.cwd(), stored.storageKey);
    await fs.promises.unlink(privatePath).catch(() => undefined);
  });
});