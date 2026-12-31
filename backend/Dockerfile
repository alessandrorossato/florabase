# syntax=docker/dockerfile:1.7@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e
FROM python:3.14-slim-bookworm@sha256:4d84f2ac464feeb211ba2fdc3e8766446938404b01ab71b16171404119d20b85 AS development-builder

ENV PATH="/opt/venv/bin:$PATH" \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONDONTWRITEBYTECODE=1

WORKDIR /build
COPY pyproject.toml requirements.lock ./
RUN python -m venv /opt/venv \
    && /opt/venv/bin/pip install --require-hashes --requirement requirements.lock
COPY src ./src
RUN /opt/venv/bin/pip install --no-deps --force-reinstall .

FROM python:3.14-alpine3.25@sha256:9d944bbbe74e157fd2489f44c5217fdf29c5edde90a11f1a99626570ae0ce193 AS builder

ENV PATH="/opt/venv/bin:$PATH" \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONDONTWRITEBYTECODE=1

WORKDIR /build
COPY pyproject.toml requirements.lock ./
RUN python -m venv /opt/venv \
    && /opt/venv/bin/pip install --only-binary=:all: --require-hashes --requirement requirements.lock
COPY src ./src
RUN /opt/venv/bin/pip install --no-deps --force-reinstall .

FROM python:3.14-alpine3.25@sha256:9d944bbbe74e157fd2489f44c5217fdf29c5edde90a11f1a99626570ae0ce193 AS runtime

ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    FLORABASE_ENVIRONMENT=production \
    FLORABASE_DATABASE_URL=postgresql+psycopg://florabase@db:5432/florabase \
    FLORABASE_COOKIE_MODE=secure \
    FLORABASE_CORS_ORIGINS=[] \
    FLORABASE_ATTACHMENT_STORAGE_ROOT=/var/lib/florabase/data/media

# Alpine fixes the pinned base predates: BusyBox (CVE-2026-124747, CVE-2026-38753, CVE-2025-60876,
# CVE-2026-38755) and SQLite (CVE-2026-119586, CVE-2026-154739, CVE-2026-154740; Python's sqlite3
# module links it). zlib and OpenSSL fixes are already carried by the Alpine 3.25.1 base. Exact
# versions fail the build once Alpine supersedes them; drop them when the base carries them.
# pg_dump and pg_restore back up before every compose.yaml upgrade (ADR 0008).
RUN apk add --no-cache busybox=1.38.0-r13 busybox-binsh=1.38.0-r13 ssl_client=1.38.0-r13 sqlite-libs=3.54.1-r2 postgresql19-client=19.0-r1 \
    && addgroup -S -g 10001 florabase \
    && adduser -S -D -H -u 10001 -G florabase -h /app florabase \
    && install --directory --owner=10001 --group=10001 --mode=0700 /var/lib/florabase/attachments

WORKDIR /app
COPY --from=builder /opt/venv /opt/venv
RUN /opt/venv/bin/python -m pip uninstall --yes pip \
    && /usr/local/bin/python -m pip uninstall --yes pip
COPY alembic.ini ./
COPY alembic ./alembic
COPY scripts/attachment_artifacts.py ./scripts/attachment_artifacts.py
COPY --chmod=0755 florabase-backend-entrypoint.sh /usr/local/bin/florabase-backend-entrypoint
COPY --chmod=0755 florabase-start.sh /usr/local/bin/florabase-start

COPY LICENSE /usr/share/licenses/florabase/LICENSE
ARG VERSION=0.1.0-beta.20
ARG REVISION=unknown
ARG SOURCE=https://github.com/alessandrorossato/florabase
ENV FLORABASE_REVISION=$REVISION
LABEL org.opencontainers.image.title="Florabase backend" \
    org.opencontainers.image.version=$VERSION \
    org.opencontainers.image.revision=$REVISION \
    org.opencontainers.image.source=$SOURCE \
    org.opencontainers.image.licenses="AGPL-3.0-or-later"
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s --retries=3 \
    CMD wget -q -T 3 -O /dev/null http://127.0.0.1:8000/api/v1/health || exit 1
RUN find /usr /bin /sbin -xdev -type f -perm /6000 -exec chmod a-s {} +
USER florabase
EXPOSE 8000
ENTRYPOINT ["florabase-backend-entrypoint"]
CMD ["python", "-m", "florabase.db.release_schema", "serve"]

FROM development-builder AS development
COPY requirements-dev.lock ./
RUN /opt/venv/bin/pip install --requirement requirements-dev.lock
ENV PYTHONPATH=/app/src
WORKDIR /app
COPY src ./src
COPY alembic.ini ./
COPY alembic ./alembic
COPY scripts ./scripts
COPY tests ./tests
COPY pyproject.toml ./
CMD ["uvicorn", "florabase.main:app", "--host", "0.0.0.0", "--port", "8000", "--reload"]
