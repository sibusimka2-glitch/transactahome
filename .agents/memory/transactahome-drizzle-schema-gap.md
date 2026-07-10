---
name: TransactaHome Drizzle schema gap
description: Columns added via ensure-tables.ts ALTER TABLE must also be in the Drizzle schema or db.select() silently ignores them and routes fall back to hardcoded defaults.
---

# Drizzle Schema Gap Pattern

## The Rule
Any column added by `artifacts/api-server/src/lib/ensure-tables.ts` via raw `ALTER TABLE` **must also be declared in the Drizzle schema** (`lib/db/src/schema/transactions.ts` or the relevant schema file). If not, `db.select().from(table)` never returns it, and `(row as any).columnName ?? default` always returns the default.

**Why:** Drizzle only selects schema-declared columns. The `(table as any)` cast is a no-op at runtime — the field is simply absent from the result object.

**How to apply:** Whenever you add a column to `ensure-tables.ts`, immediately add the matching field to the Drizzle schema. Write a comment in `ensure-tables.ts` noting which schema file covers each column.

## Columns Fixed
- `casesTable.bondApplicationStatus` (`bond_application_status TEXT DEFAULT 'not_started'`)
- `casesTable.healthStatus` (`health_status TEXT DEFAULT 'on_track'`)
- `casesTable.suspensiveDeadline` (`suspensive_deadline DATE`)

All three now declared in `lib/db/src/schema/transactions.ts`.

## Still potentially affected
- `case_tasks.target_days` — added via ensure-tables.ts; used with `(t as any).targetDays ?? (t as any).target_days` fallback in formatTask(). Check if it needs to be in caseTasksTable schema.
- `clearance_requests`, `bond_applications`, `lender_offers` — raw-SQL-only tables, not in Drizzle schema at all. Read via `db.execute(sql`SELECT *`)` which returns all columns, so no gap there.
