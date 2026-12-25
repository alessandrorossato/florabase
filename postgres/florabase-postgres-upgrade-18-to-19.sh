#!/usr/bin/env bash
set -euo pipefail
# Automatic PostgreSQL 18 -> 19 conversion for Florabase (dump and restore inside db container).
# Preserves postgres/18/docker untouched (never modified by user transactions, never deleted).
# Writes work in progress only to postgres/19/docker.partial and postgres/upgrade-18-to-19/.

florabase-postgres-refuse-root || exit 64

root="${1:-${FLORABASE_PG_ROOT:-/var/lib/postgresql}}"
marker_system="${2:-}"
if [ "$#" -ge 2 ]; then
    shift 2
else
    set --
fi

src_cluster="$root/postgres/18/docker"
dst_base="$root/postgres/19"
dst_cluster="$dst_base/docker"
dst_partial="$dst_base/docker.partial"
upgrade_dir="$root/postgres/upgrade-18-to-19"
completed_env="$upgrade_dir/completed.env"
work_dump_partial="$upgrade_dir/in-progress.dump.partial"
work_dump="$upgrade_dir/in-progress.dump"
pg18_bin="/opt/postgresql-18/bin"
PG_CTL_TIMEOUT=600

# Honour FLORABASE_UPGRADE_ACCEPTED_FILE only when the root-owned test sentinel is mounted.
accepted_file="/usr/local/share/florabase/upgrade-18-to-19-accepted-revisions.env"
if [ -f /etc/florabase-upgrade-test-enabled ] && [ -n "${FLORABASE_UPGRADE_ACCEPTED_FILE:-}" ]; then
    accepted_file="$FLORABASE_UPGRADE_ACCEPTED_FILE"
fi

ACTIVE_PG_BIN=""
ACTIVE_PG_DATA=""
ACTIVE_CHILD_PID=""
CURRENT_STEP="startup"
CLEAN_EXIT=0
TEMP_DIRS=()

log() {
    echo "florabase-db: $*"
}

warn() {
    echo "florabase-db: WARNING: $*" >&2
}

cleanup_temp() {
    local d
    for d in "${TEMP_DIRS[@]:-}"; do
        [ -n "$d" ] && rm -rf "$d" || true
    done
    TEMP_DIRS=()
}

stop_active_child() {
    if [ -n "$ACTIVE_CHILD_PID" ]; then
        kill -TERM "$ACTIVE_CHILD_PID" 2>/dev/null || true
        local i
        for i in 1 2 3 4; do
            kill -0 "$ACTIVE_CHILD_PID" 2>/dev/null || break
            sleep 0.5
        done
        kill -KILL "$ACTIVE_CHILD_PID" 2>/dev/null || true
        wait "$ACTIVE_CHILD_PID" 2>/dev/null || true
        ACTIVE_CHILD_PID=""
    fi
}

stop_active_server() {
    if [ -n "$ACTIVE_PG_DATA" ] && [ -f "$ACTIVE_PG_DATA/postmaster.pid" ]; then
        local pm_pid
        pm_pid="$(head -n 1 "$ACTIVE_PG_DATA/postmaster.pid" 2>/dev/null | tr -d '[:space:]' || true)"
        if [ -n "$pm_pid" ] && [ "$pm_pid" != "$$" ]; then
            "$ACTIVE_PG_BIN/pg_ctl" -D "$ACTIVE_PG_DATA" -t "$PG_CTL_TIMEOUT" -m fast -w stop >/dev/null 2>&1 || true
        fi
    fi
    ACTIVE_PG_BIN=""
    ACTIVE_PG_DATA=""
}

run_quiet() {
    exec "$@" >/dev/null 2>&1
}

run_interruptible() {
    "$@" &
    ACTIVE_CHILD_PID=$!
    local rc=0
    wait "$ACTIVE_CHILD_PID" || rc=$?
    ACTIVE_CHILD_PID=""
    return "$rc"
}

refusal_pause() {
    local backoff="${FLORABASE_REFUSAL_BACKOFF_SECONDS:-3}"
    if [ "$backoff" != "0" ]; then
        run_interruptible sleep "$backoff" || true
    fi
}

