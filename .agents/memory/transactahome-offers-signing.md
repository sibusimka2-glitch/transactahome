---
name: TransactaHome offers signing and counter logic
description: How offer signing, counter-offer proposer tracking, and terminal OTP state work
---

## Sign endpoint — terminal state
After both parties sign, offer.status is set to `"fully_signed"` (as any, bypasses Drizzle enum).
The SIGNABLE_STATUSES set is `["accepted", "signed_buyer", "signed_seller"]` — "fully_signed" is not in it, so re-signing is blocked at the gate.

**Why:** Without a terminal state, both parties could repeatedly sign and trigger duplicate milestone events and notifications.

**How to apply:** Never add "fully_signed" to SIGNABLE_STATUSES. The `bothSigned` flag is: `(isBuyer && offer.status === "signed_seller") || (!isBuyer && offer.status === "signed_buyer")`.

## Accept endpoint — proposedBy column
`offers.proposed_by` (text, nullable) tracks who submitted each offer/counter.
Set on `db.insert(offersTable).values({..., proposedBy: req.userId} as any)` for both initial offers and counters.
Accept logic: `req.userId === (offer as any).proposedBy` → 403 (proposer cannot self-accept).
Fallback for legacy rows: `proposedBy ?? offer.buyerId` (buyer always proposes v1).

**Why:** Version parity (odd=buyer, even=seller) breaks if the same party counters twice in a row.

**How to apply:** Always cast the insert `as any` since Drizzle schema doesn't have this column typed. The DB column was added via `ALTER TABLE offers ADD COLUMN IF NOT EXISTS proposed_by text`.

## Accept status gate
Counter/accept requires `offer.status === "pending"` — you cannot accept a `countered`, `signed_*`, or `fully_signed` offer.
