import express from "express";
import supertest from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  runGlobalEscalationChaser: vi.fn(),
  runWithEscalationChaserLock: vi.fn(),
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
}));

vi.mock("../middlewares/auth", () => ({
  requireAuth: (req: { userId?: string; userRole?: string }, _res: unknown, next: () => void) => {
    req.userId = "admin-test-user";
    req.userRole = "admin";
    next();
  },
}));

vi.mock("../services/deadline-chaser", () => ({
  runGlobalEscalationChaser: mocks.runGlobalEscalationChaser,
  runWithEscalationChaserLock: mocks.runWithEscalationChaserLock,
}));

import adminRouter from "./admin";

const app = express();
app.use(express.json());
app.use("/api", adminRouter);

const counts = {
  rows: [{ stalled: 0, at_risk: 0, on_track: 1 }],
};

beforeEach(() => {
  mocks.execute.mockReset();
  mocks.execute.mockResolvedValue(counts);
  mocks.runGlobalEscalationChaser.mockReset();
  mocks.runWithEscalationChaserLock.mockReset();
  let running = false;
  mocks.runWithEscalationChaserLock.mockImplementation(async (operation: () => Promise<unknown>) => {
    if (running) return { ran: false };
    running = true;
    try {
      return { ran: true, result: await operation() };
    } finally {
      running = false;
    }
  });
});

describe("POST /api/admin/escalation-chaser lock", () => {
  it("passes a controlled current time to the chaser outside production", async () => {
    mocks.runGlobalEscalationChaser.mockResolvedValueOnce(true);
    const currentTime = "2026-09-08T13:00:00.000Z";

    await supertest(app)
      .post("/api/admin/escalation-chaser")
      .send({ currentTime })
      .expect(200);

    expect(mocks.runGlobalEscalationChaser).toHaveBeenCalledWith(new Date(currentTime));
  });

  it("rejects an invalid controlled current time", async () => {
    await supertest(app)
      .post("/api/admin/escalation-chaser")
      .send({ currentTime: "not-a-date" })
      .expect(400, { error: "currentTime must be a valid ISO date-time string" });

    expect(mocks.runGlobalEscalationChaser).not.toHaveBeenCalled();
  });

  it("returns 409 for a second POST while the first chaser run is in flight", async () => {
    let releaseChaser!: (ran: boolean) => void;
    let signalChaserStarted!: () => void;
    const chaserStarted = new Promise<void>((resolve) => {
      signalChaserStarted = resolve;
    });

    mocks.runGlobalEscalationChaser.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          releaseChaser = resolve;
          signalChaserStarted();
        }),
    );

    const firstResponsePromise = supertest(app)
      .post("/api/admin/escalation-chaser")
      .then((response) => response);

    await chaserStarted;

    mocks.runGlobalEscalationChaser.mockResolvedValueOnce(false);
    const secondResponse = await supertest(app)
      .post("/api/admin/escalation-chaser")
      .expect(409);

    releaseChaser(true);
    const firstResponse = await firstResponsePromise;

    expect(firstResponse.status).toBe(200);
    expect(secondResponse.body).toEqual({
      error: "Escalation chaser is already running. Please wait for it to finish.",
    });
    expect(mocks.runGlobalEscalationChaser).toHaveBeenCalledTimes(2);
  });

  it("releases the lock when the chaser throws so the next POST succeeds", async () => {
    mocks.runGlobalEscalationChaser
      .mockRejectedValueOnce(new Error("simulated chaser crash"))
      .mockResolvedValueOnce(true);

    await supertest(app)
      .post("/api/admin/escalation-chaser")
      .expect(500, { error: "Failed to run escalation chaser" });

    const retryResponse = await supertest(app)
      .post("/api/admin/escalation-chaser")
      .expect(200);

    expect(retryResponse.body.ran).toBe(true);
    expect(mocks.runGlobalEscalationChaser).toHaveBeenCalledTimes(2);
  });
});
