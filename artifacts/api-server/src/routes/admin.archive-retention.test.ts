import express from "express";
import supertest from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  role: "buyer",
  execute: vi.fn(),
}));

vi.mock("@workspace/db", () => ({
  db: {
    execute: mocks.execute,
    transaction: vi.fn(),
    select: vi.fn(),
    insert: vi.fn(),
  },
  casesTable: {}, casePartiesTable: {}, caseTasksTable: {}, listingsTable: {},
  offersTable: {}, usersTable: {}, auditEventsTable: {}, bondApplicationsTable: {},
  caseArchivesTable: {},
}));

vi.mock("../middlewares/auth", () => ({
  requireAuth: (req: { userId?: string; userRole?: string }, _res: unknown, next: () => void) => {
    req.userId = "ordinary-user";
    req.userRole = mocks.role;
    next();
  },
}));

vi.mock("../services/deadline-chaser", () => ({ runGlobalEscalationChaser: vi.fn() }));

import adminRouter from "./admin";

const app = express();
app.use(express.json());
app.use("/api", adminRouter);

beforeEach(() => {
  mocks.role = "buyer";
  mocks.execute.mockReset();
});

describe("admin archive retention authorization", () => {
  it("prevents an ordinary user from changing retention safeguards", async () => {
    await supertest(app)
      .patch("/api/admin/case-archives/archive-1/retention")
      .send({ legalHold: true, reason: "Pending legal review" })
      .expect(403, { error: "Admin access required" });

    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("prevents an ordinary user from viewing retention safeguards", async () => {
    await supertest(app)
      .get("/api/admin/case-archives")
      .expect(403, { error: "Admin access required" });

    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("clearly reports when cleanup removed an archive before the safeguard update", async () => {
    mocks.role = "admin";
    mocks.execute.mockResolvedValue({ rows: [] });

    await supertest(app)
      .patch("/api/admin/case-archives/archive-1/retention")
      .send({ legalHold: true, retainUntil: null, reason: "Pending legal review" })
      .expect(404, {
        error: "Archive not found",
        message: "The archive was already removed before the retention safeguard could be applied.",
      });
  });
});