on_term() {
    local sig="$1"
    CLEAN_EXIT=1
    warn "received SIG${sig} during PostgreSQL 18 -> 19 conversion (${CURRENT_STEP}); stopping running client and temporary server cleanly"
    stop_active_child
    if [ -n "${log18:-}" ] && [ "$ACTIVE_PG_DATA" = "$src_cluster" ] \
        && grep -q 'lock file "postmaster.pid" already exists' "$log18" 2>/dev/null; then
        ACTIVE_PG_BIN=""
        ACTIVE_PG_DATA=""
    fi
    stop_active_server
    cleanup_temp
    if [ "$sig" = "INT" ]; then
        exit 130
    fi
    exit 143
}

on_exit() {
    local status=$?
    if [ "$CLEAN_EXIT" = "0" ]; then
        CLEAN_EXIT=1
        stop_active_child
        stop_active_server
        cleanup_temp
        echo "florabase-db: REFUSED: PostgreSQL 18 -> 19 conversion failed during ${CURRENT_STEP} (exit ${status}); the PostgreSQL 18 folder at ${src_cluster} is intact" >&2
        refusal_pause
    else
        cleanup_temp
    fi
}

trap 'on_term TERM' TERM
trap 'on_term INT' INT
trap 'on_exit' EXIT

refuse() {
    CLEAN_EXIT=1
    stop_active_child
    stop_active_server
    cleanup_temp
    echo "florabase-db: REFUSED: $*" >&2
    refusal_pause
    exit 1
}

# Fault hooks for automated tests only: requires a root-owned sentinel file mounted by the test harness.
fault_hook() {
    local name="$1"
    if [ ! -f /etc/florabase-upgrade-test-enabled ]; then
        return 0
    fi
    local wanted="${FLORABASE_UPGRADE_TEST_FAULT:-}"
    if [ "$wanted" = "$name" ]; then
        case "$name" in
            term-*)
                log "test fault hook triggered: $name (sending SIGTERM)"
                kill -TERM $$
                sleep 5
                ;;
            *)
                log "test fault hook triggered: $name (hard kill)"
                CLEAN_EXIT=1
                if [ "$$" = "1" ]; then
                    trap - TERM INT EXIT
                    exit 137
                fi
                kill -KILL $$
                ;;
        esac
    fi
    if [ "$name" = "before-restore" ] && [[ "$wanted" == sleep-seconds=* ]]; then
        local secs="${wanted#sleep-seconds=}"
        if [[ "$secs" =~ ^[0-9]+$ ]] && [ "$secs" -gt 0 ]; then
            log "test fault hook triggered: sleeping ${secs}s before restore"
            run_interruptible sleep "$secs"
        fi
    fi
}

fsync_path() {
    local target="$1"
    if command -v fsync >/dev/null 2>&1; then
        fsync "$target"
    else
        sync "$target"
    fi
}

superseded_name() {
    local stamp
    stamp="$(date -u +%Y%m%dT%H%M%SZ)"
    local candidate="$dst_base/docker.superseded-${stamp}"
    local n=1
    while [ -e "$candidate" ] || [ -L "$candidate" ]; do
        candidate="$dst_base/docker.superseded-${stamp}-${n}"
        n=$((n + 1))
    done
    printf '%s\n' "$candidate"
}

pg_controldata_field() {
    local bin="$1"
    local cluster="$2"
    local prefix="$3"
    "$bin/pg_controldata" "$cluster" 2>/dev/null | sed -n "s/^${prefix}: *//p" | head -n 1 || true
}

count_all_tables() {
    local sock="$1"
    local out_file="$2"
    PGPASSWORD="$POSTGRES_PASSWORD" psql \
        --host="$sock" \
        --username="$POSTGRES_USER" \
        --dbname="$POSTGRES_DB" \
        --no-psqlrc \
        --tuples-only \
        --no-align \
        -v ON_ERROR_STOP=1 \
        -c "SELECT schemaname, tablename FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY schemaname, tablename" \
    | while IFS='|' read -r schema table; do
        [ -n "$schema" ] || continue
        local cnt
        cnt="$(PGPASSWORD="$POSTGRES_PASSWORD" psql \
            --host="$sock" \
            --username="$POSTGRES_USER" \
            --dbname="$POSTGRES_DB" \
            --no-psqlrc \
            --tuples-only \
            --no-align \
            -v ON_ERROR_STOP=1 \
            -v s="$schema" \
            -v t="$table" <<'EOSQL'
SELECT count(*) FROM :"s".:"t";
EOSQL
        )"
        printf '%s.%s=%s\n' "$schema" "$table" "$cnt"
    done > "$out_file"
}

