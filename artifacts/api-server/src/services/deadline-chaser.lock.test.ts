import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  let locked = false;

  const makeClient = () => ({
    query: vi.fn(async (query: string) => {
      if (query.includes("pg_try_advisory_lock")) {
        if (locked) return { rows: [{ acquired: false }] };
        locked = true;
        return { rows: [{ acquired: true }] };
      }
      if (query.includes("pg_advisory_unlock")) {
        locked = false;
        return { rows: [{ pg_advisory_unlock: true }] };
      }
      throw new Error(`Unexpected query: ${query}`);
    }),
    release: vi.fn(),
  });

  return {
    connect: vi.fn(async () => makeClient()),
    execute: vi.fn(),
    resetLock: () => {
      locked = false;
    },
  };
});

vi.mock("@workspace/db", () => ({
  pool: { connect: mocks.connect },
  db: {
    execute: mocks.execute,
    select: vi.fn(),
    insert: vi.fn(),
  },
  caseTasksTable: {},
  casePartiesTable: {},
  notificationsTable: {},
}));

import { runGlobalEscalationChaser } from "./deadline-chaser";

describe("global escalation chaser advisory lock", () => {
  beforeEach(() => {
    mocks.connect.mockClear();
    mocks.execute.mockReset();
    mocks.resetLock();
  });

  it("allows only one simulated instance to run, then permits a later run after release", async () => {
    let releaseFirstQuery!: () => void;
    let signalFirstQueryStarted!: () => void;
    const firstQueryStarted = new Promise<void>((resolve) => {
      signalFirstQueryStarted = resolve;
    });

    mocks.execute
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseFirstQuery = () => resolve({ rows: [] });
            signalFirstQueryStarted();
          }),
      )
      .mockResolvedValue({ rows: [] });

    const firstRun = runGlobalEscalationChaser();
    await firstQueryStarted;

    await expect(runGlobalEscalationChaser()).resolves.toBe(false);
    expect(mocks.execute).toHaveBeenCalledTimes(1);

    releaseFirstQuery();
    await expect(firstRun).resolves.toBe(true);

    await expect(runGlobalEscalationChaser()).resolves.toBe(true);
    expect(mocks.execute).toHaveBeenCalledTimes(2);
    expect(mocks.connect).toHaveBeenCalledTimes(3);
  });
});