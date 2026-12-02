# syntax=docker/dockerfile:1.7
FROM node:24-bookworm AS source
WORKDIR /src
COPY dev/prepare-source.mjs dev/
COPY demo/export.js demo/
COPY platform platform

FROM source AS frontend
RUN node dev/prepare-source.mjs frontend
WORKDIR /src/.dlc-local/upstream/frontend
RUN --mount=type=cache,target=/pnpm-store \
    npx --yes pnpm@10.33.0 install --frozen-lockfile --store-dir /pnpm-store
RUN node --max-old-space-size=6144 node_modules/vite/bin/vite.js build --mode dlc-server

FROM node:24-bookworm-slim AS renderer
WORKDIR /opt/dlc-render
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-noto-cjk && rm -rf /var/lib/apt/lists/*
COPY platform/render/package.json platform/render/package-lock.json ./
COPY platform/render/vendor ./vendor
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund
COPY platform/render/server.mjs platform/render/prototype.mjs platform/render/prototype-state.mjs platform/render/prototype-capture.mjs platform/render/deck.mjs ./
ENV DLC_RENDER_BIND=0.0.0.0 DLC_RENDER_PORT=49158 DLC_RENDER_CHROMIUM_NO_SANDBOX=1
USER node
CMD ["node", "server.mjs"]

FROM nginx:1.28-alpine AS web
COPY --from=frontend /src/.dlc-local/upstream/frontend/dist/ /usr/share/nginx/html/
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf

FROM source AS backend-source
RUN node dev/prepare-source.mjs backend \
    && sed -E '/^[[:blank:]]*(BEGIN|COMMIT);[[:blank:]]*\r?$/Id' \
        .dlc-local/upstream/backend/sql/postgresql/ruoyi-vue-pro.sql > /src/yudao-seed.sql

FROM maven:3.10.0-eclipse-temurin-25-noble AS backend
WORKDIR /src
COPY --from=backend-source /src/.dlc-local/upstream/backend/ .
RUN --mount=type=cache,target=/root/.m2 \
    mvn -B -ntp -pl yudao-server -am -Dmaven.test.skip=true package
COPY deploy/ApiHealth.java /src/ApiHealth.java
RUN javac -d /health /src/ApiHealth.java

FROM postgres:17 AS database-init
COPY --from=backend-source /src/yudao-seed.sql /dlc/bootstrap/yudao-seed.sql
COPY --from=backend-source /src/.dlc-local/upstream/backend/sql/postgresql/quartz.sql /dlc/bootstrap/quartz.sql
COPY platform/db/ /dlc/migrations/
COPY deploy/bootstrap.sql /dlc/bootstrap/bootstrap.sql
COPY --chmod=755 deploy/migrate.sh /dlc/migrate.sh
ENTRYPOINT ["/dlc/migrate.sh"]

FROM eclipse-temurin:25-jre-noble AS api
WORKDIR /opt/dlc
RUN groupadd --system dlc && useradd --system --gid dlc --create-home dlc
COPY --from=backend /src/yudao-server/target/yudao-server.jar ./app.jar
COPY --from=backend /health/ApiHealth.class ./
COPY deploy/application-dlc-server.yaml ./application-dlc-server.yaml
USER dlc
ENTRYPOINT ["java", "-jar", "/opt/dlc/app.jar", "--spring.profiles.active=dlc-server", "--spring.config.additional-location=file:/opt/dlc/application-dlc-server.yaml"]
