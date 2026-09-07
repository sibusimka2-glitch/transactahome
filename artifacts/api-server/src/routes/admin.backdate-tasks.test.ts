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

const originalNodeEnv = process.env.NODE_ENV;

beforeEach(() => {
  mocks.execute.mockReset();
  vi.resetModules();
});

afterEach(() => {
  process.env.NODE_ENV = originalNodeEnv;
});

async function loadApp(nodeEnv: string) {
  process.env.NODE_ENV = nodeEnv;
  const { default: adminRouter } = await import("./admin");
  const app = express();
  app.use(express.json());
  app.use("/api", adminRouter);
  return { app, adminRouter };
}

function registeredRoutePaths(router: unknown): string[] {
  return ((router as { stack?: Array<{ route?: { path?: string } }> }).stack ?? [])
    .map((layer) => layer.route?.path)
    .filter((path): path is string => typeof path === "string");
}

describe("POST /api/admin/dev/backdate-tasks route registration", () => {
  it("is not registered in production", async () => {
    const { app, adminRouter } = await loadApp("production");

    await supertest(app)
      .post("/api/admin/dev/backdate-tasks")
      .send({ caseId: "case-123", daysOverdue: 5 })
      .expect(404);

    expect(registeredRoutePaths(adminRouter)).not.toContain("/admin/dev/backdate-tasks");
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it.each(["development", "test"])("is registered and usable in %s", async (nodeEnv) => {
    mocks.execute
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: 2 }] });
    const { app, adminRouter } = await loadApp(nodeEnv);

    await supertest(app)
      .post("/api/admin/dev/backdate-tasks")
      .send({ caseId: "case-123", daysOverdue: 5 })
      .expect(200, {
        caseId: "case-123",
        daysOverdue: 5,
        backdatedTaskCount: 2,
      });

    expect(registeredRoutePaths(adminRouter)).toContain("/admin/dev/backdate-tasks");
    expect(mocks.execute).toHaveBeenCalledTimes(2);
  });
});

describe("POST /api/admin/dev/backdate-health-reset route registration", () => {
  it("is not registered in production", async () => {
    const { app, adminRouter } = await loadApp("production");

    await supertest(app)
      .post("/api/admin/dev/backdate-health-reset")
      .send({ caseId: "case-123", hoursAgo: 5 })
      .expect(404);

    expect(registeredRoutePaths(adminRouter)).not.toContain("/admin/dev/backdate-health-reset");
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it.each(["development", "test"])("is registered and usable in %s", async (nodeEnv) => {
    mocks.execute.mockResolvedValueOnce({ rows: [{ id: "reset-123" }] });
    const { app, adminRouter } = await loadApp(nodeEnv);

    await supertest(app)
      .post("/api/admin/dev/backdate-health-reset")
      .send({ caseId: "case-123", hoursAgo: 5 })
      .expect(200, {
        caseId: "case-123",
        hoursAgo: 5,
        backdatedResetCount: 1,
      });

    expect(registeredRoutePaths(adminRouter)).toContain("/admin/dev/backdate-health-reset");
    expect(mocks.execute).toHaveBeenCalledTimes(1);
  });
});