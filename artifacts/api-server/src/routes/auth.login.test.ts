import { afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import express from "express";
import bcrypt from "bcryptjs";
import { db, sessionsTable, usersTable } from "@workspace/db";
import { inArray } from "drizzle-orm";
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
  sessionIds: [] as string[],
};

afterEach(async () => {
  if (created.sessionIds.length) {
    await db.delete(sessionsTable).where(inArray(sessionsTable.id, created.sessionIds));
  }
  if (created.userIds.length) {
    await db.delete(usersTable).where(inArray(usersTable.id, created.userIds));
  }
  created.sessionIds.length = 0;
  created.userIds.length = 0;
});

describe("POST /auth/login", () => {
  it("logs in a mixed-case legacy email with a normalized address", async () => {
    const localPart = `legacy-login-${crypto.randomUUID()}`;
    const password = "correct-password";
    const [user] = await db
      .insert(usersTable)
      .values({
        email: `  ${localPart.toUpperCase()}@Example.Test  `,
        passwordHash: await bcrypt.hash(password, 10),
        firstName: "Legacy",
        lastName: "User",
        role: "individual",
      })
      .returning({ id: usersTable.id });
    created.userIds.push(user.id);

    const response = await request(app).post("/api/auth/login").send({
      email: `${localPart}@example.test`,
      password,
    });

    expect(response.status).toBe(200);
    expect(response.body.user.id).toBe(user.id);
    expect(response.body.token).toEqual(expect.any(String));

    const sessions = await db
      .select({ id: sessionsTable.id })
      .from(sessionsTable)
      .where(inArray(sessionsTable.userId, [user.id]));
    expect(sessions).toHaveLength(1);
    created.sessionIds.push(sessions[0].id);

    const invalidPassword = await request(app).post("/api/auth/login").send({
      email: ` ${localPart.toUpperCase()}@EXAMPLE.TEST `,
      password: "incorrect-password",
    });

    expect(invalidPassword.status).toBe(401);
    expect(invalidPassword.body).toEqual({ error: "Invalid credentials" });

    const sessionsAfterInvalidPassword = await db
      .select({ id: sessionsTable.id })
      .from(sessionsTable)
      .where(inArray(sessionsTable.userId, [user.id]));
    expect(sessionsAfterInvalidPassword).toHaveLength(1);
  });
});