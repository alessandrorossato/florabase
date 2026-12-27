"""Read-only production startup guard and explicit release schema maintenance."""

import argparse
import json
import os
import posixpath
import re
import signal
import stat
import subprocess
import sys
import time
import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from pydantic import ValidationError
from sqlalchemy import Connection, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from alembic import command
from florabase.auth.demo_readonly import (
    DEMO_STARTUP_WARNING,
    DemoMarkerError,
    verify_demo_marker,
)
from florabase.auth.model import User
from florabase.auth.security import normalize_login_name, validate_password
from florabase.auth.service import bootstrap_owner, lock_bootstrap
from florabase.core.banner import print_startup_banner
from florabase.core.config import get_settings
from florabase.db.session import get_engine, get_readiness_engine
from florabase.external_botany.legacy_cleanup import cleanup_legacy_tile_cache

# Serialize schema maintenance commands from this image in the selected database.
SCHEMA_LOCK = 721669727
USER_OBJECTS = text("""
    SELECT EXISTS (
        SELECT FROM pg_namespace
        WHERE nspname NOT IN ('public', 'information_schema')
          AND nspname !~ '^pg_'
        UNION ALL
        SELECT FROM pg_depend
        WHERE refclassid = 'pg_namespace'::regclass
          AND refobjid = 'public'::regnamespace
    )
""")


# Mount points of the production compose.yaml backend service (ADR 0008 / ADR 0009).
UPGRADE_FROM = Path("/app/alembic/release-upgrade-from.json")
DATA_DIR = Path("/var/lib/florabase/data")
MEDIA_DIR = DATA_DIR / "media"
STATE_DIR = DATA_DIR / "state"
BACKUP_ROOT = Path("/var/lib/florabase/backup")
BACKUP_DIR = BACKUP_ROOT / "pre-upgrade"
MARKER_NAME = "installation.env"
MARKER_PG18_BACKUP_NAME = "installation.env.pg18"
# Written right before initial schema creation so an interrupted first deploy can retry.
PENDING_NAME = "installation.pending"
# Written if an upgrade fails after dumping so restart loops never write repeated dumps.
UPGRADE_FAILED_NAME = "upgrade-failed.env"
MARKER_KEYS = ("FLORABASE_INSTALLATION_ID", "FLORABASE_PG_MAJOR", "FLORABASE_PG_SYSTEM_ID")
TEST_FAULT_SENTINEL = Path("/etc/florabase-upgrade-test-enabled")
PLACEHOLDER_DB_PASSWORD = "change-me"
PLACEHOLDER_CANONICAL_ORIGIN = "https://florabase.example.org"
MOUNTINFO_PATH = Path("/proc/self/mountinfo")


class SchemaError(Exception):
    pass


Dump = Callable[[Path, str], Path]


def current_heads(connection: Connection) -> tuple[str, ...]:
    return MigrationContext.configure(connection).get_current_heads()


def image_schema(config: Config | None = None) -> tuple[Config, ScriptDirectory, str]:
    if config is None:
        config = Config("/app/alembic.ini")
        config.set_main_option("script_location", "/app/alembic")
    scripts = ScriptDirectory.from_config(config)
    heads = scripts.get_heads()
    if len(heads) != 1:
        raise SchemaError(f"expected a single Alembic head in the image, found {heads}")
    return config, scripts, heads[0]


def require_image_head(connection: Connection, head: str) -> None:
    current = current_heads(connection)
    if current != (head,):
        raise SchemaError(
            f"database revision {current or 'empty'} differs from image head {head}; "
            "use the documented initialization, upgrade or recovery procedure"
        )


def maintain(config: Config, scripts: ScriptDirectory, head: str, previous: str | None) -> None:
    with get_readiness_engine().begin() as connection:
        connection.execute(text("SET LOCAL statement_timeout = 0"))
        connection.execute(text("SET LOCAL lock_timeout = '10s'"))
        connection.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": SCHEMA_LOCK})
        current = current_heads(connection)
        if previous is None:
            if current or connection.scalar(USER_OBJECTS):
                raise SchemaError("initialization requires an empty, unversioned database")
        elif current != (previous,) or previous not in {
            revision.revision for revision in scripts.walk_revisions()
        }:
            raise SchemaError(
                f"upgrade requires the exact previous release head {previous!r} "
                f"in this image's migration history; found {current or 'empty'}"
            )
        config.attributes["connection"] = connection
        command.upgrade(config, head)
        if current_heads(connection) != (head,):
            raise SchemaError(f"migration did not reach image head {head}")


