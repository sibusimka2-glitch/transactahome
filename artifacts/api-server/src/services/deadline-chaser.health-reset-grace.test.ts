import { beforeEach, describe, expect, it, vi } from "vitest";

const { execute, query, release } = vi.hoisted(() => ({
  execute: vi.fn(),
  query: vi.fn(),
  release: vi.fn(),
}));

vi.mock("@workspace/db", () => ({
  db: {
    execute,
    select: vi.fn(),
    insert: vi.fn(),
  },
  pool: {
    connect: vi.fn(async () => ({ query, release })),
  },
  caseTasksTable: {},
  casePartiesTable: {},
  notificationsTable: {},
}));

import { runGlobalEscalationChaser } from "./deadline-chaser";

function queryText(query: unknown): string {
  const candidate = query as { queryChunks?: Array<{ value?: string[] }> };
  return candidate.queryChunks
    ?.flatMap((chunk) => chunk.value ?? [])
    .join("") ?? "";
}

beforeEach(() => {
  execute.mockReset();
  query.mockReset();
  query
    .mockResolvedValueOnce({ rows: [{ acquired: true }] })
    .mockResolvedValueOnce({ rows: [{ pg_advisory_unlock: true }] });
  release.mockReset();
});

describe("runGlobalEscalationChaser — admin health reset grace", () => {
  it("uses the explicit grace deadline and admits cases at the exact expiry boundary", async () => {
    execute.mockResolvedValue({ rows: [] });
    const now = new Date("2026-09-07T12:00:00.000Z");

    await runGlobalEscalationChaser(now);

    const overdueQuery = queryText(execute.mock.calls[0][0]);
    expect(overdueQuery).toContain("c.health_reset_grace_until IS NULL");
    expect(overdueQuery).toContain("c.health_reset_grace_until <=");
    expect(overdueQuery).not.toContain("admin_health_reset");
    expect(overdueQuery).not.toContain("c.updated_at");
    expect((execute.mock.calls[0][0] as { queryChunks: unknown[] }).queryChunks)
      .toEqual(expect.arrayContaining([now]));
  });

  it.each([
    {
      name: "at-risk",
      daysOverdue: 8,
      snapshotHealthStatus: "on_track",
      update: "SET health_status = 'at_risk'",
    },
    {
      name: "stalled",
      daysOverdue: 11,
      snapshotHealthStatus: "at_risk",
      update: "SET health_status = 'stalled'",
    },
  ])("does not apply a stale $name update after an admin reset", async ({
    daysOverdue,
    snapshotHealthStatus,
    update,
  }) => {
    const now = new Date("2026-09-07T12:00:00.000Z");
    let healthResetGraceUntil: Date | null = null;
    let healthStatus = snapshotHealthStatus;

    execute.mockImplementation(async (query: unknown) => {
      const text = queryText(query);
      if (text.includes("FROM case_tasks ct")) {
        // The case is eligible in the initial snapshot, then an admin resets it
        // before the chaser reaches either health-status update.
        healthResetGraceUntil = new Date(now.getTime() + 24 * 60 * 60 * 1000);
        healthStatus = "on_track";
        return {
          rows: [{
            id: "task-1",
            case_id: "case-1",
            title: "Transfer documents",
            assigned_role: "seller",
            due_date: new Date(now.getTime() - daysOverdue * 86400000),
            target_days: 5,
            health_status: snapshotHealthStatus,
          }],
        };
      }
      if (text.includes("SELECT * FROM case_parties")) {
        return { rows: [{ role: "seller", user_id: "seller-1" }] };
      }
      if (text.includes("SELECT id FROM notifications")) {
        return { rows: [{ id: "existing-notification" }] };
      }
      if (text.includes("UPDATE cases SET health_status")) {
        const queryParameters = (query as { queryChunks?: unknown[] }).queryChunks ?? [];
        const rechecksGrace = text.includes("health_reset_grace_until IS NULL")
          && text.includes("health_reset_grace_until <=")
          && queryParameters.includes(now);
        if (!rechecksGrace || healthResetGraceUntil === null || healthResetGraceUntil <= now) {
          healthStatus = text.includes("'stalled'") ? "stalled" : "at_risk";
        }
      }
      return { rows: [] };
    });

    await runGlobalEscalationChaser(now);

    const healthUpdateCall = execute.mock.calls
      .map(([query]) => query)
      .find((query) => queryText(query).includes(update));
    expect(healthUpdateCall).toBeDefined();
    expect(queryText(healthUpdateCall)).toContain("health_reset_grace_until IS NULL");
    expect(queryText(healthUpdateCall)).toContain("health_reset_grace_until <=");
    expect((healthUpdateCall as { queryChunks: unknown[] }).queryChunks).toContain(now);
    expect(healthStatus).toBe("on_track");
  });
});
