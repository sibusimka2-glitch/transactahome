---
name: TransactaHome seller journey
description: Critical schema facts and gotchas for the seller-side implementation (listing wizard, photos, compliance, manage page)
---

## VisionService
- Interface lives at `artifacts/api-server/src/lib/vision-service.ts`
- Active singleton: `export const visionService: VisionService = new MockVisionService()`
- Swap to `RoboflowVisionService` (stub) when `ROBOFLOW_API_KEY` env var is provisioned
- Both `upload.ts` and `compliance.ts` import and use `visionService`

## ListingFeatures schema keys (only these exist — checked against generated schema)
`pool`, `solar`, `borehole`, `prepaidMeter`, `fibre`, `electricFence` (NOT electricFencing), `braai`, `studyRoom`, `domesticQuarters`, `jacuzzi`

## PhotoOrderInput shape
`{ photoIds: string[]; coverId: string }` — NOT `orderedPhotoIds`
Backend route at PATCH `/listings/:id/photos` expects this exact shape.
Backend already handles correctly; frontend was fixed to match.

## ComplianceItemStatus enum values
`not_started | uploaded | triage_pending | triage_passed | triage_flagged | attorney_confirmed | rejected`
NO `not_applicable` value — it was removed from the schema.

## `query: { enabled }` TS pattern
Generated hooks type `query` as `UseQueryOptions` which requires `queryKey`. This is a quirk with orval-generated clients — the wrapper already provides `queryKey`, so passing `as any` is safe:
```typescript
useGetListing(id, { query: { enabled: !!id } as any })
```
Pre-existing pattern in codebase (use-auth.tsx has the same). Vite ignores TS errors and compiles fine.

## File upload flow (multipart)
Raw fetch required — generated client doesn't handle FormData.
Helper: `artifacts/transactahome/src/lib/upload-utils.ts`
- `uploadFile(file)` → POST `/api/upload` → `{ fileKey, url, ... }`
- `uploadListingPhoto(listingId, file, roomLabel?)` → POST `/api/listings/:id/upload-photo` → `MediaAsset`

## Compliance upload two-step flow
1. `uploadFile(file)` to get `fileKey`
2. `useUploadComplianceDocument.mutate({ listingId, itemKey, data: { uploadedFileKey: fileKey } })`

## Query invalidation key pattern
Use URL-based keys that mirror the generated hooks, e.g.:
```typescript
queryClient.invalidateQueries({ queryKey: [`/api/listings/${id}/photos`] })
```
Or use the exported `getGet*QueryKey()` helper functions from `@workspace/api-client-react`.

## Routes added
- `/listings/:id/manage` → `ManageListing.tsx` (listing management: photos + status + compliance overview)
- `/listings/:id/compliance` → `Compliance.tsx` (live compliance checklist)

## Status transition flow (UI)
draft → pending_compliance → live (requires compliance canPublish) → under_offer → sold
Backend enforces no transition validation server-side; compliance gate is client-side only.

**Why:** Backend status route accepts any valid status to keep flexibility for attorney overrides. The UI provides the guard.
