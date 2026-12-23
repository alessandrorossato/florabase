#!/usr/bin/env bash
set -euo pipefail

uninterruptible=false
prod() {
  local command=(python3 "$(dirname "$0")/workflow_environment.py" prod compose -- "$@")
  if [[ "$uninterruptible" == true ]]; then
    # Compose handles Ctrl-C even when this script ignores it; its own session keeps it away.
    command=(python3 -c 'import os, sys; os.setsid(); os.execvp(sys.argv[1], sys.argv[1:])'
      "${command[@]}")
  fi
  "${command[@]}"
}

ignore_interruptions() {
  trap '' INT TERM HUP
  uninterruptible=true
}

source_file="${FILE:?FILE is required}"
attachment_file="${ATTACHMENTS_FILE:?ATTACHMENTS_FILE is required}"
if [[ ! -f "$source_file" ]]; then
  echo "Backup does not exist: $source_file" >&2
  exit 2
fi
if [[ ! -f "$attachment_file" ]]; then
  echo "Attachment backup does not exist: $attachment_file" >&2
  exit 2
fi
database_name="$(basename "$source_file")"
attachment_name="$(basename "$attachment_file")"
if [[ ! "$database_name" =~ ^florabase-([0-9]{8}T[0-9]{6}Z)\.dump$ ]]; then
  echo "Database backup name must use the Florabase timestamped backup format." >&2
  exit 2
fi
timestamp="${BASH_REMATCH[1]}"
if [[ "$attachment_name" != "florabase-${timestamp}.attachments.tar" ]]; then
  echo "Attachment backup must match the database backup timestamp." >&2
  exit 2
fi
if [[ "${CONFIRM_REPLACE:-}" != "yes" ]]; then
  echo "Restore replaces the target database. Re-run with CONFIRM_REPLACE=yes." >&2
  exit 2
fi
safety_copy="${SAFETY_COPY:-yes}"
if [[ "$safety_copy" != yes && "$safety_copy" != no ]]; then
  echo "SAFETY_COPY must be yes or no." >&2
  exit 2
fi

prod exec -T db pg_restore --list <"$source_file" >/dev/null
prod run --rm --no-deps -T backend \
  python scripts/attachment_artifacts.py validate-archive <"$attachment_file"
target_database="$(prod exec -T db sh -c 'printf "%s" "$POSTGRES_DB"')"
if [[ -z "$target_database" ]]; then
  echo "The database container did not report a target database; refusing restore." >&2
  exit 2
fi
if [[ "${CONFIRM_DATABASE:-}" != "$target_database" ]]; then
  echo "Restore target is '$target_database'. Re-run with CONFIRM_DATABASE=$target_database." >&2
  exit 2
fi

# The backup is loaded beside the current database and takes its name only once it is complete, so
# a failed load never touches the current data. Until the end, any failure puts everything back.
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
staging_database="florabase_restore_new_$stamp"
previous_database="florabase_restore_old_$stamp"
safety_dir="${BACKUP_DIR:-backups}/before-restore-$stamp"
safety_dump="$safety_dir/florabase-$stamp.dump"
safety_media="$safety_dir/florabase-$stamp.attachments.tar"
phase=loading
safety_dir_created=false
safety_ready=false
media_replaced=false
target_exists=false
backend_was_running=false

# SQL comes from standard input; psql variables quote the names.
admin_sql() {
  prod exec -T db sh -c \
    'exec psql --no-psqlrc --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname template1 "$@"' \
    sh --set "target=$target_database" --set "staging=$staging_database" \
    --set "previous=$previous_database" "$@"
}

database_exists() {
  local found
  found="$(admin_sql --set "name=$1" <<<"SELECT count(*) FROM pg_database WHERE datname = :'name';")" || return 2
  [[ "$found" == 1 ]]
}

drop_database() {
  prod exec -T db sh -c 'exec dropdb --if-exists --force --username "$POSTGRES_USER" "$1"' sh "$1"
}

disconnect_sql="SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity
  WHERE datname IN (:'target', :'staging', :'previous') AND pid <> pg_backend_pid();"

# An unfinished copy has valid backup names, so it must not stay and pass for a usable pair.
remove_unfinished_copy() {
  [[ "$safety_dir_created" == true && "$safety_ready" == false ]] || return 0
  rm -f "$safety_dump" "$safety_media" && rmdir "$safety_dir" ||
    echo "Could not remove the unfinished safety copy $safety_dir; do not restore from it." >&2
}

