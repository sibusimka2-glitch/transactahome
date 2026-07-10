---
name: TransactaHome regress-stage (Deeds Office rejection)
description: Rules and scope for the POST /cases/:id/regress-stage endpoint
---

## Endpoint rules
- Only `transfer_attorney` (or admin) can call it
- Only allowed when `case.stage === "lodgement"` — the STAGE_REGRESSION map has only one entry: `lodgement → compliance_clearances`
- Requires `rejectionNote` or `reason` in body

## Task reopening scope
Tasks reopened = titles matching STAGE_TASKS templates for BOTH the current stage (lodgement) AND the target stage (compliance_clearances).
Uses `inArray(caseTasksTable.title, affectedTitles)` — NOT a global `status IN (completed, ...)` on all case tasks.

**Why:** Reopening ALL tasks would reset already-completed buyer/seller/bond tasks from earlier stages, which is wrong. Only lodgement + compliance tasks need to be retried.

**How to apply:** When adding new stages to STAGE_REGRESSION, update the scope calculation accordingly. The title-based filter is only accurate if task titles remain unique per stage template.
