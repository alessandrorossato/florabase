# syntax=docker/dockerfile:1.7@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e
# Florabase PostgreSQL: the approved official image with its unused gosu executable removed.
# The release uses the pinned base, exact Alpine package versions and SOURCE_DATE_EPOCH
# from release/inputs.json to reproduce the image identity. Never add per-build labels.
#
# The removal is a whiteout: gosu's original bytes remain in the unchanged upstream layer, but the
# container filesystem has no gosu. See docs/security/beta-distribution-001/postgresql-image.md.
FROM docker.io/library/postgres:18.7-alpine3.24@sha256:35e905948140421ac0f2eb620a4c387d3d9de12d20e6654f14917dbd2851e0df
COPY --chmod=0755 florabase-postgres-entrypoint.sh /usr/local/bin/florabase-postgres-entrypoint
COPY --chmod=0755 florabase-postgres-refuse-root.sh /usr/local/bin/florabase-postgres-refuse-root
COPY LICENSE /usr/share/licenses/florabase/LICENSE
# Apply the Kerberos and BusyBox fixes the pinned base predates, and hold the zlib, libxslt, libxml2
# and OpenSSL versions it already has.
# Exact package pins fail the build if superseded. Remove apk.log because it records wall-clock
# install times. Then remove the unused gosu executable, and make the upstream entrypoint refuse
# root on its second line. docker-ensure-initdb.sh (and its docker-enforce-initdb.sh link) source
# it first, so every entry point, including an overridden --entrypoint, refuses root before
# touching disk.
# Package scripts that add users (busybox adds klogd) write the build day into the
# last-password-change field of /etc/shadow, which would tie the image identity to the UTC day
# of the build. Every entry that apk adds gets 20398 instead, the day of SOURCE_DATE_EPOCH in
# release/inputs.json (scripts/beta_release.py checks the value). New entries are found by
# comparing with a copy taken before apk runs, so no clock is involved, and the file is rewritten
# in place so its owner and mode stay unchanged.
RUN cp /etc/shadow /tmp/shadow.before \
    && apk add --no-cache zlib=1.4-r0 krb5-libs=1.22.5-r0 libxslt=1.1.43-r4 libxml2=2.13.9-r5 libssl3=3.5.10-r0 libcrypto3=3.5.10-r0 busybox=1.37.0-r35 busybox-binsh=1.37.0-r35 ssl_client=1.37.0-r35 \
    && rm -f /var/log/apk.log \
    && awk -F: -v OFS=: -v fixed=20398 'NR == FNR { before[$1] = 1; next } !($1 in before) && $3 != "" { $3 = fixed } { print }' /tmp/shadow.before /etc/shadow > /tmp/shadow \
    && cat /tmp/shadow > /etc/shadow \
    && rm /tmp/shadow /tmp/shadow.before \
    && rm /usr/local/bin/gosu \
    && sed -i '1a florabase-postgres-refuse-root || exit 64' /usr/local/bin/docker-entrypoint.sh \
    && test "$(sed -n 2p /usr/local/bin/docker-entrypoint.sh)" = "florabase-postgres-refuse-root || exit 64" \
    && grep -q '^source /usr/local/bin/docker-entrypoint.sh$' /usr/local/bin/docker-ensure-initdb.sh
LABEL org.opencontainers.image.title="Florabase PostgreSQL" \
    org.opencontainers.image.description="Official postgres:18.7-alpine3.24 without gosu; runs only as 70:70" \
    org.opencontainers.image.version="18.7-alpine3.24-florabase.10" \
    org.opencontainers.image.source="https://github.com/alessandrorossato/florabase" \
    org.opencontainers.image.licenses="PostgreSQL AND AGPL-3.0-or-later" \
    org.opencontainers.image.base.name="docker.io/library/postgres:18.7-alpine3.24" \
    org.opencontainers.image.base.digest="sha256:35e905948140421ac0f2eb620a4c387d3d9de12d20e6654f14917dbd2851e0df"
ENV PGDATA=/var/lib/postgresql/postgres/18/docker \
    POSTGRES_DB=florabase \
    POSTGRES_USER=florabase
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s --start-interval=1s --retries=4 \
    CMD pg_isready -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"
USER 70:70
ENTRYPOINT ["florabase-postgres-entrypoint"]
CMD ["postgres", "-c", "timezone=UTC"]
