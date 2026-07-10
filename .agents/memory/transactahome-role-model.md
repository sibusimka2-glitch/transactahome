---
name: TransactaHome multi-role model
description: How the account/role model works after the individual-account refactor — key rules for future auth, route guards, and DB changes
---

## Role model

`users.role` enum values:
- **`individual`** — any ordinary user; can both buy (make offers, viewings) AND sell (create listings, receive offers). This is the default for all new registrations.
- **`transfer_attorney`**, **`bond_attorney`**, **`bond_originator`** — professional roles; require firm name; land on ProDashboard; mode is fixed at "professional".
- **`admin`** — superuser; passes all role checks.
- **`buyer`**, **`seller`** — legacy values kept in schema enum for backward compat; existing records may still carry them. All new seeded users use `individual`.

**Why:** forced a single-credential login for both sides of a property transaction.

## Mode context (frontend)

`use-mode.tsx` provides `ModeProvider` and `useMode()`.

- Mode is `"buying" | "selling" | "professional"`, stored in `localStorage` (`transactahome_mode`).
- Professional accounts always get `"professional"` (non-switchable).
- Individual accounts can toggle freely.
- Auto-default: if no stored preference, Dashboard auto-detects seller listings on first load and sets mode to "selling".

## Route guards

`PrivateRoute` uses `roleAllowed(userRole, allowedRoles)`:
- `individual` (and legacy `buyer`/`seller`) satisfies `["buyer"]`, `["seller"]`, or both.
- `admin` bypasses all role checks.
- Professional roles only match explicitly.

**Any new page with `allowedRoles={["seller"]}` or `allowedRoles={["buyer"]}` automatically works for individual users.**

## Backend authz

- `POST /listings` allows `individual | seller | admin`.
- All other listing mutations use ownership check (`sellerId === req.userId`) — safe for individual users.
- Case actions use case-party membership (`casePartiesTable`) — NOT `users.role`. The party role (`"seller"`, `"buyer"`, `"transfer_attorney"`) in `case_parties` is set at case creation time and is the source of truth for per-case authorization.
- `req.userRole` from the auth middleware is the account type role, not the case party role.

## Dashboard routing

- `/dashboard` → `Dashboard.tsx` (unified, mode-aware)
- `/buyer-dashboard`, `/seller-dashboard` → redirect to `/dashboard`
- `/pro-dashboard` → `ProDashboard.tsx` directly
- `SellerDashboardContent` and `BuyerDashboardContent` are named exports; `Dashboard.tsx` renders one based on mode.

## DB / type notes

- After any schema change to `users.ts`, run `cd lib/db && npx tsc --build` to rebuild declarations used by api-server.
- Re-run `pnpm --filter @workspace/api-server run seed` after changing seed roles — it wipes and re-inserts.
- Drizzle `text("role", { enum: [...] })` does NOT create a Postgres CHECK constraint — TypeScript-only. Safe to add new values without DB migration.

**How to apply:** any new feature that adds a role check should use `roleAllowed()` on the frontend and check against case-party membership (not `req.userRole`) on the backend for case-scoped actions.