@dataclass(frozen=True)
class UpgradeFloor:
    version: str
    alembic_head: str


def oldest_supported_release(path: Path = UPGRADE_FROM) -> UpgradeFloor | None:
    """The oldest release and Alembic revision this image upgrades from, if declared."""
    if not path.exists():
        return None
    try:
        payload = json.loads(path.read_text())
        oldest = payload["oldest_supported"]
        version = oldest["version"]
        head = oldest["alembic_head"]
    except OSError, ValueError, KeyError, TypeError:
        raise SchemaError("the image's upgrade declaration is malformed") from None
    if (
        not isinstance(version, str)
        or not re.fullmatch(r"[0-9A-Za-z._-]+", version)
        or not isinstance(head, str)
        or not re.fullmatch(r"[A-Za-z0-9_]+", head)
    ):
        raise SchemaError("the image's upgrade declaration is malformed")
    return UpgradeFloor(version=version, alembic_head=head)


def _revision_number(revision: str) -> tuple[int, int] | None:
    """Parse YYYYMMDD_NNNN ids for refusal wording only; never used for acceptance."""
    match = re.fullmatch(r"([0-9]{8})_([0-9]+)", revision)
    if match is None:
        return None
    return int(match.group(1)), int(match.group(2))


def _supported_revisions(
    scripts: ScriptDirectory, head: str, oldest: UpgradeFloor | None
) -> tuple[set[str], set[str]]:
    """Return (all_ancestors_of_head, supported_revisions_from_oldest_to_head)."""
    all_ancestors = {rev.revision for rev in scripts.iterate_revisions(head, "base")}
    if oldest is None:
        return all_ancestors, {head}
    if oldest.alembic_head not in all_ancestors:
        raise SchemaError(
            "the image's upgrade declaration is invalid: oldest supported revision "
            f"{oldest.alembic_head} (v{oldest.version}) is not in this image's migration "
            "history; nothing was changed"
        )
    supported = {rev.revision for rev in scripts.iterate_revisions(head, oldest.alembic_head)} | {
        oldest.alembic_head
    }
    return all_ancestors, supported


def _refuse_revision(
    current: tuple[str, ...],
    head: str,
    oldest: UpgradeFloor | None,
    all_ancestors: set[str],
) -> SchemaError:
    if len(current) > 1:
        revisions = ", ".join(current)
        return SchemaError(
            f"database has multiple revisions ({revisions}; image head is {head}); "
            "restore a verified backup into a new data folder or resolve the schema state "
            "before redeploying; nothing was changed"
        )
    if not current:
        return SchemaError(
            f"database has tables or objects without a schema revision (image head is {head}); "
            "restore a verified backup into a new data folder; nothing was changed"
        )
    rev = current[0]
    if rev in all_ancestors:
        if oldest is None:
            return SchemaError(
                f"database revision {rev} differs from image head {head} and this image "
                "declares no supported upgrade floor; deploy the matching release or restore "
                "a verified backup into a new data folder; nothing was changed"
            )
        return SchemaError(
            f"database revision {rev} is older than the oldest release this image upgrades "
            f"from (v{oldest.version}, revision {oldest.alembic_head}; image head is {head}); "
            f"bring it to v{oldest.version} first with the upgrade steps of the installation "
            "guide, then update to this release; nothing was changed"
        )
    rev_num = _revision_number(rev)
    if oldest is not None:
        oldest_num = _revision_number(oldest.alembic_head)
        if rev_num is not None and oldest_num is not None and rev_num < oldest_num:
            return SchemaError(
                f"database revision {rev} is not in this image's migration history and "
                f"appears older than v{oldest.version} (oldest supported revision "
                f"{oldest.alembic_head}; image head is {head}); bring it to "
                f"v{oldest.version} first with the upgrade steps of the installation guide, "
                "then update to this release; nothing was changed"
            )
    head_num = _revision_number(head)
    if rev_num is not None and head_num is not None and rev_num > head_num:
        return SchemaError(
            f"database revision {rev} is not known to this image (image head is {head}); "
            "the database probably comes from a newer release; deploy that newer release, "
            "or restore a backup taken before upgrading into a new data folder; "
            "nothing was changed"
        )
    return SchemaError(
        f"database revision {rev} is not known to this image (image head is {head}); "
        "the database probably comes from a newer or different release; deploy the matching "
        "release, or restore a verified backup into a new data folder; nothing was changed"
    )


