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

  it("retains the stalled update guard after the grace filter", async () => {
    execute.mockImplementation(async (query: unknown) => {
      const text = queryText(query);
      if (text.includes("FROM case_tasks ct")) {
        return {
          rows: [{
            id: "task-1",
            case_id: "case-1",
            title: "Transfer documents",
            assigned_role: "seller",
            due_date: new Date(Date.now() - 11 * 86400000),
            target_days: 5,
            health_status: "at_risk",
          }],
        };
      }
      if (text.includes("SELECT * FROM case_parties")) {
        return { rows: [{ role: "seller", user_id: "seller-1" }] };
      }
      if (text.includes("SELECT id FROM notifications")) {
        return { rows: [{ id: "existing-notification" }] };
      }
      return { rows: [] };
    });

    await runGlobalEscalationChaser();

    const stalledUpdate = execute.mock.calls
      .map(([query]) => queryText(query))
      .find((text) => text.includes("SET health_status = 'stalled'"));
    expect(stalledUpdate).toContain("WHERE id =");
    expect(stalledUpdate).toContain("health_status != 'stalled'");
  });
});