import express from "express";
import supertest from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
}));

vi.mock("@workspace/db", () => ({
  db: {
    execute: mocks.execute,
    insert: vi.fn(),
  },
  casesTable: {},
  casePartiesTable: {},
  caseTasksTable: {},
  listingsTable: {},
  offersTable: {},
  usersTable: {},
  auditEventsTable: {},
  bondApplicationsTable: {},
}));

vi.mock("../middlewares/auth", () => ({
  requireAuth: (req: { userId?: string; userRole?: string }, _res: unknown, next: () => void) => {
    req.userId = "admin-test-user";
    req.userRole = "admin";
    next();
  },
}));

vi.mock("../services/deadline-chaser", () => ({
  runGlobalEscalationChaser: vi.fn(),
}));

import adminRouter from "./admin";

const app = express();
app.use(express.json());
app.use("/api", adminRouter);

const originalNodeEnv = process.env.NODE_ENV;

beforeEach(() => {
  process.env.NODE_ENV = "test";
  mocks.execute.mockReset();
});

afterEach(() => {
  process.env.NODE_ENV = originalNodeEnv;
});

describe("POST /api/admin/dev/backdate-tasks environment guard", () => {
  it("returns 404 in production before executing a database update", async () => {
    process.env.NODE_ENV = "production";

    await supertest(app)
      .post("/api/admin/dev/backdate-tasks")
      .send({ caseId: "case-123", daysOverdue: 5 })
      .expect(404, { error: "Not found" });

    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("continues to backdate tasks outside production", async () => {
    mocks.execute
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: 2 }] });

    await supertest(app)
      .post("/api/admin/dev/backdate-tasks")
      .send({ caseId: "case-123", daysOverdue: 5 })
      .expect(200, {
        caseId: "case-123",
        daysOverdue: 5,
        backdatedTaskCount: 2,
      });

    expect(mocks.execute).toHaveBeenCalledTimes(2);
  });
});