def owner_from_environment(environ: Mapping[str, str]) -> tuple[str, str] | None:
    """Validate the one-time owner variables before anything changes; never echo the password."""
    login = environ.get("FLORABASE_OWNER_LOGIN", "")
    password = environ.get("FLORABASE_OWNER_PASSWORD", "")
    if not login and not password:
        return None
    if not login or not password:
        raise SchemaError(
            "set both FLORABASE_OWNER_LOGIN and FLORABASE_OWNER_PASSWORD, or neither; "
            "nothing was changed"
        )
    try:
        return normalize_login_name(login), validate_password(password)
    except ValueError as error:
        raise SchemaError(f"first owner refused before any change: {error}") from None


def cluster_identity(connection: Connection) -> dict[str, str]:
    major = int(connection.scalar(text("SHOW server_version_num"))) // 10_000
    system = connection.scalar(text("SELECT system_identifier FROM pg_control_system()"))
    return {"FLORABASE_PG_MAJOR": str(major), "FLORABASE_PG_SYSTEM_ID": str(system)}


def converted_from_setting(connection: Connection) -> str | None:
    value = connection.scalar(text("SELECT current_setting('florabase.converted_from', true)"))
    return str(value) if value else None


def read_marker(state_dir: Path) -> dict[str, str] | None:
    path = state_dir / MARKER_NAME
    if path.is_symlink():
        raise SchemaError("the installation marker is malformed; nothing was changed")
    if not path.exists():
        return None
    if not path.is_file():
        raise SchemaError("the installation marker is malformed; nothing was changed")
    values: dict[str, str] = {}
    for line in path.read_text().splitlines():
        key, separator, value = line.partition("=")
        if not separator or key in values or not re.fullmatch(r"[0-9a-f]+", value):
            raise SchemaError("the installation marker is malformed; nothing was changed")
        values[key] = value
    if set(values) != set(MARKER_KEYS):
        raise SchemaError("the installation marker is malformed; nothing was changed")
    return values


def sync_directory(directory: Path) -> None:
    descriptor = os.open(directory, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def write_marker(state_dir: Path, identity: dict[str, str]) -> None:
    """Atomically create the installation marker once its cluster and schema both exist.

    A concurrent first deployment may have created it first; it must then describe this cluster.
    """
    values = {"FLORABASE_INSTALLATION_ID": uuid.uuid4().hex, **identity}
    temporary = state_dir / f".{MARKER_NAME}.{values['FLORABASE_INSTALLATION_ID']}.tmp"
    with temporary.open("w") as marker:
        marker.write("".join(f"{key}={values[key]}\n" for key in MARKER_KEYS))
        marker.flush()
        os.fsync(marker.fileno())
    try:
        os.link(temporary, state_dir / MARKER_NAME)  # Exclusive: never replaces a marker.
    except FileExistsError:
        existing = read_marker(state_dir)
        if existing is None or {key: existing[key] for key in identity} != identity:
            raise SchemaError(
                "another installation marker appeared for a different PostgreSQL cluster"
            ) from None
    finally:
        temporary.unlink()
    sync_directory(state_dir)


def _write_marker_file_atomic(state_dir: Path, filename: str, values: Mapping[str, str]) -> None:
    temporary = state_dir / f".{filename}.{uuid.uuid4().hex}.tmp"
    try:
        with temporary.open("w") as handle:
            handle.write("".join(f"{key}={values[key]}\n" for key in MARKER_KEYS))
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, state_dir / filename)
        sync_directory(state_dir)
    except Exception:
        temporary.unlink(missing_ok=True)
        raise


