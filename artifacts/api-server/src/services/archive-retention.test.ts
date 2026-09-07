import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  caseArchivesTable,
  casesTable,
  db,
  listingsTable,
  offersTable,
  usersTable,
} from "@workspace/db";
import { eq, inArray, sql } from "drizzle-orm";
import { ensureTables } from "../lib/ensure-tables";
import {
  CASE_ARCHIVE_RETENTION_DAYS,
  cleanupExpiredCaseArchives,
  updateArchiveRetentionSafeguard,
} from "./archive-retention";

const ids = {
  users: [] as string[],
  listings: [] as string[],
  offers: [] as string[],
  cases: [] as string[],
};

async function createCase(status: "active" | "cancelled") {
  const [seller] = await db.insert(usersTable).values({
    email: `archive-retention-${crypto.randomUUID()}@test.invalid`,
    passwordHash: "x",
    firstName: "Archive",
    lastName: "Test",
    role: "seller",
  }).returning();
  ids.users.push(seller.id);

  const [listing] = await db.insert(listingsTable).values({
    sellerId: seller.id,
    suburb: "Retention",
    city: "Test City",
    province: "Gauteng",
    propertyType: "freehold",
    erfSize: 100,
    beds: 2,
    baths: 1,
    garages: 0,
    askingPrice: 100_000,
  }).returning();
  ids.listings.push(listing.id);

  const [offer] = await db.insert(offersTable).values({
    listingId: listing.id,
    buyerId: seller.id,
    sellerId: seller.id,
    status: "accepted",
    offerPrice: 100_000,
    depositAmount: 0,
    financeType: "cash",
    occupationDate: "2026-01-01",
  }).returning();
  ids.offers.push(offer.id);

  const [caseRow] = await db.insert(casesTable).values({
    listingId: listing.id,
    offerId: offer.id,
    status,
  }).returning();
  ids.cases.push(caseRow.id);
  return { caseId: caseRow.id, userId: seller.id };
}

beforeAll(async () => {
  await ensureTables();
});

afterAll(async () => {
  if (ids.cases.length) await db.delete(casesTable).where(inArray(casesTable.id, ids.cases));
  if (ids.offers.length) await db.delete(offersTable).where(inArray(offersTable.id, ids.offers));
  if (ids.listings.length) await db.delete(listingsTable).where(inArray(listingsTable.id, ids.listings));
  if (ids.users.length) await db.delete(usersTable).where(inArray(usersTable.id, ids.users));
});

describe("case archive retention cleanup", () => {
  it("deletes only expired, unprotected archive records and is safe to rerun", async () => {
    const now = new Date("2026-09-07T12:00:00.000Z");
    const old = new Date(now.getTime() - (CASE_ARCHIVE_RETENTION_DAYS + 1) * 86_400_000);
    const fresh = new Date(now.getTime() - (CASE_ARCHIVE_RETENTION_DAYS - 1) * 86_400_000);
    const future = new Date(now.getTime() + 30 * 86_400_000);

    const expired = await createCase("cancelled");
    const recent = await createCase("cancelled");
    const held = await createCase("cancelled");
    const retained = await createCase("cancelled");
    const visible = await createCase("active");

    await db.insert(caseArchivesTable).values([
      { caseId: expired.caseId, userId: expired.userId, archivedAt: old },
      { caseId: recent.caseId, userId: recent.userId, archivedAt: fresh },
      { caseId: held.caseId, userId: held.userId, archivedAt: old, legalHold: true },
      { caseId: retained.caseId, userId: retained.userId, archivedAt: old, retainUntil: future },
      { caseId: visible.caseId, userId: visible.userId, archivedAt: old },
    ]);

    expect(await cleanupExpiredCaseArchives(now)).toBe(1);
    expect(await cleanupExpiredCaseArchives(now)).toBe(0);

    const remaining = await db.select({ caseId: caseArchivesTable.caseId })
      .from(caseArchivesTable)
      .where(inArray(caseArchivesTable.caseId, ids.cases));
    expect(remaining.map(row => row.caseId).sort()).toEqual(
      [recent.caseId, held.caseId, retained.caseId, visible.caseId].sort(),
    );
  });

  it("keeps an archive when a safeguard update locks it before cleanup", async () => {
    const now = new Date("2026-09-07T12:00:00.000Z");
    const old = new Date(now.getTime() - (CASE_ARCHIVE_RETENTION_DAYS + 1) * 86_400_000);
    const archivedCase = await createCase("cancelled");
    const [archive] = await db.insert(caseArchivesTable).values({
      caseId: archivedCase.caseId,
      userId: archivedCase.userId,
      archivedAt: old,
    }).returning();

    let releaseUpdate!: () => void;
    const updateMayCommit = new Promise<void>(resolve => { releaseUpdate = resolve; });
    let updateLocked!: () => void;
    const updateHasLock = new Promise<void>(resolve => { updateLocked = resolve; });

    const safeguarding = db.transaction(async tx => {
      const updated = await updateArchiveRetentionSafeguard({
        archiveId: archive.id,
        legalHold: true,
        retainUntil: null,
        reason: "Court proceedings",
      }, tx);
      expect(updated?.id).toBe(archive.id);
      updateLocked();
      await updateMayCommit;
    });

    await updateHasLock;
    const cleanup = cleanupExpiredCaseArchives(now);
    await new Promise(resolve => setTimeout(resolve, 25));
    releaseUpdate();

    await safeguarding;
    expect(await cleanup).toBe(0);
    const [remaining] = await db.select().from(caseArchivesTable)
      .where(eq(caseArchivesTable.id, archive.id));
    expect(remaining?.legalHold).toBe(true);
  });

  it("reports a missing archive when cleanup locks it before the safeguard update", async () => {
    const now = new Date("2026-09-07T12:00:00.000Z");
    const old = new Date(now.getTime() - (CASE_ARCHIVE_RETENTION_DAYS + 1) * 86_400_000);
    const archivedCase = await createCase("cancelled");
    const [archive] = await db.insert(caseArchivesTable).values({
      caseId: archivedCase.caseId,
      userId: archivedCase.userId,
      archivedAt: old,
    }).returning();

    let releaseCleanup!: () => void;
    const cleanupMayCommit = new Promise<void>(resolve => { releaseCleanup = resolve; });
    let cleanupLocked!: () => void;
    const cleanupHasLock = new Promise<void>(resolve => { cleanupLocked = resolve; });

    const cleanup = db.transaction(async tx => {
      await tx.execute(sql`DELETE FROM case_archives WHERE id = ${archive.id}`);
      cleanupLocked();
      await cleanupMayCommit;
    });

    await cleanupHasLock;
    const safeguarding = updateArchiveRetentionSafeguard({
      archiveId: archive.id,
      legalHold: true,
      retainUntil: null,
      reason: "Court proceedings",
    });
    await new Promise(resolve => setTimeout(resolve, 25));
    releaseCleanup();

    await cleanup;
    expect(await safeguarding).toBeNull();
  });
});