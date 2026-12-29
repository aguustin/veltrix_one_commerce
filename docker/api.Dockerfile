# API y worker de Commerce (misma imagen; el worker cambia el comando).
#   docker build -f docker/api.Dockerfile -t veltrix-commerce-api .
#   docker run veltrix-commerce-api                              → HTTP
#   docker run veltrix-commerce-api node dist/main.worker.js     → worker
#   docker run veltrix-commerce-api node dist/ops/integrity.js    → verificación de integridad
# Base alineada con .nvmrc. Portable: sin dependencias de un proveedor de nube (D31).
FROM node:20.17.0-alpine3.20 AS build
# corepack de Node 20.17 tiene claves de firma vencidas: pnpm se instala con npm (versión fija).
RUN apk add --no-cache openssl && npm install -g pnpm@10.22.0
WORKDIR /repo
COPY . .
# Caché de BuildKit compartida entre las tres imágenes: los paquetes se descargan una sola vez.
ENV npm_config_store_dir=/pnpm/store npm_config_cache_dir=/pnpm/cache
RUN --mount=type=cache,id=veltrix-commerce-pnpm,target=/pnpm pnpm install --frozen-lockfile \
 && pnpm --filter @commerce/db generate \
 && pnpm exec turbo run build --filter=@commerce/api... \
 && pnpm deploy --legacy --filter=@commerce/api --prod /out

# Migraciones (trabajo de una sola vez antes de cada despliegue; docs/09 §3):
#   docker build -f docker/api.Dockerfile --target migrate -t veltrix-commerce-migrate .
#   docker run -e DATABASE_MIGRATION_URL=... veltrix-commerce-migrate
FROM build AS migrate
WORKDIR /repo/packages/db
ENV NODE_ENV=production
CMD ["node", "scripts/migrate.mjs", "deploy"]

FROM node:20.17.0-alpine3.20 AS runtime
RUN apk add --no-cache openssl tini
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 3101
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--enable-source-maps", "dist/main.http.js"]