def replace_converted_marker(
    state_dir: Path,
    previous_marker: Mapping[str, str],
    updated_marker: Mapping[str, str],
) -> None:
    """Save the PG 18 marker as installation.env.pg18, then atomically replace installation.env."""
    _write_marker_file_atomic(state_dir, MARKER_PG18_BACKUP_NAME, previous_marker)
    if (
        TEST_FAULT_SENTINEL.is_file()
        and os.environ.get("FLORABASE_UPGRADE_TEST_FAULT") == "kill-between-marker-writes"
    ):
        os.kill(os.getpid(), signal.SIGKILL)
    _write_marker_file_atomic(state_dir, MARKER_NAME, updated_marker)


def reject_placeholder_config(environ: Mapping[str, str]) -> None:
    """Refuse compose.yaml placeholder password or origin before touching disk or PostgreSQL."""
    if (
        environ.get("FLORABASE_DB_PASSWORD") == PLACEHOLDER_DB_PASSWORD
        or environ.get("PGPASSWORD") == PLACEHOLDER_DB_PASSWORD
    ):
        raise SchemaError(
            "FLORABASE_DB_PASSWORD is still the placeholder 'change-me'; "
            "set a strong password (see docs/operate/installation.md)"
        )
    origin = environ.get("FLORABASE_CANONICAL_ORIGIN", "").strip().rstrip("/")
    if origin == PLACEHOLDER_CANONICAL_ORIGIN:
        raise SchemaError(
            "FLORABASE_CANONICAL_ORIGIN is still the placeholder "
            f"{PLACEHOLDER_CANONICAL_ORIGIN!r}; "
            "set your real HTTPS origin (see docs/operate/installation.md)"
        )


def _decode_mountinfo_field(value: str) -> str:
    return re.sub(r"\\([0-7]{3})", lambda match: chr(int(match.group(1), 8)), value)


def _parse_mountinfo_line(line: str) -> tuple[str, str, str, str, str] | None:
    """Return (major_minor, root, mount_point, fstype, source) or None if malformed."""
    left, separator, right = line.partition(" - ")
    if not separator:
        return None
    left_fields = left.split()
    right_fields = right.split()
    if len(left_fields) < 6 or len(right_fields) < 2:
        return None
    dev = left_fields[2]
    root = posixpath.normpath(_decode_mountinfo_field(left_fields[3]))
    mount_point = posixpath.normpath(_decode_mountinfo_field(left_fields[4]))
    fstype = _decode_mountinfo_field(right_fields[0])
    source = _decode_mountinfo_field(right_fields[1])
    if not root.startswith("/") or not mount_point.startswith("/"):
        return None
    return dev, root, mount_point, fstype, source


def _is_nested_path(child: str, parent: str) -> bool:
    if parent == "/":
        return child != "/"
    return child.startswith(parent + "/")


def check_mountinfo_nesting(
    data_dir: Path,
    backup_root: Path,
    mountinfo_path: Path = MOUNTINFO_PATH,
) -> None:
    """Detect identical or nested bind mounts via mountinfo; warn and continue if indeterminate."""
    try:
        text_content = mountinfo_path.read_text()
    except OSError:
        sys.stderr.write(
            "schema-guard: warning: could not read mountinfo to verify data/backup mount nesting; "
            "continuing\n"
        )
        return
    data_target = posixpath.normpath(str(data_dir))
    backup_target = posixpath.normpath(str(backup_root))
    mounts: dict[str, tuple[str, str, str, str]] = {}
    malformed = False
    for raw_line in text_content.splitlines():
        if not raw_line.strip():
            continue
        parsed = _parse_mountinfo_line(raw_line)
        if parsed is None:
            malformed = True
            continue
        dev, root, mount_point, fstype, source = parsed
        if mount_point in (data_target, backup_target):
            mounts[mount_point] = (dev, root, fstype, source)
    if data_target not in mounts or backup_target not in mounts:
        reason = "malformed mountinfo" if malformed else "data/backup mount entries not found"
        sys.stderr.write(
            f"schema-guard: warning: mount nesting check indeterminate ({reason}); continuing\n"
        )
        return
    data_dev, data_root, data_fs, data_src = mounts[data_target]
    backup_dev, backup_root_path, backup_fs, backup_src = mounts[backup_target]
    same_fs = data_dev == backup_dev or (
        data_fs == "btrfs" and backup_fs == "btrfs" and bool(data_src) and data_src == backup_src
    )
    if not same_fs:
        return
    if data_root == backup_root_path:
        raise SchemaError("the data and backup folders are the same")
    if _is_nested_path(data_root, backup_root_path):
        raise SchemaError("the data folder is inside the backup folder")
    if _is_nested_path(backup_root_path, data_root):
        raise SchemaError("the backup folder is inside the data folder")


