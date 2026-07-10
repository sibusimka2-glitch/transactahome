---
name: TransactaHome API routing
description: Routing rules for the Replit multi-artifact proxy and API base URL setup
---

## API server routing

- `artifact.toml` for `artifacts/api-server` sets `paths = ["/api"]`
- This means Replit's shared proxy at port 80 routes `/api/*` → port 8080 (Express)
- Express mounts all routes at `/api`: `app.use("/api", router)`
- The OpenAPI spec uses `servers: [{url: /api}]`, so generated hooks produce `/api/listings` etc.
- In `main.tsx`, `setBaseUrl("")` (empty string) — the hooks already include `/api` prefix; no additional base URL needed
- Do NOT use `setBaseUrl('/api-server')` — that was wrong and broke all API calls

## Frontend (transactahome) artifact

- `artifact.toml` for `artifacts/transactahome` sets `paths = ["/"]`, `previewPath = "/"`
- Vite dev server on port 23038; `BASE_PATH = "/"`
- Auth tokens stored in `localStorage` under key `transactahome_token`
- `setAuthTokenGetter(() => localStorage.getItem("transactahome_token"))` wired in `main.tsx`

## ZAR price storage

- All monetary amounts stored as integer cents (e.g. R 1,295,000 = `129500000`)
- Frontend formats with `toLocaleString("en-ZA")` and divides by 100

## Security decisions

- Registration only allows `role: "seller" | "buyer"` — admin/attorney roles assigned by system
- Session tokens stored in DB (not JWT) for revocability; checked on every request
- File serving at `/api/files/:fileKey` requires `requireAuth`; production needs signed URLs
- OTP and verification records ordered `DESC createdAt` to get the most recent record first
