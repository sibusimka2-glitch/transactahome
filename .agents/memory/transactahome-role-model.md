---
name: TransactaHome multi-role / capabilities model
description: How the account capability set works — schema, backend checks, frontend mode system, and extension patterns
---

## Capabilities model (authoritative)

`users.capabilities TEXT[]` is the single source of truth for access control. Values:

| Capability | Meaning | Default |
|---|---|---|
| `"buyer"` | Can browse, make offers, request viewings | Yes — everyone |
| `"seller"` | Can create listings, receive offers, access compliance | Auto-added on first listing creation |
| `"transfer_attorney"` | Transfer attorney case access | Must be explicitly added |
| `"bond_attorney"` | Bond attorney case access | Must be explicitly added |
| `"bond_originator"` | Bond originator case access | Must be explicitly added |

**`users.role`** is kept for display purposes only (legacy compat + professional title rendering). Authorization must never use `req.userRole === X` — always use `req.userCapabilities.includes(X)`.

## Backend patterns

### Auth middleware
```typescript
req.userCapabilities = user.capabilities ?? ["buyer"];  // string[]
req.userRole = user.role;  // kept for display/compat
```

### Capability-based guard
```typescript
if (!req.userCapabilities?.includes("seller")) { ... }
```

### Auto-add seller on first listing (idempotent)
```sql
UPDATE users SET capabilities = array_append(capabilities, 'seller'), updated_at = NOW()
WHERE id = $userId AND NOT ('seller' = ANY(capabilities))
```

### Add-capability endpoint
`POST /users/me/capabilities` — body `{ capability, firmName? }`. Protected by requireAuth. Idempotent.

## Frontend patterns

### useMode hook
- `user.capabilities` (from API response) drives available modes
- `availableModes: AppMode[]` — computed from capabilities via `modesFromCapabilities()`
- `hasSeller: boolean` — capabilities.includes("seller")
- `isProfessional: boolean` — has any of transfer_attorney/bond_attorney/bond_originator
- `setMode(m)` — no-ops if mode not in availableModes (prevents invalid state)

### useAddCapability hook
```typescript
const { addCapability, isPending } = useAddCapability();
await addCapability("seller");  // calls POST /users/me/capabilities, then refetchUser()
```

### Drawer mode switcher
- Always shows "Buying" button
- Shows "Selling" button only if `hasSeller`; otherwise shows dashed "Activate selling" CTA
- Shows "Professional" button only if `isProfessional`
- Capability badges shown in drawer user header

### Dashboard tab strip
- Renders tabs only for `availableModes`
- If `mode === "selling"` and `!hasSeller`: renders `<ActivateSellingPrompt>` instead of `<SellerDashboardContent>`

## Seed user capabilities

| Email | capabilities | Notes |
|---|---|---|
| thabo.nkosi | `["buyer","seller","transfer_attorney"]` | Multi-cap demo |
| priya.patel | `["buyer","seller"]` | Active seller |
| michael.van.der.berg | `["buyer"]` | Buyer only — activates selling via listing |
| lindiwe.dube | `["buyer"]` | Buyer only |
| advocate.mokoena | `["buyer","transfer_attorney"]` | Pro with buyer access |

## Home page
- Logged-out: marketing landing (hero, value props, how-it-works)
- Logged-in: `<LoggedInHome>` — welcome, mode cards (Buying/Selling/Professional) with live status, quick action links

## Registration
- No role selection at all — just name / email / phone / password / POPIA
- All users start with `capabilities: ["buyer"]`, `role: "individual"`
- Professional capabilities added post-signup via `POST /users/me/capabilities`

## Case-party auth (unchanged)
`case_parties.role` ("buyer"/"seller"/"transfer_attorney" etc.) governs per-case authorization — NOT `users.capabilities`. `req.userCapabilities` is only for account-level feature access.

## Drizzle schema note
`text("capabilities").array().notNull().default(sql\`ARRAY['buyer']::text[]\`)` — after any schema change, run `cd lib/db && npx tsc --build` then `pnpm --filter @workspace/db run push-force`.

**Why:** A single role column can't represent a user who is simultaneously a buyer, seller, and professional on the same account. The capabilities array allows one account to hold any combination while keeping the role column for display labels.