def validate_host_paths(
    data_dir: Path | None,
    backup_root: Path | None,
    *,
    mountinfo_path: Path = MOUNTINFO_PATH,
) -> None:
    """Refuse identical or nested data and backup folders before any migration."""
    if data_dir is not None and backup_root is not None:
        try:
            data_stat = os.stat(data_dir)
            backup_stat = os.stat(backup_root)
        except OSError:
            return
        if (data_stat.st_dev, data_stat.st_ino) == (backup_stat.st_dev, backup_stat.st_ino):
            raise SchemaError("the data and backup folders are the same")
        check_mountinfo_nesting(data_dir, backup_root, mountinfo_path=mountinfo_path)


def _require_writable_dir(path: Path, label: str, *, require_private_owner: bool = False) -> None:
    if path.is_symlink() or not path.is_dir() or not os.access(path, os.R_OK | os.W_OK | os.X_OK):
        raise SchemaError(
            f"{label} {path} is missing or not writable; "
            "run the folder setup commands in docs/operate/installation.md"
        )
    if require_private_owner:
        info = path.stat()
        if info.st_uid != os.geteuid() or (stat.S_IMODE(info.st_mode) & 0o077) != 0:
            raise SchemaError(
                f"{label} {path} has unsafe owner or mode; "
                "run the folder setup commands in docs/operate/installation.md"
            )


def check_upgrade_failed(state_dir: Path) -> None:
    """Refuse restarts after a failed upgrade so no repeated dumps or retries occur."""
    path = state_dir / UPGRADE_FAILED_NAME
    if not path.exists() and not path.is_symlink():
        return
    values: dict[str, str] = {}
    if not path.is_symlink() and path.is_file():
        try:
            for line in path.read_text().splitlines():
                key, separator, value = line.partition("=")
                if separator and key:
                    values[key] = value
        except OSError:
            pass
    source = values.get("FLORABASE_UPGRADE_FROM", "unknown")
    target = values.get("FLORABASE_UPGRADE_TO", "unknown")
    dump_name = values.get("FLORABASE_UPGRADE_DUMP", "unknown")
    raise SchemaError(
        f"previous upgrade from {source} to {target} failed (pre-upgrade backup: {dump_name}); "
        f"resolve the cause and remove state/{UPGRADE_FAILED_NAME} before redeploying"
    )


def write_upgrade_failed(
    state_dir: Path, previous: str, head: str, dump_name: str, detail: str
) -> None:
    payload = (
        f"FLORABASE_UPGRADE_FROM={previous}\n"
        f"FLORABASE_UPGRADE_TO={head}\n"
        f"FLORABASE_UPGRADE_DUMP={dump_name}\n"
        f"FLORABASE_UPGRADE_ERROR={detail}\n"
    )
    temporary = state_dir / f".{UPGRADE_FAILED_NAME}.{uuid.uuid4().hex}.tmp"
    try:
        with temporary.open("w") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, state_dir / UPGRADE_FAILED_NAME)
        sync_directory(state_dir)
    except OSError:
        temporary.unlink(missing_ok=True)
        sys.stderr.write(f"schema-guard: warning: could not write state/{UPGRADE_FAILED_NAME}\n")


def _error_summary(error: Exception) -> str:
    sqlstate = getattr(error.orig, "sqlstate", None) if isinstance(error, DBAPIError) else None
    return f"{type(error).__name__}, SQLSTATE {sqlstate}" if sqlstate else type(error).__name__


