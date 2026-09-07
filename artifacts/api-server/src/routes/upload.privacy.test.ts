import fs from "node:fs/promises";
import express from "express";
import supertest from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import {
  complianceItemsTable,
  db,
  listingsTable,
  mediaAssetsTable,
  sessionsTable,
  usersTable,
} from "@workspace/db";
import uploadRouter from "./upload";
import { filePathFor, uploadDirectory } from "../lib/upload-storage";

const app = express();
app.use((req, _res, next) => {
  (req as any).log = { info: () => undefined };
  next();
});
app.use("/api", uploadRouter);

const created = {
  userIds: [] as string[],
  listingIds: [] as string[],
  assetIds: [] as string[],
  files: [] as string[],
};

afterEach(async () => {
  await Promise.all(created.files.map(file => fs.rm(filePathFor(file), { force: true })));
  if (created.assetIds.length) await db.delete(mediaAssetsTable).where(inArray(mediaAssetsTable.id, created.assetIds));
  if (created.listingIds.length) await db.delete(listingsTable).where(inArray(listingsTable.id, created.listingIds));
  if (created.userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, created.userIds));
  created.userIds.length = created.listingIds.length = created.assetIds.length = created.files.length = 0;
});

async function seedUser(label: string) {
  const [user] = await db.insert(usersTable).values({
    email: `upload-privacy-${label}-${crypto.randomUUID()}@test.invalid`,
    passwordHash: "x",
    firstName: "Upload",
    lastName: label,
    role: "seller",
  }).returning({ id: usersTable.id });
  const token = crypto.randomUUID();
  await db.insert(sessionsTable).values({
    userId: user.id,
    token,
    expiresAt: new Date(Date.now() + 60_000),
  });
  created.userIds.push(user.id);
  return { user, token };
}

describe("uploaded file privacy", () => {
  it("keeps generic uploads private from creation and owner-bound", async () => {
    const owner = await seedUser("owner");
    const stranger = await seedUser("stranger");

    const upload = await supertest(app)
      .post("/api/upload")
      .set("Authorization", `Bearer ${owner.token}`)
      .attach("file", Buffer.from("sensitive identity"), {
        filename: "identity.pdf",
        contentType: "application/pdf",
      })
      .expect(200);
    created.files.push(upload.body.fileKey);

    expect(upload.body.url).toBe(`/api/private-files/${upload.body.fileKey}`);
    await supertest(app).get(`/api/files/${upload.body.fileKey}`).expect(404);
    await supertest(app).get(upload.body.url).expect(401);
    await supertest(app)
      .get(upload.body.url)
      .set("Authorization", `Bearer ${stranger.token}`)
      .expect(403);
    await supertest(app)
      .get(upload.body.url)
      .set("Authorization", `Bearer ${owner.token}`)
      .expect(200, "sensitive identity");
  });

  it("withdraws the owner staging URL after a document is attached", async () => {
    const owner = await seedUser("attachment-owner");
    const upload = await supertest(app)
      .post("/api/upload")
      .set("Authorization", `Bearer ${owner.token}`)
      .attach("file", Buffer.from("attached compliance document"), {
        filename: "compliance.pdf",
        contentType: "application/pdf",
      })
      .expect(200);
    created.files.push(upload.body.fileKey);

    const [listing] = await db.insert(listingsTable).values({
      sellerId: owner.user.id,
      suburb: "Attachment Test",
      city: "Johannesburg",
      province: "Gauteng",
      propertyType: "freehold",
      erfSize: 100,
      beds: 1,
      baths: 1,
      garages: 0,
      askingPrice: 500_000,
      status: "draft",
    }).returning({ id: listingsTable.id });
    created.listingIds.push(listing.id);
    await db.insert(complianceItemsTable).values({
      listingId: listing.id,
      key: "identity",
      label: "Identity",
      documentId: upload.body.fileKey,
      documentUrl: `/api/listings/${listing.id}/compliance/identity/download`,
    });

    await supertest(app)
      .get(upload.body.url)
      .set("Authorization", `Bearer ${owner.token}`)
      .expect(404);
  });

  it("continues serving registered listing media to logged-out buyers", async () => {
    const owner = await seedUser("listing-owner");
    const fileKey = `public-${crypto.randomUUID()}.jpg`;
    created.files.push(fileKey);
    await fs.mkdir(uploadDirectory, { recursive: true });
    await fs.writeFile(filePathFor(fileKey), "listing photo");

    const [listing] = await db.insert(listingsTable).values({
      sellerId: owner.user.id,
      suburb: "Privacy Test",
      city: "Johannesburg",
      province: "Gauteng",
      propertyType: "freehold",
      erfSize: 100,
      beds: 1,
      baths: 1,
      garages: 0,
      askingPrice: 500_000,
      status: "live",
    }).returning({ id: listingsTable.id });
    created.listingIds.push(listing.id);
    const [asset] = await db.insert(mediaAssetsTable).values({
      listingId: listing.id,
      assetType: "photo",
      url: `/api/files/${fileKey}`,
      storageKey: fileKey,
    }).returning({ id: mediaAssetsTable.id });
    created.assetIds.push(asset.id);

    await supertest(app).get(`/api/files/${fileKey}`).expect(200, "listing photo");
  });
});