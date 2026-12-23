# TransactaHome — single-service production image: API + built web app.
# Build:  docker build -t transactahome .
# Run:    docker run -p 8080:8080 -e DATABASE_URL=... -e PORT=8080 transactahome

FROM node:22-slim AS build
RUN corepack enable && corepack prepare pnpm@10 --activate
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json tsconfig.json ./
COPY lib ./lib
COPY artifacts/api-server ./artifacts/api-server
COPY artifacts/transactahome ./artifacts/transactahome
COPY scripts ./scripts
RUN pnpm install --frozen-lockfile
# Build order matters: shared libs → web bundle → API bundle
RUN pnpm exec tsc --build lib/db lib/api-zod \
  && PORT=8080 BASE_PATH=/ pnpm --filter @workspace/transactahome run build \
  && pnpm --filter @workspace/api-server run build

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/artifacts/api-server/dist ./dist
COPY --from=build /app/artifacts/transactahome/dist/public ./web
COPY --from=build /app/lib/db/migrations ./migrations
# Runtime file storage (photos, tours, encrypted KYC docs). On most hosts this
# is ephemeral — attach a persistent disk or object storage for production.
RUN mkdir -p uploads
ENV WEB_DIST_DIR=/app/web
ENV MIGRATIONS_DIR=/app/migrations
ENV PORT=8080
EXPOSE 8080
# seed-if-empty loads demo fixtures on a brand-new (empty) database only;
# it never touches a database that already has users.
CMD ["sh", "-c", "node --enable-source-maps dist/seed-if-empty.mjs && exec node --enable-source-maps dist/index.mjs"]