def wait_for_database(*, timeout_seconds: float = 60.0, interval_seconds: float = 1.0) -> None:
    """Wait for PostgreSQL to accept connections with a bounded pg_isready retry loop."""
    url = make_url(get_settings().database_url)
    probe = [
        "pg_isready",
        f"--host={url.host or 'localhost'}",
        f"--port={url.port or 5432}",
        f"--username={url.username or ''}",
        f"--dbname={url.database or ''}",
    ]
    deadline = time.monotonic() + timeout_seconds
    while True:
        result = subprocess.run(probe, check=False, capture_output=True)
        if result.returncode == 0:
            return
        if time.monotonic() >= deadline:
            raise SchemaError("database is not ready; check db logs and configuration")
        time.sleep(min(interval_seconds, max(0.0, deadline - time.monotonic())))


def dump_database(backup_dir: Path, name: str) -> Path:
    """Write and verify a custom-format dump; any failure refuses the upgrade."""
    if not backup_dir.is_dir() or not os.access(backup_dir, os.W_OK | os.X_OK):
        raise SchemaError(
            f"backup directory {backup_dir} is missing or not writable; nothing was migrated"
        )
    url = make_url(get_settings().database_url)
    environment = dict(os.environ)
    environment.pop("FLORABASE_OWNER_LOGIN", None)
    environment.pop("FLORABASE_OWNER_PASSWORD", None)
    if url.password:
        environment["PGPASSWORD"] = str(url.password)
    elif not environment.get("PGPASSWORD") and environment.get("FLORABASE_DB_PASSWORD"):
        environment["PGPASSWORD"] = environment["FLORABASE_DB_PASSWORD"]
    connection = [
        f"--host={url.host or 'localhost'}",
        f"--port={url.port or 5432}",
        f"--username={url.username or ''}",
        f"--dbname={url.database or ''}",
    ]
    partial, target = backup_dir / f".{name}.partial", backup_dir / name
    try:
        subprocess.run(
            ["pg_dump", "--format=custom", f"--file={partial}", *connection],
            check=True,
            env=environment,
        )
        listing = subprocess.run(
            ["pg_restore", "--list", str(partial)], check=True, capture_output=True, text=True
        ).stdout
        if not any(line and not line.startswith(";") for line in listing.splitlines()):
            raise SchemaError("the pre-upgrade backup has an empty table of contents")
        os.replace(partial, target)
        sync_directory(backup_dir)
    except (OSError, subprocess.CalledProcessError, SchemaError) as error:
        partial.unlink(missing_ok=True)
        detail = str(error) if isinstance(error, SchemaError) else type(error).__name__
        raise SchemaError(f"pre-upgrade backup failed ({detail}); nothing was migrated") from None
    return target