capture_config_file_settings() {
    local sock="$1"
    local out_file="$2"
    local dbname="${3:-$POSTGRES_DB}"
    PGPASSWORD="$POSTGRES_PASSWORD" psql \
        --host="$sock" \
        --username="$POSTGRES_USER" \
        --dbname="$dbname" \
        --no-psqlrc \
        --tuples-only \
        --no-align \
        -v ON_ERROR_STOP=1 \
        -c "SELECT name || '=' || setting FROM pg_settings WHERE source = 'configuration file' ORDER BY name" \
        > "$out_file"
}

normalize_hba() {
    sed -e 's/#.*//' -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e '/^$/d' "$1"
}

# --- Step 1: Verify the PostgreSQL 18 folder, system identifier, checkpoint and state ---
CURRENT_STEP="PostgreSQL 18 cluster verification"
[ -n "$marker_system" ] || refuse "missing PostgreSQL 18 system identifier from installation marker"
[ ! -L "$src_cluster" ] && [ -d "$src_cluster" ] && [ -s "$src_cluster/PG_VERSION" ] || refuse \
    "the installation marker says PostgreSQL 18, but $src_cluster is missing or empty"
src_version="$(tr -d '[:space:]' < "$src_cluster/PG_VERSION")"
[ "$src_version" = "18" ] || refuse \
    "expected PostgreSQL 18 in $src_cluster, found '$src_version'"
src_system="$(pg_controldata_field "$pg18_bin" "$src_cluster" "Database system identifier")"
[ -n "$src_system" ] && [ "$src_system" = "$marker_system" ] || refuse \
    "the PostgreSQL 18 folder belongs to another cluster (found '${src_system:-none}', marker '$marker_system')"
src_checkpoint="$(pg_controldata_field "$pg18_bin" "$src_cluster" "Latest checkpoint location")"
[ -n "$src_checkpoint" ] || refuse \
    "could not read Latest checkpoint location from $src_cluster"
src_state="$(pg_controldata_field "$pg18_bin" "$src_cluster" "Database cluster state")"
[ -n "$src_state" ] || refuse \
    "could not read Database cluster state from $src_cluster"

# --- Step 2: Check completed.env and any existing 19/docker ---
CURRENT_STEP="checking existing PostgreSQL 19 folder"
if [ -L "$dst_cluster" ]; then
    refuse "$dst_cluster is a symbolic link; refusing to touch it"
fi
if [ -e "$dst_cluster" ]; then
    if [ ! -L "$completed_env" ] && [ -f "$completed_env" ]; then
        rec_old_sys="$(sed -n 's/^OLD_SYSTEM_ID=\([0-9][0-9]*\)$/\1/p' "$completed_env")"
        rec_old_ckpt="$(sed -n 's/^OLD_CHECKPOINT=\([^[:space:]]*\)$/\1/p' "$completed_env")"
        rec_new_sys="$(sed -n 's/^NEW_SYSTEM_ID=\([0-9][0-9]*\)$/\1/p' "$completed_env")"
        dst_version="$(tr -d '[:space:]' < "$dst_cluster/PG_VERSION" 2>/dev/null || true)"
        dst_system="$(pg_controldata_field "/usr/local/bin" "$dst_cluster" "Database system identifier")"
        if [ "$dst_version" = "19" ] \
            && [ -n "$rec_old_sys" ] && [ "$rec_old_sys" = "$src_system" ] \
            && [ -n "$rec_new_sys" ] && [ "$rec_new_sys" = "$dst_system" ] \
            && [ -n "$rec_old_ckpt" ] && [ "$rec_old_ckpt" = "$src_checkpoint" ] \
            && [ "$src_state" = "shut down" ]; then
            log "PostgreSQL 19 cluster already converted from 18 (system $src_system, checkpoint $src_checkpoint, state '$src_state'); starting 19"
            if [ "$#" -gt 0 ]; then
                CLEAN_EXIT=1
                cleanup_temp
                trap - TERM INT EXIT
                export PGDATA="$dst_cluster"
                exec docker-entrypoint.sh "$@"
            fi
            CLEAN_EXIT=1
            exit 0
        fi
        superseded="$(superseded_name)"
        warn "PostgreSQL 18 may have been used since the previous conversion (recorded checkpoint '${rec_old_ckpt:-none}', current '$src_checkpoint', cluster state '$src_state'); preserving earlier 19 folder as $superseded and converting again"
        mv "$dst_cluster" "$superseded"
        fsync_path "$dst_base"
        rm -f "$completed_env"
        fsync_path "$upgrade_dir"
    else
        superseded="$(superseded_name)"
        warn "found unrecorded PostgreSQL 19 folder at $dst_cluster; preserving it as $superseded and converting again"
        mv "$dst_cluster" "$superseded"
        fsync_path "$dst_base"
    fi
