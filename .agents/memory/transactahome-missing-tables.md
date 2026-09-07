---
name: TransactaHome Drizzle-managed tables
description: bond_applications, lender_offers, clearance_requests, case_issues are now in the Drizzle schema — no longer raw-SQL-only.
---

# TransactaHome previously-raw-SQL tables

## Rule
`bond_applications`, `lender_offers`, `clearance_requests`, and `case_issues` are now declared in `lib/db/src/schema/transactions.ts` as proper Drizzle tables. Run `pnpm --filter @workspace/db push` (or `cd lib/db && pnpm push`) after schema changes to sync them to the database.

**Why:** These tables were previously only created via `ensure-tables.ts` raw SQL — Drizzle had no knowledge of them, so schema drift was undetected and `db.select()` from joins would silently drop their columns.

**How to apply:**
- When adding columns to these tables, add them to the Drizzle schema first, then run `drizzle-kit push`.
- `ensure-tables.ts` now only contains `ALTER TABLE IF NOT EXISTS` guards for columns added to Drizzle-managed tables (`cases`, `case_tasks`) that pre-date the current schema.
- API routes for bond applications, lender offers, clearance requests, and case issues use typed Drizzle queries. Keep new route work on these tables typed rather than reverting to raw SQL.
- `interestRate` on `lenderOffersTable` is Drizzle `numeric()` which returns `string | null` — call `Number(o.interestRate)` before arithmetic or passing to `rankOffers()`.
- `req.params.offerId` (and similar) is typed `string | string[]` by Express — always cast: `const offerId = req.params.offerId as string`.
