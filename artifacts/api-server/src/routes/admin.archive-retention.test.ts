import express from "express";
import supertest from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  role: "buyer",
  execute: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@workspace/db", () => ({
  db: {
    execute: mocks.execute,
    transaction: mocks.transaction,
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

vi.mock("../services/deadline-chaser", () => ({
  runGlobalEscalationChaser: vi.fn(),
  runWithEscalationChaserLock: vi.fn(),
  HEALTH_RESET_GRACE_HOURS: 24,
}));

import adminRouter from "./admin";

const app = express();
app.use(express.json());
app.use("/api", adminRouter);

beforeEach(() => {
  mocks.role = "buyer";
  mocks.execute.mockReset();
  mocks.transaction.mockReset();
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

  it("prevents an ordinary user from viewing retention safeguard history", async () => {
    await supertest(app)
      .get("/api/admin/case-archives/archive-1/retention-history")
      .expect(403, { error: "Admin access required" });

    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("returns every safeguard change in chronological order for an admin", async () => {
    mocks.role = "admin";
    mocks.execute
      .mockResolvedValueOnce({ rows: [{ id: "archive-1", case_id: "case-1" }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "event-1",
            metadata: {
              previousLegalHold: false,
              previousRetainUntil: null,
              legalHold: true,
              retainUntil: null,
              reason: "Litigation review",
            },
            created_at: "2026-01-01T10:00:00.000Z",
            first_name: "Ada",
            last_name: "Admin",
          },
          {
            id: "event-2",
            metadata: {
              previousLegalHold: true,
              previousRetainUntil: null,
              legalHold: false,
              retainUntil: "2026-06-01T00:00:00.000Z",
              reason: "Review completed",
            },
            created_at: "2026-02-01T10:00:00.000Z",
            first_name: "Grace",
            last_name: "Reviewer",
          },
        ],
      });

    const response = await supertest(app)
      .get("/api/admin/case-archives/archive-1/retention-history")
      .expect(200);

    expect(response.body.history).toEqual([
      expect.objectContaining({
        id: "event-1",
        previousLegalHold: false,
        legalHold: true,
        reason: "Litigation review",
        actor: "Ada Admin",
      }),
      expect.objectContaining({
        id: "event-2",
        previousLegalHold: true,
        legalHold: false,
        retainUntil: "2026-06-01T00:00:00.000Z",
        reason: "Review completed",
        actor: "Grace Reviewer",
      }),
    ]);
  });

  it("clearly reports when cleanup removed an archive before the safeguard update", async () => {
    mocks.role = "admin";
    mocks.transaction.mockResolvedValue(null);

    await supertest(app)
      .patch("/api/admin/case-archives/archive-1/retention")
      .send({ legalHold: true, retainUntil: null, reason: "Pending legal review" })
      .expect(404, { error: "Archive not found" });
  });
});