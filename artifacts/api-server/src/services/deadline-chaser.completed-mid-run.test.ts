import { beforeEach, describe, expect, it, vi } from "vitest";

const { execute, poolQuery, release } = vi.hoisted(() => ({
  execute: vi.fn(),
  poolQuery: vi.fn(),
  release: vi.fn(),
}));

vi.mock("@workspace/db", () => ({
  db: {
    execute,
    select: vi.fn(),
    insert: vi.fn(),
  },
  pool: {
    connect: vi.fn(async () => ({
      query: poolQuery,
      release,
    })),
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
  poolQuery.mockReset();
  poolQuery
    .mockResolvedValueOnce({ rows: [{ acquired: true }] })
    .mockResolvedValueOnce({ rows: [] });
  release.mockReset();
});

describe("runGlobalEscalationChaser — task completed mid-run", () => {
  it("guards the notification insert with the task's current incomplete status", async () => {
    execute.mockImplementation(async (query: unknown) => {
      const text = queryText(query);

      if (text.includes("FROM case_tasks ct")) {
        return {
          rows: [{
            id: "task-1",
            case_id: "case-1",
            title: "Transfer documents",
            assigned_role: "seller",
            due_date: new Date(Date.now() - 10 * 86400000),
            target_days: 5,
            health_status: "at_risk",
          }],
        };
      }

      if (text.includes("SELECT * FROM case_parties")) {
        // The task is completed after the initial overdue-task snapshot, while
        // the chaser is resolving recipients.
        return { rows: [{ role: "seller", user_id: "seller-1" }] };
      }

      if (text.includes("SELECT id FROM notifications")) {
        return { rows: [] };
      }

      if (text.includes("INSERT INTO notifications")) {
        expect(text).toContain("SELECT 1 FROM case_tasks");
        expect(text).toContain("status IN ('pending', 'in_progress')");
        // PostgreSQL evaluates this EXISTS in the same statement as the insert.
        // A task completed since the snapshot therefore produces zero rows.
        return { rows: [], rowCount: 0 };
      }

      return { rows: [] };
    });

    await runGlobalEscalationChaser();

    const notificationInserts = execute.mock.calls.filter(([query]) =>
      queryText(query).includes("INSERT INTO notifications"),
    );
    expect(notificationInserts).toHaveLength(1);
  });

  it.each([
    {
      initialHealth: "on_track",
      expectedHealth: "at_risk",
      daysOverdue: 8,
    },
    {
      initialHealth: "at_risk",
      expectedHealth: "stalled",
      daysOverdue: 10,
    },
  ])(
    "does not change case health from $initialHealth to $expectedHealth after the task is completed",
    async ({ initialHealth, expectedHealth, daysOverdue }) => {
      execute.mockImplementation(async (query: unknown) => {
        const text = queryText(query);

        if (text.includes("FROM case_tasks ct")) {
          return {
            rows: [{
              id: "task-1",
              case_id: "case-1",
              title: "Transfer documents",
              assigned_role: "seller",
              due_date: new Date(Date.now() - daysOverdue * 86400000),
              target_days: 5,
              health_status: initialHealth,
            }],
          };
        }

        if (text.includes("SELECT * FROM case_parties")) {
          // The task is completed after the initial overdue-task snapshot.
          return { rows: [{ role: "seller", user_id: "seller-1" }] };
        }

        if (text.includes("SELECT id FROM notifications")) {
          return { rows: [{ id: "existing-notification" }] };
        }

        if (text.includes("UPDATE cases SET health_status")) {
          expect(text).toContain(`health_status = '${expectedHealth}'`);
          expect(text).toContain("SELECT 1 FROM case_tasks");
          expect(text).toContain("status IN ('pending', 'in_progress')");
          // PostgreSQL evaluates EXISTS atomically with the health update, so
          // the completed task cannot degrade the case.
          return { rows: [], rowCount: 0 };
        }

        return { rows: [] };
      });

      await runGlobalEscalationChaser();

      const healthUpdates = execute.mock.calls.filter(([query]) =>
        queryText(query).includes("UPDATE cases SET health_status"),
      );
      expect(healthUpdates).toHaveLength(1);
    },
  );
});
