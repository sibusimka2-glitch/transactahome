---
name: TransactaHome auth fix
description: Lessons from fixing the auth race condition and PrivateRoute implementation
---

## Auth race condition fix

`localStorage.setItem()` within the same tab does NOT fire the `storage` event, so a `token` state initialised once at mount from `localStorage.getItem()` stays stale after login. Fix: expose a `login(token)` function on the auth context that sets BOTH `localStorage` AND the React token state atomically. `Login.tsx` must call `auth.login()` instead of `localStorage.setItem()` directly.

`isAuthenticated` must require both `!!token && !!user` — relying on only `!!user` causes false negatives during the /me fetch.

## PrivateRoute redirect loop protection

Always guard against redirecting to `/login` when already on `/login`. Check `location.startsWith("/login")` and fall back to `"/"` if true, before building the `?redirect=` URL.

**Why:** Without this, a bad auth state on the login page itself (e.g. token present but /me fails) can cause an infinite redirect loop.

**How to apply:** In `PrivateRoute.tsx`, sanitize the current path before encoding it into the redirect parameter.
