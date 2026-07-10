---
name: TransactaHome stage progression
description: Backend stage map, task templates, and notification type constraints for case progression
---

## Stage progression map

Backend `STAGE_PROGRESSION` starts at `"signed"`. Stages before this (`offer_submitted`, `negotiating`, `otp_signing`) are NOT manually advanceable — they are system-driven by offer/signature actions. The frontend `ProgressStageButton` should only be shown for stages present in the backend map.

Valid progression:
```
signed → suspensive_conditions → bond_application → attorneys_appointed →
compliance_clearances → lodgement → registration → closed
```

## Notification type constraint

`notificationsTable.type` accepts: `"message" | "offer" | "milestone" | "task_assigned" | "task_overdue" | "system" | "alert"`. There is no `"case"` type. Use `"milestone"` for stage-advancement notifications.

**Why:** Found at runtime — the schema enum does not include "case" even though it seems logical.

## Task lane enum

`caseTasksTable.lane` is a typed enum: `"seller" | "buyer" | "transfer_attorney" | "bond_attorney" | "admin"`. Do NOT use `"attorney"` — it must be `"transfer_attorney"` or `"bond_attorney"`.

**How to apply:** Define a `TaskLane` type alias over the allowed values and use it in task template arrays so TypeScript catches mistakes at insert time.

## notificationsTable import

`notificationsTable` is exported from `@workspace/db` (via `lib/db/src/schema/notifications.ts` → `lib/db/src/schema/index.ts`). It must be explicitly added to the import line in `cases.ts`; it is NOT included in a wildcard re-export automatically picked up by the barrel.