put_back() {
  if [[ "$media_replaced" == true && "$safety_ready" == false ]]; then
    echo "The photos were already replaced and there is no safety copy, so nothing was put back." >&2
    return 1
  fi
  # The names change in one transaction: the staging name is free only after the exchange.
  local staged=0
  database_exists "$staging_database" || staged=$?
  [[ "$staged" -le 1 ]] || return 1
  if [[ "$staged" -eq 1 ]]; then
    {
      printf '%s\nBEGIN;\nALTER DATABASE :"target" RENAME TO :"staging";\n' "$disconnect_sql"
      [[ "$target_exists" == false ]] || printf 'ALTER DATABASE :"previous" RENAME TO :"target";\n'
      printf 'COMMIT;\n'
    } | admin_sql >&2 || return 1
  fi
  if [[ "$phase" == replacing_media && "$safety_ready" == true ]]; then
    prod run --rm --no-deps -T backend python scripts/attachment_artifacts.py restore \
      <"$safety_media" >&2 || return 1
  fi
}

finish() {
  local status=$?
  trap - EXIT
  ignore_interruptions
  set +e
  if [[ "$phase" == done ]]; then
    [[ "$status" -eq 0 ]] ||
      echo "The data was restored, but the backend did not start; check its logs." >&2
    exit "$status"
  fi
  [[ "$status" -ne 0 ]] || status=1
  echo "Restore failed." >&2
  remove_unfinished_copy
  if [[ "$phase" == loading ]] || put_back; then
    drop_database "$staging_database" >&2 ||
      echo "Could not remove the unfinished copy '$staging_database'; drop it by hand." >&2
    if [[ "$backend_was_running" == true ]]; then
      prod start backend >&2 || echo "Could not start the backend again; check its logs." >&2
    fi
    echo "The database and photos are as they were before the restore." >&2
  else
    echo "Could not put the previous data back. The backend stays stopped." >&2
    echo "Do not delete anything: look for the databases '$target_database'," >&2
    echo "'$previous_database' and '$staging_database'." >&2
  fi
  [[ "$safety_ready" == false ]] || echo "Safety copy of the previous data: $safety_dir" >&2
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

echo "Loading the backup beside the current database..."
prod exec -T db sh -c \
  'exec createdb --username "$POSTGRES_USER" --owner "$POSTGRES_USER" "$1"' sh "$staging_database"
prod exec -T db sh -c \
  'exec pg_restore --single-transaction --exit-on-error --username "$POSTGRES_USER" --dbname "$1" --no-owner --no-privileges' \
  sh "$staging_database" <"$source_file"

exists_status=0
database_exists "$target_database" || exists_status=$?
[[ "$exists_status" -le 1 ]] || exit 1
[[ "$exists_status" -eq 1 ]] || target_exists=true

if [[ -n "$(prod ps --status running --quiet backend)" ]]; then
  backend_was_running=true
fi
prod stop backend

if [[ "$safety_copy" == no ]]; then
  echo "SAFETY_COPY=no: the current data is not copied."
elif [[ "$target_exists" == false ]]; then
  echo "Database '$target_database' does not exist, so there is no complete pair to copy." >&2
  echo "Re-run with SAFETY_COPY=no to restore without a safety copy." >&2
  exit 1
else
  echo "Copying the current data to $safety_dir..."
  # No checksum verification here: a damaged collection is a common reason to restore.
  if ! {
    mkdir -p "$(dirname "$safety_dir")" && mkdir -m 0700 "$safety_dir" &&
      safety_dir_created=true &&
      prod exec -T db sh -c \
        'exec pg_dump --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --format=custom --no-owner --no-privileges' \
        >"$safety_dump" &&
      prod run --rm --no-deps -T backend \
        python scripts/attachment_artifacts.py archive >"$safety_media" &&
      [[ -s "$safety_dump" && -s "$safety_media" ]] &&
      prod exec -T db pg_restore --list <"$safety_dump" >/dev/null &&
      prod run --rm --no-deps -T backend \
        python scripts/attachment_artifacts.py validate-archive <"$safety_media"
  }; then
    echo "Could not copy the current data. If it is too damaged to copy and you accept losing it," >&2
    echo "re-run with SAFETY_COPY=no." >&2
    exit 1
  fi
  safety_ready=true
fi

echo "Replacing the data; this step finishes or undoes itself and cannot be interrupted..."
ignore_interruptions
phase=replacing_database
{
  printf '%s\nBEGIN;\n' "$disconnect_sql"
  [[ "$target_exists" == false ]] || printf 'ALTER DATABASE :"target" RENAME TO :"previous";\n'
  printf 'ALTER DATABASE :"staging" RENAME TO :"target";\nCOMMIT;\n'
} | admin_sql >&2

phase=replacing_media
prod run --rm --no-deps -T backend python scripts/attachment_artifacts.py restore <"$attachment_file"
media_replaced=true
prod run --rm --no-deps backend python scripts/attachment_artifacts.py verify

phase=done
if [[ "$target_exists" == true ]] && ! drop_database "$previous_database"; then
  echo "Could not remove the replaced database '$previous_database'; drop it by hand." >&2
fi
prod start backend
echo "Restore completed from $source_file and $attachment_file"
if [[ "$safety_ready" == true ]]; then
  echo "Copy of the data it replaced: $safety_dir (delete it when you no longer need it)"
fi
