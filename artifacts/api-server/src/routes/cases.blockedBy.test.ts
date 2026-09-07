import { afterEach, describe, expect, it } from "vitest";
import supertest from "supertest";
import express from "express";
import { inArray } from "drizzle-orm";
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
import casesRouter from "./cases";
import { revealAndScrollToTask } from "../../../transactahome/src/pages/cases/task-navigation";

const app = express();
app.use(express.json());
app.use("/api", casesRouter);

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

async function seedCaseWithCrossLaneBlockers() {
  const suffix = `${Date.now()}-${crypto.randomUUID()}`;
  const [seller, buyer] = await db.insert(usersTable).values([
    {
      email: `blocker-seller-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Blocker",
      lastName: "Seller",
      role: "seller",
    },
    {
      email: `blocker-buyer-${suffix}@test.invalid`,
      passwordHash: "x",
      firstName: "Blocker",
      lastName: "Buyer",
      role: "buyer",
    },
  ]).returning({ id: usersTable.id });
  created.userIds.push(seller.id, buyer.id);

  const token = crypto.randomUUID();
  await db.insert(sessionsTable).values({
    userId: seller.id,
    token,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });

  const [listing] = await db.insert(listingsTable).values({
    sellerId: seller.id,
    suburb: "Blocker Test Suburb",
    city: "Test City",
    province: "Gauteng",
    propertyType: "freehold",
    erfSize: 300,
    beds: 3,
    baths: 2,
    garages: 1,
    askingPrice: 1_000_000,
    status: "live",
  }).returning({ id: listingsTable.id });
  created.listingIds.push(listing.id);

  const [offer] = await db.insert(offersTable).values({
    listingId: listing.id,
    buyerId: buyer.id,
    sellerId: seller.id,
    offerPrice: 900_000,
    depositAmount: 90_000,
    financeType: "bond",
    occupationDate: "2026-10-01",
    status: "accepted",
  }).returning({ id: offersTable.id });
  created.offerIds.push(offer.id);

  const [txCase] = await db.insert(casesTable).values({
    listingId: listing.id,
    offerId: offer.id,
    stage: "attorneys_appointed",
    status: "active",
  }).returning({ id: casesTable.id });
  created.caseIds.push(txCase.id);

  await db.insert(casePartiesTable).values({
    caseId: txCase.id,
    role: "seller",
    userId: seller.id,
    name: "Blocker Seller",
    status: "active",
  });

  const [completed, incomplete] = await db.insert(caseTasksTable).values([
    {
      caseId: txCase.id,
      title: "Seller supplied documents",
      assignedRole: "seller",
      lane: "seller",
      status: "completed",
    },
    {
      caseId: txCase.id,
      title: "Buyer supplied guarantees",
      assignedRole: "buyer",
      lane: "buyer",
      status: "in_progress",
    },
  ]).returning({ id: caseTasksTable.id });

  const [blocked] = await db.insert(caseTasksTable).values({
    caseId: txCase.id,
    title: "Seller signs transfer papers",
    assignedRole: "seller",
    lane: "seller",
    status: "pending",
    dependsOn: [completed.id, incomplete.id],
  }).returning({ id: caseTasksTable.id });

  return { caseId: txCase.id, token, blockedId: blocked.id, incompleteId: incomplete.id };
}

describe("GET /api/cases/:caseId/tasks blocker details", () => {
  it("returns only incomplete prerequisites with their id, title, and status, including another lane", async () => {
    const seeded = await seedCaseWithCrossLaneBlockers();

    const response = await supertest(app)
      .get(`/api/cases/${seeded.caseId}/tasks`)
      .set("Authorization", `Bearer ${seeded.token}`)
      .expect(200);

    const blockedTask = response.body.find((task: { id: string }) => task.id === seeded.blockedId);
    expect(blockedTask.isBlocked).toBe(true);
    expect(blockedTask.blockedBy).toEqual([
      {
        id: seeded.incompleteId,
        title: "Buyer supplied guarantees",
        status: "in_progress",
      },
    ]);
  });
});

describe("cross-lane blocker navigation", () => {
  it("reveals all tasks, updates the hash, and scrolls to the matching task card", () => {
    const frames: FrameRequestCallback[] = [];
    const revealAll = vi.fn();
    const replaceState = vi.fn();
    const scrollIntoView = vi.fn();
    const getElementById = vi.fn(() => ({ scrollIntoView }));

    vi.stubGlobal("window", { history: { replaceState } });
    vi.stubGlobal("document", { getElementById });
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });

    revealAndScrollToTask("buyer-guarantees", revealAll);

    expect(revealAll).toHaveBeenCalledOnce();
    expect(replaceState).toHaveBeenCalledWith(null, "", "#task-buyer-guarantees");
    expect(getElementById).not.toHaveBeenCalled();

    frames.shift()!(0);
    frames.shift()!(0);

    expect(getElementById).toHaveBeenCalledWith("task-buyer-guarantees");
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });

    vi.unstubAllGlobals();
  });
});