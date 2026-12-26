#!/usr/bin/env python3
"""Guarded DEV PostgreSQL 18 -> 19 volume upgrade reusing the production conversion script."""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(ROOT / "scripts"))

import compose_stacks  # noqa: E402
from workflow_environment import DEV_PROJECT, Environment, Repository, WorkflowError  # noqa: E402


def _run(
    cmd: list[str],
    *,
    env: dict[str, str] | None = None,
    capture: bool = False,
    check: bool = True,
) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(
        cmd,
        env=env,
        capture_output=capture,
        text=True,
        check=False,
    )
    if check and proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "").strip()
        raise WorkflowError(f"command failed ({proc.returncode}): {' '.join(cmd)}\n{detail}")
    return proc


def _load_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        values[key] = value
    return values


def _volume_exists(name: str) -> bool:
    return (
        subprocess.run(
            ["docker", "volume", "inspect", name],
            capture_output=True,
            text=True,
            check=False,
        ).returncode
        == 0
    )


def _read_pg18_system_id(converter_image: str, pg_volume: str) -> str:
    probe = _run(
        [
            "docker",
            "run",
            "--rm",
            "--entrypoint",
            "/bin/sh",
            "-v",
            f"{pg_volume}:/pgdata:ro",
            converter_image,
            "-ec",
            (
                'if [ -f /pgdata/19/docker/PG_VERSION ]; then echo "ALREADY_19"; exit 0; fi; '
                'if [ ! -f /pgdata/18/docker/PG_VERSION ]; then echo "NO_18"; exit 0; fi; '
                'ver="$(tr -d "[:space:]" < /pgdata/18/docker/PG_VERSION)"; '
                'if [ "$ver" != "18" ]; then echo "BAD_VERSION:$ver"; exit 0; fi; '
                'sys="$(/opt/postgresql-18/bin/pg_controldata /pgdata/18/docker 2>/dev/null '
                '| sed -n "s/^Database system identifier: *//p" | head -n 1)"; '
                'echo "SYSTEM_ID:$sys"'
            ),
        ],
        capture=True,
    ).stdout.strip()
    if probe == "ALREADY_19":
        raise WorkflowError(
            f"volume '{pg_volume}' already contains a PostgreSQL 19 cluster (/19/docker); nothing to upgrade"
        )
    if probe == "NO_18":
        raise WorkflowError(
            f"volume '{pg_volume}' does not contain a PostgreSQL 18 cluster (/18/docker)"
        )
    if probe.startswith("BAD_VERSION:"):
        raise WorkflowError(f"unexpected PG_VERSION in '{pg_volume}/18/docker': {probe}")
    if not probe.startswith("SYSTEM_ID:") or not probe.removeprefix("SYSTEM_ID:").isdigit():
        raise WorkflowError(f"could not read PostgreSQL 18 system identifier from '{pg_volume}': {probe}")
    return probe.removeprefix("SYSTEM_ID:")


def _write_private(target: Path, source: Path) -> None:
    """Copy a backup file so that only the operator can read it, like the other DEV backups."""
    descriptor = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "wb") as handle, source.open("rb") as original:
        shutil.copyfileobj(original, handle)
        handle.flush()
        os.fsync(handle.fileno())


