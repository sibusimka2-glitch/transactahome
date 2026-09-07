import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const execute = vi.fn();
  const select = vi.fn();
  const insert = vi.fn();
  const query = vi.fn();
  const release = vi.fn();
  return {
    execute,
    select,
    insert,
    query,
    release,
    connect: vi.fn(async () => ({ query, release })),
  };
});

vi.mock("@workspace/db", () => ({
  db: {
    execute: mocks.execute,
    select: mocks.select,
    insert: mocks.insert,
  },
  pool: {
    connect: mocks.connect,
  },
  caseTasksTable: {},
  casePartiesTable: {},
  notificationsTable: {},
}));

const ENV_NAMES = [
  "CHASER_DEDUP_RESPONSIBLE_HOURS",
  "CHASER_DEDUP_COUNTERPARTY_HOURS",
  "CHASER_DEDUP_ADMIN_HOURS",
] as const;

type DedupEnvironment = Partial<Record<(typeof ENV_NAMES)[number], string>>;

function compiledQuery(query: any): { sql: string; params: unknown[] } {
  return query.toQuery({
    casing: { getColumnCasing: (column: { name: string }) => column.name },
    escapeName: (name: string) => `"${name}"`,
    escapeParam: (index: number) => `$${index + 1}`,
    escapeString: (value: string) => `'${value.replaceAll("'", "''")}'`,
  });
}

async function captureDedupHours(environment: DedupEnvironment) {
  for (const name of ENV_NAMES) {
    delete process.env[name];
  }
  Object.assign(process.env, environment);

  vi.resetModules();
  mocks.execute.mockReset();
  mocks.select.mockReset();
  mocks.insert.mockReset();
  mocks.query.mockReset();
  mocks.release.mockReset();
  mocks.connect.mockClear();
  mocks.query
    .mockResolvedValueOnce({ rows: [{ acquired: true }] })
    .mockResolvedValueOnce({ rows: [{ pg_advisory_unlock: true }] });

  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const perCaseQueries: Array<{ sql: string; params: unknown[] }> = [];
  let overdueTaskRun = 0;
  mocks.execute.mockImplementation(async (query: unknown) => {
    const compiled = compiledQuery(query);
    queries.push(compiled);

    if (compiled.sql.includes("FROM case_tasks ct")) {
      overdueTaskRun += 1;
      return {
        rows: [{
          id: `task-${overdueTaskRun}`,
          case_id: `case-${overdueTaskRun}`,
          title: "Transfer documents",
          assigned_role: "seller",
          due_date: new Date(Date.now() - 10 * 86400000),
          target_days: 5,
          health_status: "on_track",
        }],
      };
    }
    if (compiled.sql.includes("SELECT * FROM case_parties")) {
      return overdueTaskRun === 1
        ? { rows: [{ role: "seller", user_id: "seller-1" }, { role: "buyer", user_id: "buyer-1" }] }
        : { rows: [] };
    }
    if (compiled.sql.includes("SELECT id FROM users")) {
      return { rows: [{ id: "admin-1" }] };
    }
    return { rows: [] };
  });

  const task = {
    id: "case-task-1",
    title: "Sign transfer documents",
    assignedRole: "seller",
    dueDate: new Date(Date.now() - 86400000),
  };
  mocks.select
    .mockImplementationOnce(() => ({
      from: () => ({ where: async () => [task] }),
    }))
    .mockImplementationOnce(() => ({
      from: () => ({ where: async () => [{ role: "seller", userId: "seller-1" }] }),
    }))
    .mockImplementationOnce(() => ({
      from: () => ({
        where: (query: unknown) => {
          perCaseQueries.push(compiledQuery(query));
          return { limit: async () => [] };
        },
      }),
    }));
  mocks.insert.mockReturnValue({
    values: vi.fn().mockResolvedValue(undefined),
  });

  const { checkAndChaseDeadlines, runGlobalEscalationChaser } = await import("./deadline-chaser");
  await checkAndChaseDeadlines("case-local");
  await runGlobalEscalationChaser();

  mocks.query
    .mockResolvedValueOnce({ rows: [{ acquired: true }] })
    .mockResolvedValueOnce({ rows: [{ pg_advisory_unlock: true }] });
  await runGlobalEscalationChaser();

  const dedupQuery = (fragment: string) => {
    const match = queries.find(({ sql, params }) =>
      sql.includes("created_at > NOW()")
      && (
        sql.includes(fragment)
        || params.some((param) => typeof param === "string" && param.includes(fragment))
      ),
    );
    expect(match, `missing dedup query containing ${fragment}`).toBeDefined();
    return match!;
  };

  return {
    perCaseResponsible: perCaseQueries[0]?.params.at(-1),
    responsible: dedupQuery("SLA reminder:").params.at(-1),
    counterparty: dedupQuery("Transaction at risk%").params.at(-1),
    admin: dedupQuery("Orphaned case: no parties found").params.at(-1),
  };
}

afterEach(() => {
  for (const name of ENV_NAMES) {
    delete process.env[name];
  }
  vi.restoreAllMocks();
});

describe("deadline chaser deduplication windows", () => {
  it("binds custom responsible-party, counterparty, and administrator hours into their SQL queries", async () => {
    await expect(captureDedupHours({
      CHASER_DEDUP_RESPONSIBLE_HOURS: "7",
      CHASER_DEDUP_COUNTERPARTY_HOURS: "13",
      CHASER_DEDUP_ADMIN_HOURS: "19",
    })).resolves.toEqual({
      perCaseResponsible: 7,
      responsible: 7,
      counterparty: 13,
      admin: 19,
    });
  });

  it.each([
    ["unset", {}],
    ["empty", {
      CHASER_DEDUP_RESPONSIBLE_HOURS: "",
      CHASER_DEDUP_COUNTERPARTY_HOURS: "  ",
      CHASER_DEDUP_ADMIN_HOURS: "",
    }],
    ["negative", {
      CHASER_DEDUP_RESPONSIBLE_HOURS: "-1",
      CHASER_DEDUP_COUNTERPARTY_HOURS: "-2",
      CHASER_DEDUP_ADMIN_HOURS: "-3",
    }],
    ["non-numeric", {
      CHASER_DEDUP_RESPONSIBLE_HOURS: "tomorrow",
      CHASER_DEDUP_COUNTERPARTY_HOURS: "many",
      CHASER_DEDUP_ADMIN_HOURS: "NaN",
    }],
  ])("uses safe defaults when values are %s", async (_label, environment) => {
    await expect(captureDedupHours(environment)).resolves.toEqual({
      perCaseResponsible: 24,
      responsible: 24,
      counterparty: 48,
      admin: 24,
    });
  });
});