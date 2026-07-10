---
name: TransactaHome db.execute patterns
description: Quirks when using raw db.execute(sql`...`) in the API server routes — QueryResult type, column names, auth scoping
---

## QueryResult is not iterable
`db.execute(sql`...`)` returns `QueryResult<Record<string,unknown>>`, which is **not** an array and does not support `Array.from()`, `as any[]`, or destructuring directly.

**Pattern that works everywhere:**
```typescript
function qrows(result: any): any[] { return (result?.rows ?? []) as any[]; }
// usage:
const [row] = qrows(await db.execute(sql`SELECT ...`));
const rows  = qrows(await db.execute(sql`SELECT ...`));
```
Both `bond.ts` and `cases.ts` now have this helper at the top of the file.

## case_documents column is storage_key, not file_key
The `case_documents` table has column `storage_key` (not `file_key`). Any raw INSERT must use `storage_key`.

## Bond accept — scope offer by case_id (IDOR guard)
`POST /cases/:caseId/bond/accept/:offerId` must filter `lender_offers` by **both** `id = offerId AND case_id = caseId`. Without the case scope, an attacker can accept an offer from another case.

## req.params destructuring type
`AuthRequest` types `req.params` loosely; destructuring gives `string | string[]`. Always cast: `const caseId = req.params.caseId as string;` for route params passed to typed functions.

**Why:** ts-node/SWC compiles without these errors at runtime, but they hide real bugs; the qrows pattern also avoids runtime undefined on `.rows`.
