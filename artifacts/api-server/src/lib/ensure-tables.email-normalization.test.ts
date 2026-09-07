import { afterEach, describe, expect, it } from "vitest";
import { db, insertUserSchema, usersTable } from "@workspace/db";
import { inArray, sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { ensureTables } from "./ensure-tables";

const createdUserIds: string[] = [];

afterEach(async () => {
  if (createdUserIds.length) {
    await db.delete(usersTable).where(inArray(usersTable.id, createdUserIds));
    createdUserIds.length = 0;
  }
  await ensureTables();
});


async function withoutCanonicalEmailGuards<T>(work: () => Promise<T>): Promise<T> {
  await db.execute(sql`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_canonical_check`);
  await db.execute(sql`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_format_check`);
  await db.execute(sql`DROP INDEX IF EXISTS users_email_canonical_unique`);
  return work();
}

async function legacyUser(email: string): Promise<string> {
  const [user] = await db.insert(usersTable).values({
    email,
    passwordHash: await bcrypt.hash("password", 4),
    firstName: "Legacy",
    lastName: "User",
  }).returning({ id: usersTable.id });
  createdUserIds.push(user.id);
  return user.id;
}

describe("canonical user email maintenance", () => {
  it("canonicalizes email addresses at the application boundary", () => {
    const parsed = insertUserSchema.parse({
      email: "  Legacy.User@Example.COM  ",
      passwordHash: "hash",
      firstName: "Legacy",
      lastName: "User",
    });

    expect(parsed.email).toBe("legacy.user@example.com");
  });

  it.each([
    "not-an-email",
    "missing-domain@",
    "@missing-local.test",
  ])("rejects malformed email addresses at the application boundary: %s", (email) => {
    const parsed = insertUserSchema.safeParse({
      email,
      passwordHash: "hash",
      firstName: "Invalid",
      lastName: "Email",
    });

    expect(parsed.success).toBe(false);
  });

  it("normalizes safe legacy rows without losing or reassigning users", async () => {
    const id = await withoutCanonicalEmailGuards(() =>
      legacyUser(`  SAFE-${crypto.randomUUID()}@Example.Test  `),
    );

    await ensureTables();

    const [user] = await db.select({
      id: usersTable.id,
      email: usersTable.email,
    }).from(usersTable).where(inArray(usersTable.id, [id]));

    expect(user).toEqual({
      id,
      email: expect.stringMatching(/^safe-.*@example\.test$/),
    });
  });

  it("reports canonical collisions and leaves both accounts unchanged", async () => {
    const local = `collision-${crypto.randomUUID()}`;
    const [firstId, secondId] = await withoutCanonicalEmailGuards(async () => [
      await legacyUser(` ${local.toUpperCase()}@Example.Test `),
      await legacyUser(`${local}@example.test`),
    ]);

    await expect(ensureTables()).rejects.toThrow(
      "Cannot enforce canonical user email uniqueness: duplicate accounts exist",
    );

    const users = await db.select({
      id: usersTable.id,
      email: usersTable.email,
    }).from(usersTable).where(inArray(usersTable.id, [firstId, secondId]));

    expect(users).toHaveLength(2);
    expect(users.find(user => user.id === firstId)?.email).toBe(
      ` ${local.toUpperCase()}@Example.Test `,
    );
    expect(users.find(user => user.id === secondId)?.email).toBe(
      `${local}@example.test`,
    );
  });

  it("reports malformed legacy addresses explicitly instead of failing while adding the constraint", async () => {
    const malformed = `legacy-${crypto.randomUUID()}@missing-tld`;
    const id = await withoutCanonicalEmailGuards(() => legacyUser(malformed));

    await expect(ensureTables()).rejects.toThrow(
      "Cannot enforce user email format: malformed legacy addresses exist",
    );

    const [user] = await db.select({
      id: usersTable.id,
      email: usersTable.email,
    }).from(usersTable).where(inArray(usersTable.id, [id]));
    expect(user).toEqual({ id, email: malformed });
  });

  it("rejects future non-canonical database writes", async () => {
    await ensureTables();

    await expect(legacyUser(` Mixed-${crypto.randomUUID()}@Example.Test `))
      .rejects.toThrow();
  });

  it("accepts valid canonical addresses in direct database writes", async () => {
    await ensureTables();

    const id = await legacyUser(`direct-${crypto.randomUUID()}@example.test`);
    expect(id).toBeTruthy();
  });

  it.each([
    "not-an-email",
    "missing-domain@",
    "@missing-local.test",
    "missing-tld@example",
    "two@@example.test",
    "space in-local@example.test",
  ])("rejects malformed direct database writes: %s", async (email) => {
    await ensureTables();

    await expect(legacyUser(email)).rejects.toThrow();
  });
});