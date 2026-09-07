import express from "express";
import supertest from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  insertValues: vi.fn(),
}));

vi.mock("@workspace/db", () => ({
  db: {
    execute: mocks.execute,
    insert: vi.fn(() => ({ values: mocks.insertValues })),
  },
  casesTable: {},
  casePartiesTable: {},
  caseTasksTable: {},
  listingsTable: {},
  offersTable: {},
  usersTable: {},
  auditEventsTable: {},
}));

vi.mock("../middlewares/auth", () => ({
  requireAuth: (req: { userId?: string; userRole?: string }, _res: unknown, next: () => void) => {
    req.userId = "admin-test-user";
    req.userRole = "admin";
    next();
  },
}));

vi.mock("../services/deadline-chaser", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/deadline-chaser")>(),
  runGlobalEscalationChaser: vi.fn(),
  runWithEscalationChaserLock: vi.fn(),
}));

import { HEALTH_RESET_GRACE_HOURS } from "../services/deadline-chaser";
import adminRouter from "./admin";

const app = express();
app.use(express.json());
app.use("/api", adminRouter);

function queryText(query: unknown): string {
  const candidate = query as { queryChunks?: Array<{ value?: string[] }> };
  return candidate.queryChunks
    ?.flatMap((chunk) => chunk.value ?? [])
    .join("") ?? "";
}

function queryValues(query: unknown): unknown[] {
  if (query === null || typeof query !== "object") return [];
  if ("value" in query && !Array.isArray((query as { value?: unknown }).value)) {
    return [(query as { value: unknown }).value];
  }
  return Object.values(query).flatMap(queryValues);
}

beforeEach(() => {
  mocks.execute.mockReset();
  mocks.execute.mockResolvedValue({ rows: [] });
  mocks.insertValues.mockReset();
  mocks.insertValues.mockResolvedValue(undefined);
});

describe("PATCH /api/admin/cases/:caseId/health", () => {
  it("sets health and its grace deadline atomically without deriving grace from updated_at", async () => {
    await supertest(app)
      .patch("/api/admin/cases/case-1/health")
      .send({ healthStatus: "on_track" })
      .expect(200, { caseId: "case-1", healthStatus: "on_track" });

    expect(mocks.execute).toHaveBeenCalledTimes(1);
    const updateQuery = mocks.execute.mock.calls[0][0];
    const update = queryText(updateQuery);
    expect(update).toContain("SET health_status =");
    expect(update).toContain("health_reset_grace_until = NOW() + (");
    expect(update).toContain("* INTERVAL '1 hour')");
    expect(queryValues(updateQuery)).toContain(HEALTH_RESET_GRACE_HOURS);
    expect(update).toContain("updated_at = NOW()");
    expect(mocks.insertValues).toHaveBeenCalledWith(expect.objectContaining({
      caseId: "case-1",
      eventType: "admin_health_reset",
    }));
  });
});