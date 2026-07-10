---
name: TransactaHome missing raw-SQL tables
description: bond_applications, lender_offers, clearance_requests exist outside Drizzle schema; auto-created by ensure-tables.ts on startup
---

# Raw-SQL Tables Outside Drizzle Schema

Three tables are used via raw `db.execute(sql`...`)` and are not part of the Drizzle ORM schema in `lib/db/src/schema/`:

- `bond_applications` — bond marketplace applications; used by `artifacts/api-server/src/routes/bond.ts`
- `lender_offers` — individual lender responses to a bond application; used by the same bond route
- `clearance_requests` — rates/levy clearance tracking; used by `artifacts/api-server/src/routes/cases.ts`

**Why:** These were added in a later iteration and not backfilled into the Drizzle schema. Adding them to the schema would require a migration step.

**How to apply:** On every server startup, `artifacts/api-server/src/lib/ensure-tables.ts` runs `CREATE TABLE IF NOT EXISTS` for all three tables, called from `artifacts/api-server/src/index.ts`. Any change to these table shapes requires updating both `ensure-tables.ts` AND the raw SQL in the route files.
