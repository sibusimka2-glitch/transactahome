import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import express from "express";
import {
  db,
  usersTable,
  listingsTable,
  offersTable,
  casesTable,
  casePartiesTable,
  notificationsTable,
} from "@workspace/db";
import { eq, inArray, sql } from "drizzle-orm";
import authRouter from "./auth";

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as any).log = {
    info: () => undefined,
    debug: () => undefined,
    error: () => undefined,
  };
  next();
});
app.use("/api", authRouter);

const created = {
  userIds: [] as string[],
  listingIds: [] as string[],
  offerIds: [] as string[],
  caseIds: [] as string[],
};

async function seedUser(email: string) {
  const [user] = await db.insert(usersTable).values({
    email,
    passwordHash: "x",
    firstName: "Seed",
    lastName: "User",
    role: "individual",
  }).returning({ id: usersTable.id });
  created.userIds.push(user.id);
  return user.id;
}

async function seedInvitedParty(email: string) {
  const sellerId = await seedUser(`seller-${crypto.randomUUID()}@example.test`);
  const buyerId = await seedUser(`buyer-${crypto.randomUUID()}@example.test`);
  const [listing] = await db.insert(listingsTable).values({
    sellerId,
    suburb: "Race Test",
    city: "Johannesburg",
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
    buyerId,
    sellerId,
    offerPrice: 950_000,
    depositAmount: 95_000,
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

  const [party] = await db.insert(casePartiesTable).values({
    caseId: txCase.id,
    role: "transfer_attorney",
    email,
    name: "Invited Attorney",
    status: "invited",
  }).returning({ id: casePartiesTable.id });

  return party.id;
}

function registration(email: string) {
  return request(app).post("/api/auth/register").send({
    email,
    password: "secure-password",
    firstName: "Race",
    lastName: "Tester",
    popiaConsent: true,
  });
}

afterEach(async () => {
  vi.restoreAllMocks();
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
  Object.values(created).forEach((ids) => { ids.length = 0; });
});

describe("POST /auth/register invite activation", () => {
  it.each([
    "not-an-email",
    "missing-domain@",
    "@missing-local.test",
  ])("rejects malformed email addresses without creating an account: %s", async (email) => {
    const response = await registration(email);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "A valid email address is required" });
    expect(await db.select().from(usersTable).where(eq(usersTable.email, email))).toHaveLength(0);
  });

  it("canonicalizes a valid mixed-case, whitespace-padded address before storage", async () => {
    const localPart = `canonical-register-${crypto.randomUUID()}`;
    const response = await registration(`  ${localPart.toUpperCase()}@Example.Test  `);

    expect(response.status).toBe(201);
    created.userIds.push(response.body.user.id);
    expect(response.body.user.email).toBe(`${localPart}@example.test`);

    const [storedUser] = await db
      .select({ email: usersTable.email })
      .from(usersTable)
      .where(eq(usersTable.id, response.body.user.id));
    expect(storedUser.email).toBe(`${localPart}@example.test`);
  });

  it("rejects a padded mixed-case address matching an existing canonical user", async () => {
    const localPart = `legacy-${crypto.randomUUID()}`;
    await seedUser(`${localPart}@example.test`);

    const response = await registration(` ${localPart.toUpperCase()}@Example.Test `);

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "Email already registered" });

    const matchingUsers = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(sql`lower(trim(${usersTable.email})) = ${`${localPart}@example.test`}`);
    expect(matchingUsers).toHaveLength(1);
  });

  it("rolls back an interrupted signup so the same email can retry safely", async () => {
    const email = `retry-${crypto.randomUUID()}@example.test`;
    const partyId = await seedInvitedParty(email);
    const originalTransaction = db.transaction.bind(db);

    vi.spyOn(db, "transaction").mockImplementationOnce((async (callback: any) =>
      originalTransaction(async (tx) => {
        const interruptedTx = new Proxy(tx as object, {
          get(target, property, receiver) {
            if (property === "insert") {
              return (table: unknown) => {
                if (table === notificationsTable) {
                  throw new Error("injected notification failure");
                }
                return (tx as any).insert(table);
              };
            }
            return Reflect.get(target, property, receiver);
          },
        });
        return callback(interruptedTx);
      })) as typeof db.transaction);

    const interrupted = await registration(email);
    expect(interrupted.status).toBe(503);
    expect(interrupted.body).toEqual({
      code: "REGISTRATION_RETRYABLE",
      error: "Your account was not created. Please try signing up again.",
    });
    expect(JSON.stringify(interrupted.body)).not.toContain("injected notification failure");

    expect(await db.select().from(usersTable).where(eq(usersTable.email, email))).toHaveLength(0);
    const [stillInvited] = await db.select().from(casePartiesTable).where(eq(casePartiesTable.id, partyId));
    expect(stillInvited.status).toBe("invited");
    expect(stillInvited.userId).toBeNull();

    const retried = await registration(email);
    expect(retried.status).toBe(201);
    created.userIds.push(retried.body.user.id);

    const [claimed] = await db.select().from(casePartiesTable).where(eq(casePartiesTable.id, partyId));
    expect(claimed.status).toBe("active");
    expect(claimed.userId).toBe(retried.body.user.id);
    const notifications = await db
      .select()
      .from(notificationsTable)
      .where(eq(notificationsTable.userId, retried.body.user.id));
    expect(notifications.filter((item) => item.title === "You have been added to a case")).toHaveLength(1);
  });

  it("does not re-process an already-active invite on a second registration", async () => {
    const email = `register-${crypto.randomUUID()}@example.test`;
    const partyId = await seedInvitedParty(email);

    const first = await registration(email);
    expect(first.status).toBe(201);
    created.userIds.push(first.body.user.id);

    const second = await registration(email);
    expect(second.status).toBe(409);

    const [party] = await db.select().from(casePartiesTable).where(eq(casePartiesTable.id, partyId));
    expect(party.status).toBe("active");
    expect(party.userId).toBe(first.body.user.id);

    const notifications = await db
      .select()
      .from(notificationsTable)
      .where(eq(notificationsTable.userId, first.body.user.id));
    expect(notifications.filter((item) => item.title === "You have been added to a case")).toHaveLength(1);
  });

  it("allows only one simultaneous registration to claim and notify an invite", async () => {
    const email = `race-${crypto.randomUUID()}@example.test`;
    const partyId = await seedInvitedParty(email);

    const responses = await Promise.all([registration(email), registration(email)]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);

    const success = responses.find((response) => response.status === 201)!;
    created.userIds.push(success.body.user.id);

    const matchingUsers = await db.select().from(usersTable).where(eq(usersTable.email, email));
    expect(matchingUsers).toHaveLength(1);

    const [party] = await db.select().from(casePartiesTable).where(eq(casePartiesTable.id, partyId));
    expect(party.status).toBe("active");
    expect(party.userId).toBe(success.body.user.id);

    const notifications = await db
      .select()
      .from(notificationsTable)
      .where(eq(notificationsTable.userId, success.body.user.id));
    expect(notifications.filter((item) => item.title === "You have been added to a case")).toHaveLength(1);
  });
});