def deploy(
    config: Config,
    scripts: ScriptDirectory,
    head: str,
    oldest: UpgradeFloor | None,
    *,
    state_dir: Path = STATE_DIR,
    backup_dir: Path = BACKUP_DIR,
    media_dir: Path | None = None,
    data_dir: Path | None = None,
    backup_root: Path | None = None,
    mountinfo_path: Path = MOUNTINFO_PATH,
    strict_backup_permissions: bool = False,
    dump: Dump = dump_database,
) -> None:
    """Initialize, keep, or back up and upgrade the schema; refuse anything else (ADR 0008/0009)."""
    validate_host_paths(data_dir, backup_root, mountinfo_path=mountinfo_path)
    _require_writable_dir(state_dir, "state directory")
    check_upgrade_failed(state_dir)
    marker = read_marker(state_dir)
    pending = (state_dir / PENDING_NAME).exists()
    if media_dir is not None:
        _require_writable_dir(media_dir, "media directory")
        if marker is None and not pending and any(media_dir.iterdir()):
            raise SchemaError(
                f"{media_dir} is not empty and there is no installation marker; "
                "use an empty data folder"
            )
    _require_writable_dir(
        backup_dir, "backup directory", require_private_owner=strict_backup_permissions
    )
    all_ancestors, supported = _supported_revisions(scripts, head, oldest)
    upgrading_from: str | None = None
    upgrading_dump: str | None = None
    converted_marker: dict[str, str] | None = None
    try:
        with get_readiness_engine().begin() as connection:
            connection.execute(text("SET LOCAL statement_timeout = 0"))
            connection.execute(text("SET LOCAL lock_timeout = '10s'"))
            connection.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": SCHEMA_LOCK})
            identity = cluster_identity(connection)
            if marker is not None and {key: marker[key] for key in identity} != identity:
                converted_from = converted_from_setting(connection)
                expected_origin = f"18:{marker['FLORABASE_PG_SYSTEM_ID']}"
                if (
                    marker["FLORABASE_PG_MAJOR"] == "18"
                    and identity["FLORABASE_PG_MAJOR"] == "19"
                    and converted_from == expected_origin
                ):
                    converted_marker = {
                        "FLORABASE_INSTALLATION_ID": marker["FLORABASE_INSTALLATION_ID"],
                        **identity,
                    }
                else:
                    raise SchemaError(
                        "the installation marker does not match this PostgreSQL cluster; "
                        "nothing was changed"
                    )
            current = current_heads(connection)
            empty = not current and not connection.scalar(USER_OBJECTS)
            if marker is not None and empty:
                raise SchemaError(
                    "the installation marker exists but the database is empty; restore it instead "
                    "of initializing a new one"
                )
            if marker is None and not empty and not (pending and current == (head,)):
                raise SchemaError(
                    "the database has data but no installation marker; restore into a new data "
                    "directory instead"
                )
            upgrade = len(current) == 1 and current[0] != head and current[0] in supported
            if not empty and current != (head,) and not upgrade:
                raise _refuse_revision(current, head, oldest, all_ancestors)
            if upgrade:
                upgrading_from = current[0]
                stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
                dump_path = dump(backup_dir, f"florabase-{upgrading_from}-to-{head}-{stamp}.dump")
                sys.stdout.write(f"schema-guard: pre-upgrade backup verified: {dump_path.name}\n")
                upgrading_dump = dump_path.name
            if empty and marker is None and not pending:
                (state_dir / PENDING_NAME).touch(exist_ok=True)
                sync_directory(state_dir)
            if empty or upgrade:
                config.attributes["connection"] = connection
                command.upgrade(config, head)
                if current_heads(connection) != (head,):
                    raise SchemaError(f"migration did not reach image head {head}")
    except Exception as error:
        if upgrading_dump is not None and upgrading_from is not None:
            write_upgrade_failed(
                state_dir, upgrading_from, head, upgrading_dump, _error_summary(error)
            )
        raise
    if marker is None:
        write_marker(state_dir, identity)
        (state_dir / PENDING_NAME).unlink(missing_ok=True)
    elif converted_marker is not None:
        replace_converted_marker(state_dir, marker, converted_marker)
        sys.stdout.write(
            "schema-guard: updated installation marker from PostgreSQL 18 to 19 "
            f"(saved previous marker as state/{MARKER_PG18_BACKUP_NAME})\n"
        )
    if media_dir is not None:
        cleanup_legacy_tile_cache(media_dir)


def create_first_owner(owner: tuple[str, str] | None) -> None:
    """Create the owner once, only while no user exists (ADR 0005 single-owner lock)."""
    if owner is None:
        return
    with Session(get_engine()) as database, database.begin():
        lock_bootstrap(database)
        if database.scalar(select(User.id).limit(1)) is not None:
            sys.stdout.write(
                "schema-guard: users already exist; FLORABASE_OWNER_LOGIN and "
                "FLORABASE_OWNER_PASSWORD were ignored and can be removed\n"
            )
            return
        bootstrap_owner(database, *owner)
    sys.stdout.write(
        f"schema-guard: first owner {owner[0]} created; remove FLORABASE_OWNER_PASSWORD from "
        "the stack environment and change the password at first sign-in\n"
    )


def uvicorn_workers_from_environment(environ: Mapping[str, str]) -> int:
    raw = environ.get("FLORABASE_WORKERS", "").strip()
    if not raw:
        return 1
    try:
        workers = int(raw)
    except ValueError:
        raise SchemaError("FLORABASE_WORKERS must be an integer between 1 and 8") from None
    if workers < 1 or workers > 8:
        raise SchemaError("FLORABASE_WORKERS must be an integer between 1 and 8")
    return workers


