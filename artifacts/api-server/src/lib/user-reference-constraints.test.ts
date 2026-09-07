import { describe, expect, it, vi } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import * as databaseSchema from "@workspace/db";
import {
  USER_REFERENCE_TARGETS,
  usersTable,
} from "@workspace/db";
import { ensureUserReferenceConstraints } from "./user-reference-constraints";

function queryText(query: any): string {
  return query.toQuery({
    casing: { getColumnCasing: (column: { name: string }) => column.name },
    escapeName: (name: string) => `"${name}"`,
    escapeParam: (index: number) => `$${index + 1}`,
    escapeString: (value: string) => `'${value.replaceAll("'", "''")}'`,
  }).sql;
}

describe("protected user-reference constraints", () => {
  it("keeps every startup constraint aligned with its Drizzle foreign key", () => {
    const protectedReferences = new Set(
      USER_REFERENCE_TARGETS.map(target => `${target.table}.${target.column}`),
    );
    const drizzleConstraints = Object.values(databaseSchema).flatMap(value => {
      try {
        const config = getTableConfig(value as Parameters<typeof getTableConfig>[0]);
        return config.foreignKeys.flatMap(foreignKey => {
          const reference = foreignKey.reference();
          if (reference.foreignTable !== usersTable) return [];
          return reference.columns.flatMap(column =>
            protectedReferences.has(`${config.name}.${column.name}`)
              ? [{
                  table: config.name,
                  column: column.name,
                  constraint: foreignKey.getName(),
                }]
              : [],
          );
        });
      } catch {
        return [];
      }
    }).sort((left, right) =>
      `${left.table}.${left.column}`.localeCompare(`${right.table}.${right.column}`),
    );
    const expectedConstraints = USER_REFERENCE_TARGETS
      .map(({ table, column, constraint }) => ({ table, column, constraint }))
      .sort((left, right) =>
        `${left.table}.${left.column}`.localeCompare(`${right.table}.${right.column}`),
      );

    expect(drizzleConstraints).toEqual(expectedConstraints);
  });

  it("installs each shared definition with the legacy-safe NOT VALID rollout", async () => {
    const execute = vi.fn().mockResolvedValue({ rows: [] });

    await ensureUserReferenceConstraints({ execute } as never);

    expect(execute).toHaveBeenCalledTimes(USER_REFERENCE_TARGETS.length);
    for (const [index, target] of USER_REFERENCE_TARGETS.entries()) {
      const statement = queryText(execute.mock.calls[index][0]);
      expect(statement).toContain(`ALTER TABLE ${target.table} ADD CONSTRAINT ${target.constraint}`);
      expect(statement).toContain(`FOREIGN KEY (${target.column}) REFERENCES users(id) NOT VALID`);
    }
  });
});