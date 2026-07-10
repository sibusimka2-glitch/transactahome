---
name: TransactaHome UI patterns
description: Non-obvious UI constraints discovered during feature development
---

## Radix Select empty-string values

**Rule:** Never use `value: ""` on Radix `<SelectItem>`. Radix rejects empty strings and throws at runtime.

**Why:** Radix validates item values and empty string is treated as falsy/invalid internally.

**How to apply:** Use a sentinel string like `"any"` for "no filter" options, then map it to `undefined` before passing to API calls:
```tsx
propertyType: filters.propertyType && filters.propertyType !== "any" ? filters.propertyType : undefined
```

## refetchUser() is typed void — do not await its return value

**Rule:** `refetchUser` in `useAuth()` is typed as `() => void`. Never do `const result = await refetchUser()` — it will be typed as `never` at compile time.

**Why:** The auth context exposes `refetch` from React Query but types it as void for simplicity. The underlying `useGetMe` refetch does return a `QueryObserverResult`, but that type isn't surfaced through the context.

**How to apply:** For polling patterns (e.g. waiting for tier upgrade), use a reactive pattern:
1. Call `refetchUser()` in a `setInterval` (no await, no return value)
2. Watch `user?.verificationTier` in a separate `useEffect` — when the auth context re-renders with the new user data, this effect fires and detects the upgrade:
```tsx
useEffect(() => {
  if (polling && (user?.verificationTier ?? 0) >= TARGET_TIER) {
    setUpgraded(true)
    setPolling(false)
    clearInterval(pollRef.current!)
  }
}, [user?.verificationTier, polling])
```