def demo_readonly_from_environment(environ: Mapping[str, str]) -> bool:
    raw = environ.get("FLORABASE_DEMO_READONLY", "").strip().lower()
    if not raw or raw in {"0", "false", "no", "off"}:
        return False
    if raw in {"1", "true", "yes", "on"}:
        return True
    raise SchemaError("FLORABASE_DEMO_READONLY must be a boolean value")


def demo_storage_root_from_environment(environ: Mapping[str, str]) -> Path:
    raw = environ.get("FLORABASE_ATTACHMENT_STORAGE_ROOT", "").strip()
    return Path(raw) if raw else MEDIA_DIR


def _format_validation_errors(error: ValidationError) -> list[str]:
    """Format Pydantic settings errors by env var name without input, ctx or url."""
    formatted: list[str] = []
    for item in error.errors(include_url=False, include_context=False, include_input=False):
        loc = item["loc"]
        msg = item["msg"]
        if loc:
            name = "FLORABASE_" + "_".join(str(part) for part in loc).upper()
            formatted.append(f"{name}: {msg}")
        else:
            formatted.append(msg)
    return formatted


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    actions.add_parser("serve")
    actions.add_parser("deploy")
    actions.add_parser("wait-db")
    actions.add_parser("init")
    upgrade = actions.add_parser("upgrade")
    upgrade.add_argument("previous_head")
    args = parser.parse_args()
    workers = 1
    demo_readonly = False
    try:
        if args.action == "wait-db":
            print_startup_banner(os.environ)
            reject_placeholder_config(os.environ)
            wait_for_database()
            return 0
        config, scripts, head = image_schema()
        if args.action == "serve":
            reject_placeholder_config(os.environ)
            workers = uvicorn_workers_from_environment(os.environ)
            demo_readonly = demo_readonly_from_environment(os.environ)
            if demo_readonly:
                try:
                    verify_demo_marker(demo_storage_root_from_environment(os.environ))
                except DemoMarkerError as error:
                    raise SchemaError(str(error)) from None
            with get_readiness_engine().connect() as connection:
                require_image_head(connection, head)
        elif args.action == "deploy":
            reject_placeholder_config(os.environ)
            owner = owner_from_environment(os.environ)
            deploy(
                config,
                scripts,
                head,
                oldest_supported_release(),
                media_dir=MEDIA_DIR,
                data_dir=DATA_DIR,
                backup_root=BACKUP_ROOT,
                strict_backup_permissions=True,
            )
            create_first_owner(owner)
        else:
            previous = args.previous_head if args.action == "upgrade" else None
            maintain(config, scripts, head, previous)
    except SchemaError as error:
        sys.stderr.write(f"schema-guard: {error}\n")
        return 1
    except ValidationError as error:
        sys.stderr.write(f"schema-guard: {args.action} failed: invalid configuration\n")
        for detail in _format_validation_errors(error):
            sys.stderr.write(f"schema-guard:   {detail}\n")
        return 1
    except Exception as error:
        # Settings and driver exceptions can include submitted credentials.
        sqlstate = getattr(error.orig, "sqlstate", None) if isinstance(error, DBAPIError) else None
        detail = f", SQLSTATE {sqlstate}" if sqlstate else ""
        sys.stderr.write(
            f"schema-guard: {args.action} failed ({type(error).__name__}{detail}); "
            "check database connectivity, configuration and migration prerequisites\n"
        )
        return 1
    if args.action == "serve":
        if demo_readonly:
            sys.stderr.write(f"{DEMO_STARTUP_WARNING}\n")
            sys.stderr.flush()
        command = [
            "uvicorn",
            "florabase.main:app",
            "--host",
            "0.0.0.0",
            "--port",
            "8000",
            "--no-server-header",
            "--no-proxy-headers",
        ]
        if workers > 1:
            command.extend(["--workers", str(workers)])
        os.execvp("uvicorn", command)
    sys.stdout.write(f"schema-guard: database at image head {head}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
