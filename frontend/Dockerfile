# syntax=docker/dockerfile:1.7@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e
FROM node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df AS toolchain
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV COREPACK_HOME=/usr/local/share/corepack
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
ENV HOME=/tmp/florabase-frontend-home
WORKDIR /app
COPY package.json ./
RUN corepack enable \
    && pnpm --version \
    && rm -f /app/package.json \
    && chmod -R a+rX /usr/local/share/corepack

FROM toolchain AS dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile \
    && sha256sum /app/pnpm-lock.yaml | cut -d' ' -f1 > /app/node_modules/.florabase-pnpm-lock.sha256

FROM dependencies AS build
COPY . .
ARG VERSION=0.1.0-beta.13
ARG REVISION=unknown
ARG SOURCE=https://github.com/alessandrorossato/florabase
RUN pnpm build && node build-notices.mjs > dist/THIRD_PARTY_NOTICES.txt \
    && node -e 'const {version} = require("./package.json"); if (version !== process.env.VERSION) throw new Error("frontend package version mismatch"); require("fs").writeFileSync("dist/release.json", JSON.stringify({version, revision: process.env.REVISION, source: process.env.SOURCE}))'

FROM nginx/nginx-unprivileged:1.31.10-alpine3.24-slim@sha256:9e566993fed30927f10e31dfceb22912b5390f1d8b475f7a804ae38d9fdeb69c AS runtime
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY LICENSE /usr/share/nginx/html/LICENSE
ARG VERSION=0.1.0-beta.13
ARG REVISION=unknown
ARG SOURCE=https://github.com/alessandrorossato/florabase
LABEL org.opencontainers.image.title="Florabase frontend" \
    org.opencontainers.image.version=$VERSION \
    org.opencontainers.image.revision=$REVISION \
    org.opencontainers.image.source=$SOURCE \
    org.opencontainers.image.licenses="AGPL-3.0-or-later"
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --start-interval=2s --retries=6 \
    CMD wget --quiet --tries=1 --spider http://127.0.0.1:8080/healthz
USER root
# Alpine fixes for musl CVE-2026-107891 (now carried by the base), zlib CVE-2026-85091 (base has
# 1.3.2-r1), OpenSSL (CVE-2026-107494, CVE-2026-124709) and BusyBox (CVE-2026-140044). Exact
# versions fail the build once Alpine supersedes them; remove when the base carries them.
RUN apk add --no-cache musl=1.2.6-r3 musl-utils=1.2.6-r3 zlib=1.4-r0 libssl3=3.5.10-r0 libcrypto3=3.5.10-r0 busybox=1.37.0-r32 busybox-binsh=1.37.0-r32 ssl_client=1.37.0-r32 \
    && find /usr /bin /sbin -xdev -type f -perm /6000 -exec chmod a-s {} +
USER 101:101
EXPOSE 8080

FROM dependencies AS development
ENV HOME=/tmp/florabase-frontend-home
COPY . .
RUN chown -R node:node /app/node_modules \
    && chmod -R a+rX /usr/local/share/corepack \
    && install -m 0755 dev-entrypoint.sh /usr/local/bin/florabase-dev-entrypoint \
    && install -m 0755 dev-state-init.sh /usr/local/bin/florabase-dev-state-init
USER node
ENTRYPOINT ["florabase-dev-entrypoint"]
EXPOSE 5173
CMD ["pnpm", "dev"]
