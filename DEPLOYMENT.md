# Deploying TransactaHome

One Docker service runs everything: the API serves the built web app from the
same origin. PostgreSQL 16 is the only external dependency.

## Render (recommended — one click from this repo)

1. Push this repository to GitHub.
2. In Render: **New → Blueprint**, select the repo. `render.yaml` provisions
   the web service and a managed Postgres database.
3. When prompted for `VERIFICATION_ENCRYPTION_KEY`, paste the output of:
   `openssl rand -hex 32` (this key encrypts KYC documents at rest — store it
   in a password manager; losing it makes stored identity documents unreadable).
4. First deploy applies the SQL migrations automatically (`MIGRATIONS_DIR` is
   set in the image; the server runs them before listening).
5. Demo data (optional): open the service **Shell** and run `node dist/seed.mjs`.
   Never run the seed against a database with real users — it wipes everything
   (it refuses in production unless explicitly confirmed).

## Railway / any Docker host

- Build from the root `Dockerfile`. Required env: `DATABASE_URL`, `PORT`,
  `VERIFICATION_ENCRYPTION_KEY` (64 hex chars). Already set in the image:
  `WEB_DIST_DIR`, `MIGRATIONS_DIR`, `NODE_ENV=production`.
- Attach a persistent volume at `/app/uploads` (listing photos, tour videos,
  splat scenes, encrypted KYC documents live there). Without one, files are
  lost on every deploy — fine for a demo, not for real users.

## Local production check

```bash
pnpm install
pnpm exec tsc --build lib/db lib/api-zod
PORT=8080 BASE_PATH=/ pnpm --filter @workspace/transactahome run build
pnpm --filter @workspace/api-server run build
DATABASE_URL=... PORT=8080 NODE_ENV=production \
  WEB_DIST_DIR=$PWD/artifacts/transactahome/dist/public \
  node --enable-source-maps artifacts/api-server/dist/index.mjs
```

## Schema management

- **Production**: committed SQL migrations in `lib/db/migrations` run at boot
  (`MIGRATIONS_DIR`), then `ensureTables` applies incremental DDL.
- **Development**: `pnpm --filter @workspace/db run push` (drizzle-kit push);
  leave `MIGRATIONS_DIR` unset.
- After schema changes: `npx drizzle-kit generate --config lib/db/drizzle.config.ts`
  and commit the new migration file.

## Go-live checklist (beyond hosting)

- Replace the five automated mock lenders' real-bank names in
  `artifacts/api-server/src/services/bond-marketplace.ts` with fictitious
  brands until actual lender agreements exist.
- Swap mock providers via env/config as contracts land: identity verification
  (biometric KYC), market data (deeds data), e-signature.
- Tour processing (video → 3D Gaussian splat) is self-hosted: deploy the GPU
  worker per `worker/tour-processing/README.md`, then set `RUNPOD_API_KEY`,
  `RUNPOD_ENDPOINT_ID` and `TOUR_CALLBACK_SECRET` on the web service. Without
  them the mock demo-room generator runs.
- DONE — uploads go to Cloudflare R2 (S3-compatible) when `R2_ACCOUNT_ID`,
  `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET` are set; files
  survive redeploys and the local disk acts as a cache.
