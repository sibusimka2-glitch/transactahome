import { beforeEach, describe, expect, it, vi } from "vitest";

const { execute, select } = vi.hoisted(() => ({
  execute: vi.fn(),
  select: vi.fn(),
}));

vi.mock("@workspace/db", () => ({
  db: {
    execute,
    select,
    insert: vi.fn(),
  },
  pool: {
    connect: vi.fn(),
  },
  caseTasksTable: {},
  casePartiesTable: {},
  notificationsTable: {},
}));

import { checkAndChaseDeadlines } from "./deadline-chaser";

function compiledQuery(query: any): { sql: string; params: unknown[] } {
  return query.toQuery({
    casing: { getColumnCasing: (column: { name: string }) => column.name },
    escapeName: (name: string) => `"${name}"`,
    escapeParam: (index: number) => `$${index + 1}`,
    escapeString: (value: string) => `'${value.replaceAll("'", "''")}'`,
  });
}

beforeEach(() => {
  execute.mockReset();
  select.mockReset();
});

describe("checkAndChaseDeadlines — task completed mid-run", () => {
  it("does not insert a reminder after the warning snapshot becomes stale", async () => {
    const task = {
      id: "task-1",
      title: "Transfer documents",
      assignedRole: "seller",
      dueDate: new Date(Date.now() - 86400000),
    };

    select
      .mockImplementationOnce(() => ({
        from: () => ({ where: async () => [task] }),
      }))
      .mockImplementationOnce(() => ({
        from: () => ({
          // The task is completed after the initial warning snapshot, while
          // the chaser is resolving the responsible party.
          where: async () => [{ role: "seller", userId: "seller-1" }],
        }),
      }))
      .mockImplementationOnce(() => ({
        from: () => ({
          where: () => ({ limit: async () => [] }),
        }),
      }));

    execute.mockImplementation(async (query: unknown) => {
      const compiled = compiledQuery(query);
      expect(compiled.sql).toContain("INSERT INTO notifications");
      expect(compiled.sql).toContain("SELECT 1 FROM case_tasks");
      expect(compiled.sql).toContain("status IN ('pending', 'in_progress')");
      expect(compiled.params).toContain("task-1");
      expect(compiled.params).toContain("case-1");

      // PostgreSQL evaluates the status guard in the insert statement. Since
      // the task is now completed, RETURNING contains no inserted reminder.
      return { rows: [], rowCount: 0 };
    });

    const result = await checkAndChaseDeadlines("case-1");

    expect(result.warned).toHaveLength(1);
    expect(result.notified).toBe(0);
    expect(execute).toHaveBeenCalledOnce();
  });
});