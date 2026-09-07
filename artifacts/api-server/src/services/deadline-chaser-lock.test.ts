import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({
  db: {},
  caseTasksTable: {},
  casePartiesTable: {},
  notificationsTable: {},
}));

import { runWithEscalationChaserLock } from "./deadline-chaser";

describe("escalation chaser process lock", () => {
  it("prevents a manual operation from starting during a scheduled run", async () => {
    let releaseScheduled!: () => void;
    let signalScheduledStarted!: () => void;
    const scheduledStarted = new Promise<void>((resolve) => {
      signalScheduledStarted = resolve;
    });
    const scheduledChaser = vi.fn(() => new Promise<void>((resolve) => {
      releaseScheduled = resolve;
      signalScheduledStarted();
    }));
    const manualChaser = vi.fn().mockResolvedValue(undefined);

    const scheduledRun = runWithEscalationChaserLock(scheduledChaser);
    await scheduledStarted;

    const manualRun = await runWithEscalationChaserLock(manualChaser);

    expect(manualRun).toEqual({ ran: false });
    expect(manualChaser).not.toHaveBeenCalled();

    releaseScheduled();
    await expect(scheduledRun).resolves.toEqual({ ran: true, result: undefined });
    expect(scheduledChaser).toHaveBeenCalledTimes(1);
  });
});