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

FROM postgres:17 AS database-init
COPY --from=backend-source /src/yudao-seed.sql /dlc/bootstrap/yudao-seed.sql
COPY --from=backend-source /src/.dlc-local/upstream/backend/sql/postgresql/quartz.sql /dlc/bootstrap/quartz.sql
COPY platform/db/ /dlc/migrations/
COPY deploy/bootstrap.sql /dlc/bootstrap/bootstrap.sql
COPY --chmod=755 deploy/migrate.sh /dlc/migrate.sh
ENTRYPOINT ["/dlc/migrate.sh"]

FROM eclipse-temurin:25-jre-noble AS api
WORKDIR /opt/dlc
RUN apt-get update && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system dlc && useradd --system --gid dlc --create-home dlc
COPY --from=backend /src/yudao-server/target/yudao-server.jar ./app.jar
COPY deploy/application-dlc-server.yaml ./application-dlc-server.yaml
USER dlc
ENTRYPOINT ["java", "-jar", "/opt/dlc/app.jar", "--spring.profiles.active=dlc-server", "--spring.config.additional-location=file:/opt/dlc/application-dlc-server.yaml"]