def _take_dev_backup(
    *,
    converter_image: str,
    pg_volume: str,
    attachments_volume: str,
    backup_dir: Path,
    pg_env: dict[str, str],
) -> tuple[Path, Path | None]:
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    db_dest = backup_dir / f"florabase-dev-pg18-{stamp}.dump"
    att_dest = backup_dir / f"florabase-dev-pg18-{stamp}.attachments.tar"
    db_part = backup_dir / f".{db_dest.name}.partial.{os.getpid()}"
    att_part = backup_dir / f".{att_dest.name}.partial.{os.getpid()}"

    child_env = os.environ.copy()
    child_env.update(pg_env)
    with tempfile.TemporaryDirectory(prefix="florabase-dev-pg18-backup-") as tmp:
        # The outer folder stays 0700; only the inner one is writable by the container user.
        tmp_path = Path(tmp) / "out"
        tmp_path.mkdir()
        tmp_path.chmod(0o777)
        # Start temporary read-only PG 18 over a private socket and take a verified custom dump.
        dump_script = (
            "set -euo pipefail; "
            'sock="$(mktemp -d /tmp/dev-bak-sock.XXXXXX)"; chmod 0700 "$sock"; '
            'hba="$sock/pg_hba.conf"; printf "local all all scram-sha-256\\n" > "$hba"; chmod 0600 "$hba"; '
            'log="$sock/pg18.log"; '
            'cleanup() { /opt/postgresql-18/bin/pg_ctl -D /pgdata/18/docker -t 600 -m fast -w stop >/dev/null 2>&1 || true; rm -rf "$sock"; }; '
            "trap cleanup EXIT; "
            '/opt/postgresql-18/bin/pg_ctl -D /pgdata/18/docker -l "$log" -t 600 '
            '-o "-c listen_addresses= -c unix_socket_directories=$sock -c hba_file=$hba -c default_transaction_read_only=on -c jit=off" '
            "-w start >/dev/null; "
            'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump --host="$sock" --username="$POSTGRES_USER" '
            '--dbname="$POSTGRES_DB" --format=custom --no-owner --no-privileges --file=/backup/db.dump; '
            "pg_restore --list /backup/db.dump >/dev/null"
        )
        _run(
            [
                "docker",
                "run",
                "--rm",
                "--entrypoint",
                "/usr/bin/env",
                "-e",
                "POSTGRES_DB",
                "-e",
                "POSTGRES_USER",
                "-e",
                "POSTGRES_PASSWORD",
                "-v",
                f"{pg_volume}:/pgdata",
                "-v",
                f"{tmp_path}:/backup",
                converter_image,
                "bash",
                "-c",
                dump_script,
            ],
            env=child_env,
        )
        raw_dump = tmp_path / "db.dump"
        if not raw_dump.is_file() or raw_dump.stat().st_size == 0:
            raise WorkflowError("DEV pre-upgrade database backup is missing or empty")
        _write_private(db_part, raw_dump)
        db_part.replace(db_dest)

    archived_attachments: Path | None = None
    if _volume_exists(attachments_volume):
        with tempfile.TemporaryDirectory(prefix="florabase-dev-att-backup-") as tmp:
            tmp_path = Path(tmp) / "out"
            tmp_path.mkdir()
            tmp_path.chmod(0o777)
            _run(
                [
                    "docker",
                    "run",
                    "--rm",
                    "--user",
                    "0:0",
                    "--entrypoint",
                    "/bin/sh",
                    "-v",
                    f"{attachments_volume}:/attachments:ro",
                    "-v",
                    f"{tmp_path}:/backup",
                    converter_image,
                    "-ec",
                    "tar -cf /backup/attachments.tar -C /attachments . && tar -tf /backup/attachments.tar >/dev/null",
                ]
            )
            raw_att = tmp_path / "attachments.tar"
            if not raw_att.is_file() or raw_att.stat().st_size == 0:
                raise WorkflowError("DEV pre-upgrade attachments backup is missing or empty")
            _write_private(att_part, raw_att)
            att_part.replace(att_dest)
            archived_attachments = att_dest

    return db_dest, archived_attachments


def _stop_project_containers(project: str) -> None:
    ids = _run(
        ["docker", "ps", "-q", "--filter", f"label=com.docker.compose.project={project}"],
        capture=True,
    ).stdout.splitlines()
    if ids:
        _run(["docker", "stop", *ids])