fi

# --- Step 3: Clean partial/work artifacts and verify free space (>= 1.5x PG 18 folder) ---
CURRENT_STEP="free-space check"
log "step 1/9: verified PostgreSQL 18 cluster (system $src_system, checkpoint $src_checkpoint, state '$src_state')"
mkdir -p "$dst_base" "$upgrade_dir"
chmod 0700 "$dst_base" "$upgrade_dir"
rm -rf "$dst_partial"
rm -f "$work_dump_partial" "$work_dump" "$upgrade_dir"/*.partial

src_kb="$(du -sk "$src_cluster" | awk '{print $1}')"
avail_kb="$(df -Pk "$root/postgres" | awk 'NR==2 {print $4}')"
req_kb=$(( (src_kb * 3 + 1) / 2 ))
if [ "$avail_kb" -lt "$req_kb" ]; then
    refuse "not enough free space to convert PostgreSQL 18 to 19: need at least ${req_kb} KiB (1.5x the ${src_kb} KiB PostgreSQL 18 folder), only ${avail_kb} KiB available"
fi
log "step 2/9: checked free space (${avail_kb} KiB available, ${req_kb} KiB required for ${src_kb} KiB cluster)"

if [ -z "${POSTGRES_PASSWORD:-}" ] && [ -n "${FLORABASE_DB_PASSWORD:-}" ]; then
    export POSTGRES_PASSWORD="$FLORABASE_DB_PASSWORD"
fi
POSTGRES_USER="${POSTGRES_USER:-florabase}"
POSTGRES_DB="${POSTGRES_DB:-florabase}"
[ -n "${POSTGRES_PASSWORD:-}" ] || refuse "POSTGRES_PASSWORD / FLORABASE_DB_PASSWORD is required to convert PostgreSQL 18 to 19"

# --- Step 4: Start temporary PostgreSQL 18 server (private socket, no TCP, read-only, password-verified) ---
CURRENT_STEP="temporary PostgreSQL 18 startup"
sock18="$(mktemp -d /tmp/florabase-pg18-sock.XXXXXX)"
chmod 0700 "$sock18"
TEMP_DIRS+=("$sock18")
hba18="$sock18/pg_hba.conf"
printf 'local all all scram-sha-256\n' > "$hba18"
chmod 0600 "$hba18"
log18="$upgrade_dir/pg18.log"
: > "$log18"

if [ "$src_state" != "shut down" ]; then
    log "PostgreSQL 18 was not shut down cleanly (state: $src_state); WAL crash recovery is in progress — do not interrupt"
fi
log "step 3/9: starting temporary PostgreSQL 18 server in read-only mode on private socket"
ACTIVE_PG_BIN="$pg18_bin"
ACTIVE_PG_DATA="$src_cluster"
if ! run_interruptible run_quiet "$pg18_bin/pg_ctl" -D "$src_cluster" -l "$log18" -t "$PG_CTL_TIMEOUT" \
    -o "-c listen_addresses= -c unix_socket_directories=$sock18 -c hba_file=$hba18 -c default_transaction_read_only=on -c jit=off" \
    -w start; then
    if grep -q 'lock file "postmaster.pid" already exists' "$log18" 2>/dev/null; then
        # Do not touch postmaster.pid; clear ACTIVE_PG_DATA so stop_active_server does not try to stop a foreign PID.
        ACTIVE_PG_BIN=""
        ACTIVE_PG_DATA=""
        refuse "the PostgreSQL 18 folder has a postmaster.pid from an unclean stop; if no other container uses this folder, start the previous beta.17 image once for crash recovery and stop it cleanly (or remove 'init: true')"
    fi
    tail_msg="$(tail -n 5 "$log18" 2>/dev/null | tr '\n' ' ' || true)"
    refuse "could not start temporary PostgreSQL 18 server: ${tail_msg:-see $log18}"
fi

# After an unclean stop in a previous container, deterministic container PIDs can let pg_ctl -w
# return before WAL recovery finishes binding the new private socket. Wait up to PG_CTL_TIMEOUT.
ready18=0
max_polls=$(( PG_CTL_TIMEOUT * 2 ))
for _ in $(seq 1 "$max_polls"); do
    if pg_isready --host="$sock18" --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" >/dev/null 2>&1; then
        ready18=1
        break
    fi
    if ! "$pg18_bin/pg_ctl" -D "$src_cluster" status >/dev/null 2>&1; then
        break
    fi
    run_interruptible sleep 0.5
done
if [ "$ready18" != "1" ]; then
    if grep -q 'lock file "postmaster.pid" already exists' "$log18" 2>/dev/null; then
        ACTIVE_PG_BIN=""
        ACTIVE_PG_DATA=""
        refuse "the PostgreSQL 18 folder has a postmaster.pid from an unclean stop; if no other container uses this folder, start the previous beta.17 image once for crash recovery and stop it cleanly (or remove 'init: true')"
    fi
    tail_msg="$(tail -n 5 "$log18" 2>/dev/null | tr '\n' ' ' || true)"
    refuse "temporary PostgreSQL 18 server did not become ready on private socket: ${tail_msg:-see $log18}"
fi

# Verify password over the private socket before doing anything else.
CURRENT_STEP="PostgreSQL 18 authentication"
auth_err="$sock18/auth.err"
if ! PGPASSWORD="$POSTGRES_PASSWORD" psql \
    --host="$sock18" \
    --username="$POSTGRES_USER" \
    --dbname="$POSTGRES_DB" \
    --no-psqlrc \
    --tuples-only \
    --no-align \
    -v ON_ERROR_STOP=1 \
    -c "SELECT 1" >/dev/null 2>"$auth_err"; then
    detail="$(tr '\n' ' ' < "$auth_err" 2>/dev/null || true)"
    refuse "could not authenticate to PostgreSQL 18 database '$POSTGRES_DB' as '$POSTGRES_USER' (check FLORABASE_DB_PASSWORD): $detail"
fi

# --- Step 5: Check alembic_version against tracked accepted revisions before converting ---
CURRENT_STEP="Alembic revision check"
[ -r "$accepted_file" ] || refuse "missing accepted revisions file $accepted_file"
MINIMUM_RELEASE="$(sed -n 's/^MINIMUM_RELEASE=//p' "$accepted_file" | head -n 1)"
ACCEPTED_REVISIONS="$(sed -n 's/^ACCEPTED_REVISIONS=//p' "$accepted_file" | head -n 1)"
[ -n "$MINIMUM_RELEASE" ] && [ -n "$ACCEPTED_REVISIONS" ] || refuse "malformed accepted revisions file $accepted_file"

rev_out="$sock18/rev.out"
rev_err="$sock18/rev.err"
if ! PGPASSWORD="$POSTGRES_PASSWORD" psql \
    --host="$sock18" \
    --username="$POSTGRES_USER" \
    --dbname="$POSTGRES_DB" \
    --no-psqlrc \
    --tuples-only \
    --no-align \
    -v ON_ERROR_STOP=1 \
    -c "SELECT version_num FROM public.alembic_version" >"$rev_out" 2>"$rev_err"; then
    detail="$(tr '\n' ' ' < "$rev_err" 2>/dev/null || true)"
    refuse "could not query alembic_version from PostgreSQL 18: ${detail:-unknown error}"
fi
rev18="$(cat "$rev_out")"
rev_count="$(printf '%s\n' "$rev18" | sed '/^$/d' | wc -l | tr -d ' ')"
if [ "$rev_count" != "1" ]; then
    refuse "expected one Alembic revision in PostgreSQL 18 database, found $rev_count; install Florabase $MINIMUM_RELEASE first"
fi
rev18="$(printf '%s' "$rev18" | tr -d '[:space:]')"
accepted=0
for candidate in $ACCEPTED_REVISIONS; do
    if [ "$rev18" = "$candidate" ]; then
        accepted=1
        break
    fi
done
if [ "$accepted" != "1" ]; then
    refuse "database revision '$rev18' cannot be converted directly to PostgreSQL 19; install Florabase $MINIMUM_RELEASE first"
fi
log "step 4/9: verified Alembic revision $rev18 (accepted for conversion)"

# Warn about extra databases, extra roles, and DB/role-level settings (they remain in 18/docker).
CURRENT_STEP="PostgreSQL 18 custom settings inspection"
extra_dbs="$(PGPASSWORD="$POSTGRES_PASSWORD" psql \
    --host="$sock18" --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" \
    --no-psqlrc --tuples-only --no-align -v ON_ERROR_STOP=1 \
    -v db="$POSTGRES_DB" <<'EOSQL' 2>/dev/null | paste -sd, - || true
SELECT datname FROM pg_database WHERE NOT datistemplate AND datname NOT IN ('postgres', :'db') ORDER BY datname;
EOSQL
)"
if [ -n "$extra_dbs" ]; then
    warn "extra databases are not converted and stay in $src_cluster: $extra_dbs"
fi
extra_roles="$(PGPASSWORD="$POSTGRES_PASSWORD" psql \
    --host="$sock18" --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" \
    --no-psqlrc --tuples-only --no-align -v ON_ERROR_STOP=1 \
    -v usr="$POSTGRES_USER" <<'EOSQL' 2>/dev/null | paste -sd, - || true
SELECT rolname FROM pg_roles WHERE rolname NOT LIKE 'pg_%' AND rolname <> :'usr' ORDER BY rolname;
EOSQL
)"
if [ -n "$extra_roles" ]; then
    warn "extra roles are not converted and stay in $src_cluster: $extra_roles"
fi
db_role_settings="$(PGPASSWORD="$POSTGRES_PASSWORD" psql \
    --host="$sock18" --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" \
    --no-psqlrc --tuples-only --no-align -v ON_ERROR_STOP=1 \
    -c "SELECT coalesce(d.datname, '*') || '/' || coalesce(r.rolname, '*') || ': ' || array_to_string(array(SELECT split_part(x, '=', 1) FROM unnest(s.setconfig) x WHERE x NOT LIKE 'florabase.converted_from=%'), ', ') FROM pg_db_role_setting s LEFT JOIN pg_database d ON d.oid = s.setdatabase LEFT JOIN pg_roles r ON r.oid = s.setrole WHERE EXISTS (SELECT 1 FROM unnest(s.setconfig) x WHERE x NOT LIKE 'florabase.converted_from=%') ORDER BY 1" \
    2>/dev/null | paste -sd'; ' - || true)"
if [ -n "$db_role_settings" ]; then
    warn "database/role settings (ALTER DATABASE/ROLE SET) are not copied and stay in $src_cluster: $db_role_settings"
fi
conf18="$sock18/conf18.txt"
if ! capture_config_file_settings "$sock18" "$conf18" "$POSTGRES_DB" 2>/dev/null; then
    warn "could not inspect postgresql.conf settings on PostgreSQL 18; continuing conversion"
    : > "$conf18"
fi

# --- Step 6: Dump to fixed work file with PG 19 pg_dump, verify, count rows, stop 18 cleanly ---
CURRENT_STEP="pg_dump"
dump_stamp="$(date -u +%Y%m%dT%H%M%SZ)"
counts18="$sock18/counts18.txt"

log "step 5/9: dumping '$POSTGRES_DB' with PostgreSQL 19 pg_dump"
PGPASSWORD="$POSTGRES_PASSWORD" run_interruptible pg_dump \
    --host="$sock18" \
    --username="$POSTGRES_USER" \
    --dbname="$POSTGRES_DB" \
    --format=custom \
    --no-owner \
    --no-privileges \
    --file="$work_dump_partial"
fault_hook "after-dump-before-verify"
fault_hook "kill-during-dump"

CURRENT_STEP="dump verification"
toc_file="$sock18/toc.txt"
run_interruptible pg_restore --list "$work_dump_partial" > "$toc_file"
toc_lines="$(grep -cvE '^(;|$)' "$toc_file" || true)"
[ "$toc_lines" -gt 0 ] || refuse "verified dump $work_dump_partial has an empty table of contents"
fsync_path "$work_dump_partial"
mv "$work_dump_partial" "$work_dump"
chmod 0600 "$work_dump"
fsync_path "$upgrade_dir"

CURRENT_STEP="PostgreSQL 18 row count"
run_interruptible count_all_tables "$sock18" "$counts18"
table_count="$(wc -l < "$counts18" | tr -d ' ')"
log "step 6/9: verified work dump in-progress.dump ($toc_lines TOC entries, $table_count tables counted); stopping PostgreSQL 18"

CURRENT_STEP="temporary PostgreSQL 18 shutdown"
run_interruptible run_quiet "$pg18_bin/pg_ctl" -D "$src_cluster" -t "$PG_CTL_TIMEOUT" -m fast -w stop || refuse "failed to stop temporary PostgreSQL 18 server cleanly"
ACTIVE_PG_BIN=""
ACTIVE_PG_DATA=""

# Record the post-clean-shutdown checkpoint location so subsequent starts see an unchanged 18 cluster.
src_checkpoint="$(pg_controldata_field "$pg18_bin" "$src_cluster" "Latest checkpoint location")"
[ -n "$src_checkpoint" ] || refuse "could not read post-shutdown checkpoint location from $src_cluster"

# --- Step 7: Initialize PostgreSQL 19 cluster in docker.partial reusing upstream functions ---
CURRENT_STEP="initdb"
log "step 7/9: initializing PostgreSQL 19 cluster in $dst_partial"
init_pg19_cluster() {
    export PGDATA="$dst_partial"
    # shellcheck source=/dev/null
    source /usr/local/bin/docker-entrypoint.sh
    docker_setup_env
    docker_verify_minimum_env
    docker_init_database_dir >/dev/null
    pg_setup_hba_conf postgres
}
run_interruptible init_pg19_cluster
fault_hook "after-initdb"
fault_hook "kill-during-initdb"

# Warn if pg_hba.conf in 18 differs from the fresh 19 installation (never print pg_hba lines).
if [ -r "$src_cluster/pg_hba.conf" ] && [ -r "$dst_partial/pg_hba.conf" ]; then
    if ! diff -q <(normalize_hba "$src_cluster/pg_hba.conf") <(normalize_hba "$dst_partial/pg_hba.conf") >/dev/null 2>&1; then
        warn "custom pg_hba.conf rules in $src_cluster/pg_hba.conf are not copied and stay in $src_cluster"
    fi
fi

# --- Step 8: Start temporary PG 19, create DB, restore, ANALYZE, verify counts & revision ---
CURRENT_STEP="temporary PostgreSQL 19 startup"
sock19="$(mktemp -d /tmp/florabase-pg19-sock.XXXXXX)"
chmod 0700 "$sock19"
TEMP_DIRS+=("$sock19")
log19="$upgrade_dir/pg19.log"
: > "$log19"
counts19="$sock19/counts19.txt"
conf19="$sock19/conf19.txt"

ACTIVE_PG_BIN="/usr/local/bin"
ACTIVE_PG_DATA="$dst_partial"
run_interruptible run_quiet pg_ctl -D "$dst_partial" -l "$log19" -t "$PG_CTL_TIMEOUT" \
    -o "-c listen_addresses= -c unix_socket_directories=$sock19 -c archive_mode=off -c jit=off" \
    -w start || refuse "could not start temporary PostgreSQL 19 server; see $log19"

# Compare postgresql.conf / postgresql.auto.conf settings against the fresh PG 19 cluster.
CURRENT_STEP="PostgreSQL 19 custom settings comparison"
if [ -s "$conf18" ]; then
    if capture_config_file_settings "$sock19" "$conf19" "postgres" 2>/dev/null; then
        changed_conf="$(comm -23 <(sort "$conf18") <(sort "$conf19") | cut -d= -f1 | paste -sd, - || true)"
        if [ -n "$changed_conf" ]; then
            warn "custom PostgreSQL settings (postgresql.conf / postgresql.auto.conf) are not copied and stay in $src_cluster: $changed_conf"
        fi
    else
        warn "could not inspect postgresql.conf settings on PostgreSQL 19; continuing conversion"
    fi
fi

CURRENT_STEP="CREATE DATABASE"
if [ "$POSTGRES_DB" != "postgres" ]; then
    create_db_19() {
        PGPASSWORD="$POSTGRES_PASSWORD" psql \
            --host="$sock19" \
            --username="$POSTGRES_USER" \
            --dbname=postgres \
            --no-psqlrc \
            -v ON_ERROR_STOP=1 \
            -v db="$POSTGRES_DB" >/dev/null <<'EOSQL'
CREATE DATABASE :"db";
EOSQL
    }
    run_interruptible create_db_19
fi

fault_hook "before-restore"
fault_hook "kill-during-restore"
fault_hook "term-during-restore"

CURRENT_STEP="pg_restore"
log "step 8/9: restoring verified dump into PostgreSQL 19 and running ANALYZE"
PGPASSWORD="$POSTGRES_PASSWORD" run_interruptible pg_restore \
    --host="$sock19" \
    --username="$POSTGRES_USER" \
    --dbname="$POSTGRES_DB" \
    --single-transaction \
    --exit-on-error \
    --no-owner \
    --no-privileges \
    "$work_dump"

CURRENT_STEP="ANALYZE"
PGPASSWORD="$POSTGRES_PASSWORD" run_interruptible psql \
    --host="$sock19" \
    --username="$POSTGRES_USER" \
    --dbname="$POSTGRES_DB" \
    --no-psqlrc \
    -v ON_ERROR_STOP=1 \
    -c "ANALYZE" >/dev/null

CURRENT_STEP="PostgreSQL 19 row count"
run_interruptible count_all_tables "$sock19" "$counts19"
if ! diff -u "$counts18" "$counts19" >/dev/null 2>&1; then
    refuse "row counts after PostgreSQL 19 restore differ from PostgreSQL 18"
fi
rev19="$(PGPASSWORD="$POSTGRES_PASSWORD" psql \
    --host="$sock19" \
    --username="$POSTGRES_USER" \
    --dbname="$POSTGRES_DB" \
    --no-psqlrc \
    --tuples-only \
    --no-align \
    -v ON_ERROR_STOP=1 \
    -c "SELECT version_num FROM public.alembic_version" | tr -d '[:space:]')"
[ "$rev19" = "$rev18" ] || refuse "Alembic revision after restore ('$rev19') differs from PostgreSQL 18 ('$rev18')"

# --- Step 9: Record florabase.converted_from, stop PG 19, initdb --sync-only, rename, final dump, completed.env ---
CURRENT_STEP="ALTER DATABASE"
set_origin_19() {
    PGPASSWORD="$POSTGRES_PASSWORD" psql \
        --host="$sock19" \
        --username="$POSTGRES_USER" \
        --dbname="$POSTGRES_DB" \
        --no-psqlrc \
        -v ON_ERROR_STOP=1 \
        -v db="$POSTGRES_DB" \
        -v origin="18:${src_system}" >/dev/null <<'EOSQL'
ALTER DATABASE :"db" SET florabase.converted_from = :'origin';
EOSQL
}
run_interruptible set_origin_19

CURRENT_STEP="temporary PostgreSQL 19 shutdown"
run_interruptible run_quiet pg_ctl -D "$dst_partial" -t "$PG_CTL_TIMEOUT" -m fast -w stop || refuse "failed to stop temporary PostgreSQL 19 server cleanly"
ACTIVE_PG_BIN=""
ACTIVE_PG_DATA=""

dst_system="$(pg_controldata_field "/usr/local/bin" "$dst_partial" "Database system identifier")"
[ -n "$dst_system" ] || refuse "could not read system identifier from new PostgreSQL 19 cluster"

CURRENT_STEP="initdb --sync-only"
run_interruptible initdb --sync-only -D "$dst_partial" >/dev/null

fault_hook "before-rename"
fault_hook "kill-before-rename"
CURRENT_STEP="cluster rename"
mv "$dst_partial" "$dst_cluster"
fsync_path "$dst_base"
fault_hook "before-completed"
fault_hook "kill-before-completed"

CURRENT_STEP="finalizing verified dump and completed.env"
dump_name="florabase-pg18-${dump_stamp}.dump"
dump_final="$upgrade_dir/${dump_name}"
if [ -e "$dump_final" ]; then
    dump_name="florabase-pg18-${dump_stamp}-${dst_system}.dump"
    dump_final="$upgrade_dir/${dump_name}"
fi
mv "$work_dump" "$dump_final"
fsync_path "$upgrade_dir"

completed_tmp="$upgrade_dir/completed.env.partial"
cat > "$completed_tmp" <<EOF
OLD_MAJOR=18
OLD_SYSTEM_ID=$src_system
OLD_CHECKPOINT=$src_checkpoint
NEW_MAJOR=19
NEW_SYSTEM_ID=$dst_system
DUMP_FILE=$dump_name
CONVERTED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF
chmod 0600 "$completed_tmp"
fsync_path "$completed_tmp"
mv "$completed_tmp" "$completed_env"
fsync_path "$upgrade_dir"

log "step 9/9: PostgreSQL 18 -> 19 conversion complete (new system $dst_system); old PostgreSQL 18 folder kept at $src_cluster, verified dump at $dump_final"
if [ "$#" -gt 0 ]; then
    CLEAN_EXIT=1
    cleanup_temp
    trap - TERM INT EXIT
    export PGDATA="$dst_cluster"
    exec docker-entrypoint.sh "$@"
fi
CLEAN_EXIT=1