def upgrade_dev_postgres(
    *,
    repo_root: Path,
    project: str,
    env_file: Path,
    backup_dir: Path,
    converter_image: str | None = None,
) -> tuple[Path, Path | None, str]:
    pg_volume = f"{project}_postgres_data"
    att_volume = f"{project}_attachment_data"
    if not _volume_exists(pg_volume):
        raise WorkflowError(f"PostgreSQL volume '{pg_volume}' does not exist")

    env_values = _load_env_file(env_file)
    pg_env = {
        "POSTGRES_DB": env_values.get("POSTGRES_DB") or os.environ.get("POSTGRES_DB", ""),
        "POSTGRES_USER": env_values.get("POSTGRES_USER") or os.environ.get("POSTGRES_USER", ""),
        "POSTGRES_PASSWORD": env_values.get("POSTGRES_PASSWORD")
        or os.environ.get("POSTGRES_PASSWORD", ""),
    }
    missing = [k for k, v in pg_env.items() if not v]
    if missing:
        raise WorkflowError(f"missing required PostgreSQL environment variables in {env_file}: {', '.join(missing)}")

    built_temp_image: str | None = None
    image = converter_image
    if image is None:
        built_temp_image = f"florabase-dev-pg-converter:tmp-{os.getpid()}"
        print("Building local PostgreSQL 18 -> 19 converter image from postgres/Dockerfile...", flush=True)
        _run(["docker", "build", "-q", "-t", built_temp_image, str(repo_root / "postgres")])
        image = built_temp_image

    try:
        _stop_project_containers(project)
        system_id = _read_pg18_system_id(image, pg_volume)
        print(f"Verified PostgreSQL 18 volume '{pg_volume}' (system identifier {system_id}).", flush=True)

        print(f"Taking verified pre-upgrade backup into {backup_dir}...", flush=True)
        db_backup, att_backup = _take_dev_backup(
            converter_image=image,
            pg_volume=pg_volume,
            attachments_volume=att_volume,
            backup_dir=backup_dir,
            pg_env=pg_env,
        )
        print(f"Backup verified: {db_backup}", flush=True)
        if att_backup is not None:
            print(f"Attachments backup verified: {att_backup}", flush=True)

        print("Running florabase-postgres-upgrade-18-to-19 against the DEV volume...", flush=True)
        child_env = os.environ.copy()
        child_env.update(pg_env)
        # Mount the DEV volume at /var/lib/postgresql/postgres so 18/docker, 19/docker,
        # and upgrade-18-to-19/ live directly in the volume root with full identity checks.
        _run(
            [
                "docker",
                "run",
                "--rm",
                "--entrypoint",
                "florabase-postgres-upgrade-18-to-19",
                "-e",
                "POSTGRES_DB",
                "-e",
                "POSTGRES_USER",
                "-e",
                "POSTGRES_PASSWORD",
                "-v",
                f"{pg_volume}:/var/lib/postgresql/postgres",
                image,
                "/var/lib/postgresql",
                system_id,
            ],
            env=child_env,
        )

        # Confirm PostgreSQL 19 cluster is present at /19/docker (matching official PostgreSQL 19 PGDATA).
        ver19 = _run(
            [
                "docker",
                "run",
                "--rm",
                "--entrypoint",
                "/bin/sh",
                "-v",
                f"{pg_volume}:/pgdata:ro",
                image,
                "-ec",
                'tr -d "[:space:]" < /pgdata/19/docker/PG_VERSION',
            ],
            capture=True,
        ).stdout.strip()
        expected_major = str(compose_stacks.dev_postgres_major(repo_root))
        if ver19 != expected_major:
            raise WorkflowError(
                f"expected PostgreSQL {expected_major} in '{pg_volume}/19/docker', found '{ver19}'"
            )
        return db_backup, att_backup, system_id
    finally:
        if built_temp_image is not None:
            subprocess.run(["docker", "rmi", "-f", built_temp_image], capture_output=True, check=False)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--disposable-project",
        default="",
        help="Run against a disposable Compose project (for automated smoke tests only).",
    )
    parser.add_argument("--env-file", default="", help="Override .env file path (disposable mode only).")
    parser.add_argument("--backup-dir", default="", help="Override backup directory.")
    parser.add_argument("--converter-image", default="", help="Optional pre-built converter image.")
    args = parser.parse_args()

    repo = Repository(Path.cwd())
    if args.disposable_project:
        if args.disposable_project == DEV_PROJECT:
            raise WorkflowError("--disposable-project cannot target the real DEV project")
        project = args.disposable_project
        env_file = Path(args.env_file) if args.env_file else repo.source / ".env"
        backup_dir = Path(args.backup_dir) if args.backup_dir else Path(tempfile.gettempdir()) / f"{project}-backups"
    else:
        if repo.source != repo.primary:
            raise WorkflowError("`make dev-postgres-upgrade` must be run from the primary checkout on main")
        if os.environ.get("CONFIRM_DEV_POSTGRES_UPGRADE") != "1":
            raise WorkflowError(
                "Refusing to convert the persistent DEV PostgreSQL volume without explicit confirmation.\n"
                "Run: make dev-postgres-upgrade CONFIRM_DEV_POSTGRES_UPGRADE=1"
            )
        env = Environment(repo, "dev")
        env.validate(require_durable_dev=True)
        project = DEV_PROJECT
        env_file = repo.primary / ".env"
        backup_dir = Path(args.backup_dir) if args.backup_dir else repo.primary / os.environ.get("BACKUP_DIR", "backups")

    db_backup, _, _ = upgrade_dev_postgres(
        repo_root=repo.source,
        project=project,
        env_file=env_file,
        backup_dir=backup_dir,
        converter_image=args.converter_image or None,
    )
    print(
        f"DEV PostgreSQL 18 -> 19 upgrade complete (backup: {db_backup}). "
        "The old PostgreSQL 18 folder is preserved in the volume; run `make dev-up` to start DEV on PostgreSQL 19.",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except WorkflowError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc
