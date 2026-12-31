#!/usr/bin/env python3
"""Operate the persistent Showcase baseline on the exact primary DEV stack."""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import showcase_plan
from compose_stacks import dev_postgres_pgdata
from dev_golden_snapshot import (
    ARTIFACTS,
    LEDGER,
    Stage,
    checksums,
    command,
    isolated_stage,
    originals_identity,
    sha256,
)
from workflow_environment import (
    DEV_PROJECT,
    MEDIA_ROOT,
    Environment,
    Repository,
    WorkflowError,
    code_heads,
    dev_golden_pending,
    migration_graph,
)
from workflow_resources import ResourceError, docker, full_capacity, machine_lock

PG_MOUNT = "/var/lib/postgresql"
PGDATA = dev_postgres_pgdata(mount=PG_MOUNT)
TARGET = "florabase"
VOLUMES = ("postgres_data", "attachment_data", "frontend_node_modules")
PORTS = {"db": 5432, "backend": 8000, "frontend": 5173}
CONFIRMATIONS = {
    "init": "initialize-florabase-dev",
    "reset": "replace-florabase-dev",
    "recover": "recover-florabase-dev",
}
HELPER_LABEL = "io.florabase.dev-golden.operation"
PROJECT_LABEL = "com.docker.compose.project"
REQUIRED_SERVICES = {"db", "backend", "frontend", "dev-state-init"}
UPGRADE_DIR = f"{PG_MOUNT}/upgrade-18-to-19"
COMPLETION_RECORD = f"{UPGRADE_DIR}/completed.env"
SOURCE_DIR = "/".join((PG_MOUNT, "18", "docker"))
CONVERSION_FILE = "conversion.json"
CONVERSION_VERSION = 1
COMPLETION_KEYS = frozenset(
    {
        "OLD_MAJOR",
        "OLD_SYSTEM_ID",
        "OLD_CHECKPOINT",
        "NEW_MAJOR",
        "NEW_SYSTEM_ID",
        "DUMP_FILE",
        "CONVERTED_AT",
    }
)
PG_SETTINGS_QUERY = """
SELECT COALESCE(
    json_agg(
        json_build_object(
            'database', COALESCE(d.datname, ''),
            'role', COALESCE(r.rolname, ''),
            'config', s.setconfig
        )
    ),
    '[]'::json
)::text
FROM pg_db_role_setting s
LEFT JOIN pg_database d ON d.oid = s.setdatabase
LEFT JOIN pg_roles r ON r.oid = s.setrole
"""


def require(condition: Any, message: str) -> None:
    if not condition:
        raise WorkflowError(message)


def validate_system_id(value: Any, *, label: str) -> str:
    require(isinstance(value, str), f"{label} is malformed")
    assert isinstance(value, str)
    require(
        re.fullmatch(r"[1-9][0-9]{0,19}", value) is not None and int(value) <= 2**64 - 1,
        f"{label} is malformed",
    )
    return value


def parse_conversion_origin(value: Any, *, label: str = "DEV conversion provenance") -> str:
    require(isinstance(value, str), f"{label} must be 18:<system identifier>")
    assert isinstance(value, str)
    match = re.fullmatch(r"18:([1-9][0-9]{0,19})", value)
    require(
        match is not None and int(match.group(1)) <= 2**64 - 1,
        f"{label} must be 18:<system identifier>",
    )
    return value


def parse_completion_record(raw: bytes) -> dict[str, str]:
    try:
        text = raw.decode("ascii")
    except UnicodeDecodeError:
        raise WorkflowError("DEV PostgreSQL conversion record is malformed") from None
    require(
        text.endswith("\n") and "\r" not in text and "\x00" not in text,
        "DEV PostgreSQL conversion record is malformed",
    )
    values: dict[str, str] = {}
    for line in text[:-1].split("\n"):
        key, separator, value = line.partition("=")
        require(
            separator == "="
            and re.fullmatch(r"[A-Z_]+", key) is not None
            and key not in values
            and bool(value)
            and not any(ord(ch) < 32 or ch == "\x7f" for ch in value),
            "DEV PostgreSQL conversion record is malformed",
        )
        values[key] = value
    require(set(values) == COMPLETION_KEYS, "DEV PostgreSQL conversion record is malformed")
    require(
        values["OLD_MAJOR"] == "18" and values["NEW_MAJOR"] == "19",
        "DEV PostgreSQL conversion record is malformed",
    )
    validate_system_id(values["OLD_SYSTEM_ID"], label="Conversion record source cluster identifier")
    validate_system_id(values["NEW_SYSTEM_ID"], label="Conversion record target cluster identifier")
    require(
        values["OLD_SYSTEM_ID"] != values["NEW_SYSTEM_ID"],
        "DEV PostgreSQL conversion record is malformed",
    )
    require(
        re.fullmatch(r"[0-9A-F]{1,8}/[0-9A-F]{1,8}", values["OLD_CHECKPOINT"]) is not None,
        "DEV PostgreSQL conversion record is malformed",
    )
    dump = re.fullmatch(
        r"florabase-pg18-([0-9]{8}T[0-9]{6}Z)(?:-([0-9]+))?\.dump", values["DUMP_FILE"]
    )
    require(
        dump and dump[2] in (None, values["NEW_SYSTEM_ID"]),
        "DEV PostgreSQL conversion record is malformed",
    )
    assert dump is not None
    converted_at = values["CONVERTED_AT"]
    require(
        re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", converted_at)
        is not None,
        "DEV PostgreSQL conversion record is malformed",
    )
    try:
        stamp = datetime.strptime(dump[1], "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
        converted = datetime.fromisoformat(converted_at)
        require(stamp <= converted, "DEV PostgreSQL conversion record is malformed")
    except ValueError:
        raise WorkflowError("DEV PostgreSQL conversion record is malformed") from None
    return values


def unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        require(key not in result, "Duplicate key in DEV Golden JSON")
        result[key] = value
    return result


def read_metadata(path: Path) -> dict[str, Any]:
    require(not path.is_symlink() and path.is_file(), "Missing or untrusted DEV Golden metadata")
    try:
        value = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_object)
    except OSError, ValueError, RecursionError:
        raise WorkflowError("Malformed DEV Golden metadata") from None
    require(isinstance(value, dict), "Malformed DEV Golden metadata")
    assert isinstance(value, dict)
    return value


def validate_pg_settings(raw: str) -> str | None:
    try:
        rows: Any = json.loads(raw, object_pairs_hook=unique_object)
    except ValueError:
        raise WorkflowError("Could not inspect DEV PostgreSQL database settings") from None
    require(isinstance(rows, list), "DEV PostgreSQL database settings are malformed")
    if not rows:
        return None
    for row in rows:
        require(
            isinstance(row, dict)
            and set(row) == {"database", "role", "config"}
            and isinstance(row["database"], str)
            and isinstance(row["role"], str)
            and isinstance(row["config"], list)
            and all(isinstance(item, str) for item in row["config"]),
            "DEV PostgreSQL database settings are malformed",
        )
    require(
        all(row["role"] == "" for row in rows),
        "DEV database has role-level PostgreSQL setting overrides",
    )
    require(
        all(row["database"] == TARGET for row in rows),
        "DEV database has unexpected PostgreSQL settings on another database",
    )
    require(
        len(rows) == 1,
        "DEV database has unexpected or ambiguous database-level PostgreSQL settings",
    )
    config = rows[0]["config"]
    require(
        len(config) == 1,
        "DEV database has unexpected or ambiguous database-level PostgreSQL settings",
    )
    key, separator, value = config[0].partition("=")
    require(
        separator == "=" and key == "florabase.converted_from",
        "DEV database has unexpected database-level PostgreSQL settings",
    )
    return parse_conversion_origin(value, label="DEV conversion provenance setting")


def read_conversion_file(path: Path) -> str | None:
    payload = read_metadata(path)
    require(
        isinstance(payload, dict)
        and set(payload) == {"version", "converted_from"}
        and type(payload["version"]) is int
        and payload["version"] == CONVERSION_VERSION,
        "DEV Golden conversion metadata is malformed",
    )
    converted = payload["converted_from"]
    if converted is None:
        return None
    return parse_conversion_origin(converted, label="Saved DEV conversion provenance")


def recorded_snapshot_provenance(
    directory: Path, recorded: dict[str, Any]
) -> tuple[str | None, bool]:
    has_conversion = "conversion" in recorded
    has_checksum = "conversion_sha256" in recorded
    require(
        has_conversion == has_checksum,
        "DEV Golden backup manifest has incomplete conversion metadata",
    )
    conversion_path = directory / CONVERSION_FILE
    if not has_conversion:
        require(
            not conversion_path.exists() and not conversion_path.is_symlink(),
            "DEV Golden backup contains unbound conversion metadata",
        )
        return None, True
    conversion = recorded["conversion"]
    if conversion is not None:
        conversion = parse_conversion_origin(conversion, label="Recorded DEV conversion provenance")
    checksum = recorded["conversion_sha256"]
    require(
        isinstance(checksum, str) and re.fullmatch(r"[0-9a-f]{64}", checksum) is not None,
        "DEV Golden backup manifest has malformed conversion provenance checksum",
    )
    actual = read_conversion_file(conversion_path)
    require(
        actual == conversion and sha256(conversion_path) == checksum,
        "DEV Golden backup conversion metadata differs from its manifest",
    )
    return conversion, False


def settings(container: dict[str, Any]) -> dict[str, str]:
    return dict(item.split("=", 1) for item in container["Config"]["Env"])


def inspect(*args: str) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = json.loads(docker(*args))
    return result


def _validate_bind_path(raw: str, *, label: str, directory: bool) -> Path:
    require(
        not any(ord(ch) < 32 or ch == ":" for ch in raw),
        f"{label} must not contain colons or control characters",
    )
    path = Path(raw)
    require(
        path.is_absolute() and not path.is_symlink(),
        f"{label} must be an absolute non-symlink path",
    )
    if directory:
        require(
            path.is_dir(), f"{label} must be the absolute path of an existing photo pack directory"
        )
    else:
        require(
            path.is_file(), f"{label} must be the absolute path of an existing GBIF pack JSON file"
        )
    resolved = path.resolve(strict=True)
    require(
        not any(ord(ch) < 32 or ch == ":" for ch in str(resolved)),
        f"{label} resolved path must not contain colons or control characters",
    )
    return resolved


def optional_inputs(action: str) -> tuple[Path | None, Path | None]:
    """Validate optional host photo pack and GBIF grid pack paths before touching Docker."""
    photos_raw = os.environ.get("PHOTOS", "").strip()
    gbif_raw = os.environ.get("GBIF_PACK", "").strip()
    if action not in {"init", "reset"}:
        require(
            not photos_raw and not gbif_raw,
            "PHOTOS and GBIF_PACK are supported only for dev-golden-init and dev-golden-reset",
        )
        return None, None
    photos = _validate_bind_path(photos_raw, label="PHOTOS", directory=True) if photos_raw else None
    gbif_pack = (
        _validate_bind_path(gbif_raw, label="GBIF_PACK", directory=False) if gbif_raw else None
    )
    return photos, gbif_pack


def local_docker() -> None:
    host = os.environ.get("DOCKER_HOST") if not os.environ.get("DOCKER_CONTEXT") else None
    if host is None:
        host = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
    require(
        host == "unix:///var/run/docker.sock",
        "DEV Golden requires the workstation Docker socket",
    )


def atomic_json(path: Path, value: dict[str, Any]) -> None:
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        stream.write(json.dumps(value).encode())
        stream.flush()
        os.fsync(stream.fileno())
    temporary.replace(path)
    sync_directory(path.parent)


def sync_directory(path: Path) -> None:
    descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def exact_port(container: dict[str, Any], port: int | None, published: int | None = None) -> bool:
    bindings = container["HostConfig"].get("PortBindings") or {}
    if port is None:
        return not bindings
    return bindings == {
        f"{port}/tcp": [{"HostIp": "127.0.0.1", "HostPort": str(published or port)}]
    }


def check_snapshot(stage: Stage, owner_profile: bytes) -> dict[str, Any]:
    require(
        stage.helper("owner-export") == owner_profile,
        "Restored DEV owner profile differs",
    )
    report: dict[str, Any] = json.loads(stage.helper("verify-promoted"))
    return report


class DevGolden:
    def __init__(
        self, env: Environment, state: Path, *, ports: dict[str, int] | None = None
    ) -> None:
        self.env = env
        self.pending = state
        self.ports = ports or PORTS
        self.origin = f"http://localhost:{self.ports['frontend']}"
        self.services: dict[str, dict[str, Any]] = {}
        self.images: dict[str, str] = {}
        self.resources: dict[str, Any] = {}
        (self.head,) = code_heads(migration_graph(env.source))

    @property
    def project(self) -> str:
        return self.env.project

    def volume(self, key: str) -> str:
        return f"{self.project}_{key}"

    def validate(self, *, helpers: set[str] | None = None) -> None:
        env = self.env
        env.validate(require_durable_dev=True)
        require(env.url == self.origin, f"DEV must use {self.origin}")
        config = json.loads(env.compose("config", "--format", "json", capture=True))
        require(
            set(config["services"]) == REQUIRED_SERVICES,
            "Unexpected DEV Compose services",
        )
        require(set(config["volumes"]) == set(VOLUMES), "Unexpected DEV Compose volumes")
        require(set(config["networks"]) == {"internal"}, "Unexpected DEV Compose network")
        configured = config["services"]
        configured_db = configured["db"]["environment"]
        require(
            configured_db["POSTGRES_DB"] == configured_db["POSTGRES_USER"] == TARGET,
            "DEV Golden requires the exact local florabase database and role",
        )
        self.services = env.dev_containers(env.containers())
        require(
            set(self.services) == REQUIRED_SERVICES,
            "DEV must have all four service containers",
        )
        arguments = env.command()
        expected_files = ",".join(
            value
            for flag, value in zip(arguments[:-1], arguments[1:], strict=True)
            if flag == "--file"
        )
        # DEV containers created before WF-09 carry the former base file; their rendered
        # configuration is identical, so Compose does not recreate them on its own.
        accepted_files = {
            expected_files,
            f"{env.source / 'compose.runtime.yaml'},{env.source / 'compose.dev.yaml'}",
        }
        expected_network = f"{self.project}_internal"
        ids = set(helpers or ())
        for service, container in self.services.items():
            ids.add(container["Id"])
            labels = container["Config"]["Labels"]
            require(
                labels.get("io.florabase.role") == "dev"
                and labels.get("io.florabase.branch") == "main"
                and labels.get("io.florabase.source") == str(env.source)
                and labels.get("com.docker.compose.project.working_dir") == str(env.source)
                and labels.get("com.docker.compose.project.config_files") in accepted_files
                and container["Name"] == f"/{self.project}-{service}-1"
                and container["HostConfig"]["NetworkMode"] == expected_network
                and not container["HostConfig"]["Privileged"]
                and exact_port(container, PORTS.get(service), self.ports.get(service)),
                f"DEV {service} does not have the exact primary main identity",
            )
            mounts = {(item["Destination"], item["Type"]): item for item in container["Mounts"]}
            require(
                len(mounts) == len(configured[service].get("volumes", [])),
                f"Unexpected {service} mounts",
            )
            for spec in configured[service].get("volumes", []):
                mount = mounts.get((spec["target"], spec["type"]), {})
                expected = (
                    self.volume(spec["source"]) if spec["type"] == "volume" else spec["source"]
                )
                actual = mount.get("Name") if spec["type"] == "volume" else mount.get("Source")
                require(
                    actual == expected and mount["RW"] != spec.get("read_only", False),
                    f"DEV {service} mount differs from primary configuration",
                )
            self.images[service] = container["Image"]

        db = self.services["db"]
        database = settings(db)
        backend = settings(self.services["backend"])
        url = urlsplit(backend["FLORABASE_DATABASE_URL"])
        require(
            database["POSTGRES_DB"] == database["POSTGRES_USER"] == TARGET
            and database["PGDATA"] == PGDATA
            and db["Config"]["Image"] == configured["db"]["image"]
            and db["Config"]["Cmd"] == ["postgres"]
            and db["Config"]["Entrypoint"] == ["docker-entrypoint.sh"]
            and url.scheme == "postgresql+psycopg"
            and url.hostname == "db"
            and url.port in {None, 5432}
            and url.username == TARGET
            and url.path == f"/{TARGET}"
            and not url.query
            and not url.fragment
            and backend["FLORABASE_DATABASE_URL"]
            == configured["backend"]["environment"]["FLORABASE_DATABASE_URL"]
            and backend["FLORABASE_CANONICAL_ORIGIN"] == self.origin
            and backend["FLORABASE_ATTACHMENT_STORAGE_ROOT"] == MEDIA_ROOT
            and self.services["backend"]["Config"]["User"] == configured["backend"]["user"],
            "DEV database, authentication, or durable media settings differ from primary DEV",
        )
        for key in VOLUMES:
            name = self.volume(key)
            (volume,) = inspect("volume", "inspect", name)
            labels = volume["Labels"] or {}
            require(
                volume["Name"] == name
                and volume["Driver"] == "local"
                and volume["Scope"] == "local"
                and not volume["Options"]
                and labels.get("com.docker.compose.project") == self.project
                and labels.get("com.docker.compose.volume") == key,
                f"Foreign or ambiguous DEV volume: {name}",
            )
            self.require_users("volume", name, ids)
            self.resources[key] = {key: volume[key] for key in ("Name", "Mountpoint", "CreatedAt")}
        (network,) = inspect("network", "inspect", expected_network)
        labels = network["Labels"] or {}
        require(
            network["Name"] == expected_network
            and network["Driver"] == "bridge"
            and network["Scope"] == "local"
            and labels.get("com.docker.compose.project") == self.project
            and labels.get("com.docker.compose.network") == "internal",
            "Foreign or ambiguous DEV network",
        )
        self.require_users("network", expected_network, ids)
        self.resources["network"] = network["Id"]

    @staticmethod
    def require_users(kind: str, name: str, allowed: set[str]) -> None:
        users = set(docker("ps", "-aq", "--no-trunc", "--filter", f"{kind}={name}").splitlines())
        require(not users - allowed, f"Foreign container uses DEV {kind} {name}")

    def service(self, name: str) -> str:
        identifier: str = self.services[name]["Id"]
        return identifier

    def database(self, container: str, program: str, *args: str, **kwargs: Any) -> bytes:
        return command(["docker", "exec", "-i", container, program, "-U", TARGET, *args], **kwargs)

    def scalar(self, container: str, query: str, *, database: str = TARGET) -> str:
        return (
            self.database(
                container,
                "psql",
                "-XAt",
                "-d",
                database,
                "-v",
                "ON_ERROR_STOP=1",
                "-c",
                query,
            )
            .decode()
            .strip()
        )

    def system_id(self, container: str) -> str:
        value = self.scalar(
            container,
            "SELECT system_identifier FROM pg_control_system()",
            database="postgres",
        )
        require(value.isdigit(), "Could not prove DEV PostgreSQL cluster identity")
        return value

    def completion_record(self, container: str) -> bytes | None:
        # The DEV upgrader mounts the volume one level deeper than the official server.
        # Only the normal PG19 layout can be pristine. Include hidden and dangling entries.
        script = f"""
root={PG_MOUNT}
d={UPGRADE_DIR}
p={COMPLETION_RECORD}
trusted_dir() {{ [ ! -L "$1" ] && [ -d "$1" ]; }}
private() {{ [ "$(stat -c %u "$1")" = "$(stat -c %u {PGDATA})" ] &&
    [ "$(stat -c %a "$1")" = "$2" ]; }}
trusted_dir "$root/19" && trusted_dir {PGDATA} || exit 1
[ "$(cat {PGDATA}/PG_VERSION)" = 19 ] || exit 1
for entry in "$root"/* "$root"/.[!.]* "$root"/..?* "$root"/19/* "$root"/19/.[!.]* "$root"/19/..?*; do
    [ -e "$entry" ] || [ -L "$entry" ] || continue
    case "$entry" in
        "$root/19"|{PGDATA}|"$root/18"|"$d") ;;
        *) exit 1 ;;
    esac
done
if [ ! -e "$d" ] && [ ! -L "$d" ] && [ ! -e "$root/18" ] && [ ! -L "$root/18" ]; then
    printf 'PRISTINE\\n'
    exit 0
fi
trusted_dir "$d" && private "$d" 700 || exit 1
[ ! -L "$p" ] && [ -f "$p" ] && private "$p" 600 || exit 1
for entry in "$d"/*.partial "$d"/in-progress.dump; do
    [ ! -e "$entry" ] && [ ! -L "$entry" ] || exit 1
done
printf 'PRESENT\\n'
cat "$p"
"""
        try:
            output = command(["docker", "exec", container, "sh", "-ec", script])
        except WorkflowError:
            raise WorkflowError(
                "DEV PostgreSQL layout or conversion record is incomplete or untrusted"
            ) from None
        if output == b"PRISTINE\n":
            return None
        require(output.startswith(b"PRESENT\n"), "DEV PostgreSQL conversion record is untrusted")
        return output[len(b"PRESENT\n") :]

    def verify_source(self, record: dict[str, str]) -> None:
        # PG19 reports PG18 control data as untrustworthy. Use the same pinned major
        # as the converter, without starting the retained cluster or pulling an image.
        inputs = read_metadata(self.env.source / "release" / "inputs.json")
        image = inputs["postgresql"]["converter"]["reference"]
        volume = self.volume("postgres_data")
        script = f"""
for path in {PG_MOUNT}/18 {SOURCE_DIR} {SOURCE_DIR}/global; do
    [ ! -L "$path" ] && [ -d "$path" ] || exit 1
done
for path in {SOURCE_DIR}/PG_VERSION {SOURCE_DIR}/global/pg_control; do
    [ ! -L "$path" ] && [ -f "$path" ] || exit 1
done
[ "$(cat {SOURCE_DIR}/PG_VERSION)" = 18 ] || exit 1
[ ! -e {SOURCE_DIR}/postmaster.pid ] && [ ! -L {SOURCE_DIR}/postmaster.pid ] || exit 1
exec pg_controldata {SOURCE_DIR}
"""
        result = subprocess.run(
            [
                "docker",
                "run",
                "--rm",
                "--pull=never",
                "--network",
                "none",
                "--read-only",
                "--user",
                "postgres",
                "--mount",
                f"type=volume,source={volume},target={PG_MOUNT},readonly",
                "--entrypoint",
                "sh",
                image,
                "-ec",
                script,
            ],
            capture_output=True,
            check=False,
        )
        require(
            result.returncode == 0 and not result.stderr,
            "Cannot verify retained PostgreSQL 18 control data with the pinned local image",
        )
        fields = dict(
            line.split(":", 1) for line in result.stdout.decode().splitlines() if ":" in line
        )
        expected = {
            "pg_control version number": "1800",
            "Database system identifier": record["OLD_SYSTEM_ID"],
            "Database cluster state": "shut down",
            "Latest checkpoint location": record["OLD_CHECKPOINT"],
        }
        require(
            all(fields.get(key, "").strip() == value for key, value in expected.items()),
            "Retained PostgreSQL 18 identity, shutdown state or checkpoint differs from conversion record",
        )

    def verify_dump(self, container: str, record: dict[str, str]) -> None:
        dump = f"{UPGRADE_DIR}/{record['DUMP_FILE']}"
        script = f"""
p={dump}
[ ! -L "$p" ] && [ -f "$p" ] && [ -s "$p" ] || exit 1
[ "$(stat -c %u "$p")" = "$(stat -c %u {PGDATA})" ] && [ "$(stat -c %a "$p")" = 600 ] || exit 1
export TZ=UTC LC_ALL=C
pg_restore --list "$p"
pg_restore --exit-on-error --file=/dev/null "$p"
"""
        try:
            toc = command(["docker", "exec", container, "sh", "-ec", script]).decode()
        except WorkflowError, UnicodeDecodeError:
            raise WorkflowError(
                "DEV PostgreSQL conversion dump is missing, untrusted or unreadable"
            ) from None
        stamp = record["DUMP_FILE"].split("-")[2].split(".")[0]
        started = datetime.strptime(stamp, "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
        created = re.search(r"^; Archive created at ([0-9-]+ [0-9:]+)", toc, re.MULTILINE)
        require(
            created
            and started
            <= datetime.fromisoformat(created[1]).replace(tzinfo=UTC)
            <= datetime.fromisoformat(record["CONVERTED_AT"])
            and re.search(r"^; +dbname: florabase$", toc, re.MULTILINE)
            and re.search(r"^; +Format: CUSTOM$", toc, re.MULTILINE)
            and re.search(r"^; +Dumped from database version: 18\.", toc, re.MULTILINE)
            and re.search(r"^; +Dumped by pg_dump version: 19\.", toc, re.MULTILINE)
            and re.search(r"^\d+; .* TABLE DATA public alembic_version ", toc, re.MULTILINE),
            "DEV PostgreSQL conversion dump differs from the recorded conversion",
        )

    def cluster_provenance(self, container: str, system_id: str) -> str | None:
        raw = self.completion_record(container)
        if raw is None:
            return None
        record = parse_completion_record(raw)
        require(
            record["NEW_SYSTEM_ID"] == system_id,
            "DEV PostgreSQL conversion record belongs to another cluster",
        )
        self.verify_source(record)
        self.verify_dump(container, record)
        return parse_conversion_origin(
            f"18:{record['OLD_SYSTEM_ID']}", label="Conversion record provenance"
        )

    def read_provenance(
        self, container: str, expected_system_id: str | None = None, *, replacing: bool = False
    ) -> str | None:
        system_id = self.system_id(container)
        if expected_system_id is not None:
            require(system_id == expected_system_id, "DEV PostgreSQL cluster identity changed")
        # pg_db_role_setting is cluster-wide and the target may have just been dropped.
        settings_origin = validate_pg_settings(
            self.scalar(container, PG_SETTINGS_QUERY, database="postgres")
        )
        cluster_origin = self.cluster_provenance(container, system_id)
        if replacing and settings_origin is None:
            # A crash can leave no database, or a fresh database before ALTER DATABASE.
            if (
                self.scalar(
                    container,
                    "SELECT count(*) FROM pg_database WHERE datname = 'florabase'",
                    database="postgres",
                )
                == "0"
            ):
                return cluster_origin
        elif settings_origin != cluster_origin:
            if cluster_origin is None:
                raise WorkflowError(
                    "DEV database has conversion provenance but this PostgreSQL cluster "
                    "has no verified conversion record"
                )
            raise WorkflowError(
                "this converted PostgreSQL cluster requires matching DEV database provenance; "
                "refusing ambiguous state"
            )
        fresh = self.scalar(
            container,
            "SELECT COALESCE(current_setting('florabase.converted_from', true), '')",
        )
        require(
            fresh == (settings_origin or ""),
            "DEV conversion provenance is not effective in a fresh connection",
        )
        return cluster_origin

    def write_provenance(self, container: str, origin: str | None) -> None:
        if origin is None:
            return
        origin = parse_conversion_origin(origin)
        self.database(
            container,
            "psql",
            "-X",
            "-d",
            "postgres",
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            f"ALTER DATABASE {TARGET} SET florabase.converted_from = '{origin}'",
        )

    def revision(self, container: str) -> str:
        return self.scalar(container, "SELECT version_num FROM alembic_version")

    def media(self, action: str, *, token: str, **kwargs: Any) -> bytes:
        writing = action in {"restore-media", "write-ledger"}
        return command(
            [
                "docker",
                "run",
                "--rm",
                "-i",
                "--network",
                "none",
                "--read-only",
                "--name",
                self.helper_name(token, "media"),
                "--label",
                f"{HELPER_LABEL}={token}",
                "--label",
                f"{PROJECT_LABEL}={self.helper_name(token, 'media')}",
                "--cap-drop",
                "ALL",
                "--security-opt",
                "no-new-privileges",
                "--user",
                self.services["backend"]["Config"]["User"],
                "--tmpfs",
                "/tmp",
                "--env",
                "PYTHONDONTWRITEBYTECODE=1",
                "--env",
                "FLORABASE_ENVIRONMENT=test",
                "--env",
                "FLORABASE_DATABASE_URL=postgresql+psycopg://unused@invalid/unused",
                "--mount",
                f"type=volume,source={self.volume('attachment_data')},target={MEDIA_ROOT}"
                + ("" if writing else ",readonly"),
                "--mount",
                f"type=bind,source={self.env.source / 'scripts'},target=/review,readonly",
                "--mount",
                f"type=bind,source={self.env.source / 'backend/scripts'},target=/app/scripts,readonly",
                "--mount",
                f"type=bind,source={self.env.source / 'backend/src'},target=/app/src,readonly",
                "--entrypoint",
                "python",
                self.images["backend"],
                "/review/dev_golden_payload.py",
                action,
                "--live-media",
            ],
            **kwargs,
        )

    def helper_name(self, token: str, kind: str) -> str:
        return f"{self.project}-dev-golden-{token}-{kind}"

    def helpers(self, token: str) -> dict[str, str]:
        result: dict[str, str] = {}
        require(re.fullmatch(r"[0-9a-f]{32}", token), "Invalid DEV Golden operation token")
        for kind, key, path, image in (
            ("db", "postgres_data", PG_MOUNT, "db"),
            ("media", "attachment_data", MEDIA_ROOT, "backend"),
        ):
            name = self.helper_name(token, kind)
            ids = docker("ps", "-aq", "--no-trunc", "--filter", f"name=^/{name}$").splitlines()
            if not ids:
                continue
            (item,) = inspect("inspect", *ids)
            mounts = {m["Destination"]: m for m in item["Mounts"] if m["Type"] == "volume"}
            require(
                item["Name"] == f"/{name}"
                and item["Image"] == self.images[image]
                and (item["Config"]["Labels"] or {}).get(HELPER_LABEL) == token
                and (item["Config"]["Labels"] or {}).get(PROJECT_LABEL) == name
                and item["HostConfig"]["NetworkMode"] == "none"
                and exact_port(item, None)
                and set(mounts) == {path}
                and mounts[path]["Name"] == self.volume(key),
                "DEV Golden helper identity is ambiguous; recovery refused",
            )
            result[kind] = item["Id"]
        return result

    @contextmanager
    def offline_db(self, transaction: dict[str, Any]) -> Iterator[str]:
        token = transaction["token"]
        require(
            all(not item["State"]["Running"] for item in self.env.containers()),
            "Stop the proven DEV writers before using the isolated database",
        )
        self.require_users("volume", self.volume("postgres_data"), {self.service("db")})
        name = self.helper_name(token, "db")
        # Use the original image and exact PGDATA. Bypass the initializer so a missing cluster
        # cannot be recreated. No network or published ports are present during maintenance.
        identifier = docker(
            "run",
            "-d",
            "--name",
            name,
            "--label",
            f"{HELPER_LABEL}={token}",
            "--label",
            f"{PROJECT_LABEL}={name}",
            "--network",
            "none",
            "--user",
            "postgres",
            "--entrypoint",
            "postgres",
            "--mount",
            f"type=volume,source={self.volume('postgres_data')},target={PG_MOUNT}",
            self.images["db"],
            "-D",
            PGDATA,
            "-c",
            "listen_addresses=",
        )
        try:
            for _ in range(90):
                try:
                    if self.system_id(identifier) == transaction["system_id"]:
                        break
                    raise WorkflowError("Offline PostgreSQL system identifier changed")
                except WorkflowError as error:
                    if str(error) != "snapshot command failed (docker exec)":
                        raise
                    time.sleep(1)
            else:
                raise WorkflowError("Offline PostgreSQL did not become ready")
            yield identifier
        finally:
            self.remove_helpers(token)

    def remove_helpers(self, token: str) -> None:
        for kind, identifier in self.helpers(token).items():
            if kind == "db":
                docker("stop", "--timeout", "60", identifier)
                docker("rm", identifier)
            else:
                docker("rm", "--force", identifier)

    def capture(self, container: str, directory: Path, token: str) -> None:
        directory.mkdir(mode=0o700)
        origin = self.read_provenance(container)
        self.database(
            container,
            "pg_dump",
            "-d",
            TARGET,
            "-Fc",
            "--no-owner",
            "--no-privileges",
            destination=directory / ARTIFACTS[0],
        )
        self.media("archive", token=token, destination=directory / ARTIFACTS[1])
        self.media("read-ledger", token=token, destination=directory / LEDGER)
        atomic_json(
            directory / CONVERSION_FILE,
            {"version": CONVERSION_VERSION, "converted_from": origin},
        )
        sync_directory(directory)
        sync_directory(directory.parent)

    def restore(
        self,
        container: str,
        directory: Path,
        token: str,
        *,
        system_id: str,
        conversion: str | None,
    ) -> None:
        if conversion is not None:
            conversion = parse_conversion_origin(conversion)
        transaction = read_metadata(self.pending)
        require(
            transaction.get("phase") == "replace"
            and transaction.get("token") == token
            and transaction.get("system_id") == system_id,
            "Replacement journal changed",
        )
        self.validate_pending(transaction)
        self.check_cluster(container, transaction)
        require(transaction.get("conversion") == conversion, "Replacement provenance changed")
        self.database(container, "dropdb", "--if-exists", TARGET)
        self.database(container, "createdb", "--template=template0", TARGET)
        self.database(
            container,
            "pg_restore",
            "-d",
            TARGET,
            "--single-transaction",
            "--no-owner",
            "--no-privileges",
            source=directory / ARTIFACTS[0],
        )
        self.write_provenance(container, conversion)
        require(
            self.read_provenance(container, system_id) == conversion,
            "Restored DEV conversion provenance differs from the verified backup",
        )
        self.media("restore-media", token=token, source=directory / ARTIFACTS[1])
        self.media("write-ledger", token=token, source=directory / LEDGER)

    def require_online(self) -> None:
        require(
            all(self.services[name]["State"]["Running"] for name in PORTS),
            "Start primary DEV with make dev-up first",
        )
        require(
            not self.services["dev-state-init"]["State"]["Running"],
            "DEV state initializer is still running",
        )

    def showcase_ready(self) -> bool:
        content = showcase_plan.load_content()
        photos = showcase_plan.load_photos()
        articles = showcase_plan.load_articles()
        problems = showcase_plan.problems(content, photos, date.today())
        problems += showcase_plan.article_problems(content, articles)
        return not problems

    def status(self) -> None:
        if self.pending.exists():
            print(
                f"DEV Golden maintenance pending: {self.pending}. Use dev-golden-reset RECOVER=1."
            )
            return
        if not self.env.containers():
            self.env.validate(require_durable_dev=True)
            print("DEV has no service containers. Start primary DEV with make dev-up.")
            return
        self.validate()
        self.env.status()
        if not self.services["backend"]["State"]["Running"]:
            print("DEV Golden ledger unavailable while the backend is stopped")
            return
        raw = command(
            [
                "docker",
                "exec",
                self.service("backend"),
                "python",
                "-c",
                f"from pathlib import Path; p=Path({str(Path(MEDIA_ROOT) / LEDGER)!r}); "
                "print(p.read_text() if p.is_file() else '')",
            ]
        )
        if raw.strip():
            ledger = json.loads(raw, object_pairs_hook=unique_object)
            print(
                json.dumps(
                    {
                        key: ledger.get(key)
                        for key in (
                            "profile",
                            "schema_revision",
                            "plan_sha256",
                            "anchor_date",
                            "local_photos",
                            "state",
                        )
                    },
                    sort_keys=True,
                )
            )
        else:
            print("DEV Golden ledger absent")

    def verify(self) -> int:
        require(not self.pending.exists(), "DEV Golden recovery is pending")
        self.validate()
        self.require_online()
        if not self.showcase_ready() or self.revision(self.service("db")) != self.head:
            print("baseline-unavailable: DEV schema, primary code and showcase plan must agree")
            return 4
        with tempfile.TemporaryDirectory(prefix="florabase-dev-golden-verify-") as temporary:
            snapshot = Path(temporary) / "collection"
            self.capture(self.service("db"), snapshot, uuid.uuid4().hex)
            if not (snapshot / LEDGER).stat().st_size:
                print("baseline-unavailable: DEV Golden ledger absent")
                return 4
            with isolated_stage(self.env.source) as stage:
                stage.load(snapshot)
                report = json.loads(
                    stage.helper("verify-promoted"), object_pairs_hook=unique_object
                )
                print(json.dumps(report, sort_keys=True))
                return {
                    "baseline-verified": 0,
                    "invariant-valid-baseline-modified": 3,
                    "domain-invalid": 1,
                    "baseline-unavailable": 4,
                }[report["state"]]

    def write_journal(self, transaction: dict[str, Any], phase: str) -> None:
        transaction["phase"] = phase
        atomic_json(self.pending, transaction)

    def validate_manifest(self, recorded: dict[str, Any], token: str) -> Path:
        operation = self.pending.parent / token
        backup = operation / "before"
        require(
            not operation.is_symlink() and not backup.is_symlink(),
            "DEV Golden backup paths must not be links",
        )
        self.validate_identity(recorded, token, pending=False)
        digests = recorded.get("backup")
        require(
            isinstance(digests, dict)
            and set(digests) == set(ARTIFACTS)
            and all(
                isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value)
                for value in digests.values()
            ),
            "Malformed DEV Golden backup checksums",
        )
        for name in ARTIFACTS:
            path = backup / name
            require(
                path.is_file() and not path.is_symlink(), "Missing or untrusted backup artifact"
            )
        require(digests == checksums(backup), "DEV Golden backup checksum changed")
        recorded_snapshot_provenance(backup, recorded)
        if (backup / LEDGER).stat().st_size:
            read_metadata(backup / LEDGER)
        return backup

    def validate_identity(self, record: dict[str, Any], token: str, *, pending: bool) -> None:
        required = {
            "token",
            "source",
            "project",
            "head",
            "source_sha",
            "system_id",
            "resources",
            "containers",
            "phase",
        }
        optional = {"conversion", "conversion_sha256", "backup"}
        require(
            required <= record.keys() <= required | optional,
            "Missing or unexpected DEV Golden transaction fields",
        )
        validate_system_id(record["system_id"], label="Recorded DEV cluster identifier")
        require(
            record["token"] == token
            and re.fullmatch(r"[0-9a-f]{32}", token)
            and record["source"] == str(self.env.source)
            and record["project"] == self.project
            and record["head"] == self.head
            and record["resources"] == self.resources
            and isinstance(record["source_sha"], str)
            and re.fullmatch(r"[0-9a-f]{40}", record["source_sha"])
            and isinstance(record["containers"], dict)
            and record["containers"].keys() == REQUIRED_SERVICES
            and all(
                isinstance(item, str) and re.fullmatch(r"[0-9a-f]{64}", item)
                for item in record["containers"].values()
            ),
            "DEV Golden transaction identity differs or is malformed",
        )
        if pending:
            require(
                record["phase"] in ("preflight", "replace", "start")
                and record["source_sha"] == self.env.repo.git("rev-parse", "HEAD")
                and record["containers"]
                == {name: self.service(name) for name in REQUIRED_SERVICES},
                "Pending operation phase, source or DEV Docker identities changed",
            )
        else:
            require(record["phase"] == "preflight", "Invalid DEV Golden backup phase")

    def validate_pending(self, transaction: dict[str, Any]) -> Path | None:
        require(read_metadata(self.pending) == transaction, "DEV Golden journal changed")
        token = transaction["token"]
        require(
            isinstance(token, str) and re.fullmatch(r"[0-9a-f]{32}", token),
            "Invalid DEV Golden operation token",
        )
        self.validate_identity(transaction, token, pending=True)
        operation = self.pending.parent / token
        require(operation.is_dir() and not operation.is_symlink(), "Missing or untrusted operation")
        manifest = operation / "before.json"
        if "backup" not in transaction:
            require(
                transaction["phase"] == "preflight" and "conversion_sha256" not in transaction,
                "Pending operation lacks a verified backup",
            )
            if transaction.get("conversion") is not None:
                parse_conversion_origin(transaction["conversion"])
            if not manifest.exists() and not manifest.is_symlink():
                return None
        recorded = read_metadata(manifest)
        backup = self.validate_manifest(recorded, token)
        if "backup" not in transaction:
            # A crash can occur after writing before.json but before binding its hashes.
            expected = {
                key: value
                for key, value in recorded.items()
                if key not in {"backup", "conversion_sha256"}
            }
            require(transaction == expected, "Preflight journal differs from verified backup")
        else:
            require(
                recorded == {**transaction, "phase": "preflight"},
                "Pending journal differs from verified backup",
            )
        return backup

    def check_cluster(self, container: str, transaction: dict[str, Any]) -> None:
        replacing = transaction["phase"] == "replace"
        origin = self.read_provenance(container, transaction["system_id"], replacing=replacing)
        require(
            origin == transaction.get("conversion"),
            "Pending DEV Golden conversion provenance differs from the PostgreSQL cluster",
        )
        if not replacing:
            require(
                self.revision(container) == self.head, "Pending DEV schema differs from code head"
            )

    def restart(self, transaction: dict[str, Any]) -> None:
        require(not self.helpers(transaction["token"]), "DEV Golden helper still exists")
        self.validate()
        self.validate_pending(transaction)
        if self.services["db"]["State"]["Running"]:
            self.check_cluster(self.service("db"), transaction)
        else:
            with self.offline_db(transaction) as offline:
                self.check_cluster(offline, transaction)
        if "backup" in transaction:
            self.write_journal(transaction, "start")
        start = time.monotonic()
        self.env.compose("start", "--wait", "--wait-timeout", "180", "db", "backend", "frontend")
        self.pending.unlink()
        sync_directory(self.pending.parent)
        print(f"DEV healthy after {time.monotonic() - start:.1f}s at {self.env.url}")

    def require_current(self) -> str | None:
        self.validate()
        self.require_online()
        identity = self.env.repo.identity()
        for service in ("backend", "frontend"):
            labels = self.services[service]["Config"]["Labels"]
            require(
                labels.get("io.florabase.sha") == identity["sha"]
                and labels.get("io.florabase.dirty") == identity["dirty"] == "no",
                "Refresh DEV application containers from clean primary main with make dev-up",
            )
        db = self.service("db")
        require(self.revision(db) == self.head, "Upgrade DEV explicitly before promotion")
        standard = self.scalar(
            db,
            """
            SELECT current_db.datdba = current_user::regrole
                AND current_db.datacl IS NULL AND current_db.datconnlimit = -1
                AND current_db.datallowconn AND NOT current_db.datistemplate
                AND shobj_description(current_db.oid, 'pg_database') IS NULL
                AND (current_db.encoding, current_db.datlocprovider, current_db.datcollate,
                     current_db.datctype, current_db.datlocale, current_db.dattablespace)
                    IS NOT DISTINCT FROM
                    (standard_db.encoding, standard_db.datlocprovider, standard_db.datcollate,
                     standard_db.datctype, standard_db.datlocale, standard_db.dattablespace)
            FROM pg_database current_db CROSS JOIN pg_database standard_db
            WHERE current_db.datname = current_database() AND standard_db.datname = 'template0'
        """,
        )
        require(standard == "t", "DEV database has nonstandard properties")
        return self.read_provenance(db)

    @contextmanager
    def maintenance(self) -> Iterator[tuple[str, Path, dict[str, Any]]]:
        require(
            not self.pending.exists(),
            "DEV Golden recovery is pending; use dev-golden-reset RECOVER=1",
        )
        provenance = self.require_current()
        token = uuid.uuid4().hex
        self.pending.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        sync_directory(self.pending.parent.parent)
        operation = self.pending.parent / token
        operation.mkdir(mode=0o700)
        sync_directory(operation.parent)
        transaction: dict[str, Any] = {
            "token": token,
            "source": str(self.env.source),
            "project": self.project,
            "system_id": self.system_id(self.service("db")),
            "conversion": provenance,
            "resources": self.resources,
            "containers": {name: self.service(name) for name in REQUIRED_SERVICES},
            "head": self.head,
            "source_sha": self.env.repo.git("rev-parse", "HEAD"),
        }
        self.write_journal(transaction, "preflight")
        try:
            self.env.stop_dev()
            with self.offline_db(transaction) as offline:
                yield offline, operation, transaction
            if transaction["phase"] == "replace":
                self.write_journal(transaction, "start")
            self.restart(transaction)
        except BaseException:
            if transaction["phase"] == "preflight":
                self.restart(transaction)
            raise

    def verified_backup(
        self, stage: Stage, offline: str, operation: Path, transaction: dict[str, Any]
    ) -> Path:
        backup = operation / "before"
        self.capture(offline, backup, transaction["token"])
        require(
            read_conversion_file(backup / CONVERSION_FILE) == transaction["conversion"],
            "Captured conversion provenance differs from the DEV transaction",
        )
        stage.load(backup)
        transaction["backup"] = checksums(backup)
        transaction["conversion_sha256"] = sha256(backup / CONVERSION_FILE)
        atomic_json(operation / "before.json", transaction)
        self.write_journal(transaction, "preflight")
        print(f"Verified recovery snapshot {operation.name}: {backup}", flush=True)
        return backup

    def change(
        self,
        action: str,
        *,
        photos: Path | None = None,
        gbif_pack: Path | None = None,
    ) -> None:
        require(
            not self.pending.exists(),
            "DEV Golden recovery is pending; use dev-golden-reset RECOVER=1",
        )
        self.require_current()
        require(
            self.showcase_ready(),
            "Showcase plan is inconsistent for today; refusing DEV promotion",
        )
        with isolated_stage(self.env.source, photos=photos, gbif_pack=gbif_pack) as stage:
            stage.prepare_empty()
            print(
                json.dumps(
                    stage.showcase(photos=photos is not None, gbif_pack=gbif_pack is not None),
                    sort_keys=True,
                ),
                flush=True,
            )
            with tempfile.TemporaryDirectory(prefix="florabase-dev-golden-promotion-") as temporary:
                scratch = Path(temporary)
                approved = scratch / "approved"
                stage.export(approved)
                with self.maintenance() as (offline, operation, transaction):
                    token = transaction["token"]
                    backup = self.verified_backup(stage, offline, operation, transaction)
                    state = stage.helper("state").decode().strip()
                    require(
                        action == "reset" or state == "empty",
                        "DEV collection is occupied; use explicit dev-golden-reset authorization",
                    )
                    credentials = stage.helper("owner-export")
                    stage.load(approved)
                    stage.helper("owner-import", data=credentials)
                    promoted = scratch / "promoted"
                    stage.export(promoted)
                    require(
                        check_snapshot(stage, credentials)["state"] == "baseline-verified",
                        "Prepared collection failed baseline verification",
                    )
                    self.write_journal(transaction, "replace")
                    require(
                        checksums(backup) == transaction["backup"],
                        "Backup checksum changed",
                    )
                    self.restore(
                        offline,
                        promoted,
                        token,
                        system_id=transaction["system_id"],
                        conversion=transaction["conversion"],
                    )
                    captured = scratch / "after"
                    self.capture(offline, captured, token)
                    require(
                        read_conversion_file(captured / CONVERSION_FILE)
                        == transaction["conversion"],
                        "Promoted DEV lost verified conversion provenance",
                    )
                    stage.load(captured)
                    report = check_snapshot(stage, credentials)
                    require(
                        report["state"] == "baseline-verified",
                        "Promoted DEV failed baseline verification",
                    )
                    print(json.dumps(report, sort_keys=True), flush=True)

    def restore_checked(
        self,
        stage: Stage,
        offline: str,
        backup: Path,
        token: str,
        *,
        system_id: str,
        conversion: str | None,
    ) -> None:
        stage.load(backup)
        database_identity = stage.database_identity()
        self.restore(
            offline,
            backup,
            token,
            system_id=system_id,
            conversion=conversion,
        )
        with tempfile.TemporaryDirectory(prefix="florabase-dev-golden-recovery-") as temp:
            restored = Path(temp) / "restored"
            self.capture(offline, restored, token)
            require(
                read_conversion_file(restored / CONVERSION_FILE) == conversion,
                "Recovered DEV conversion provenance differs from the verified backup",
            )
            stage.load(restored)
            require(
                self.revision(offline) == self.head
                and stage.database_identity() == database_identity
                and originals_identity(restored) == originals_identity(backup)
                and sha256(restored / LEDGER) == sha256(backup / LEDGER),
                "Recovered database, originals or ledger differ from the verified pair",
            )

    def restore_backup(self, token: str) -> None:
        require(re.fullmatch(r"[0-9a-f]{32}", token), "Invalid DEV Golden backup ID")
        require(not self.pending.exists(), "Recover the pending DEV Golden operation first")
        current_provenance = self.require_current()
        operation_path = self.pending.parent / token
        recorded = read_metadata(operation_path / "before.json")
        backup = self.validate_manifest(recorded, token)
        require(
            recorded["system_id"] == self.system_id(self.service("db")),
            "Backup belongs to another PostgreSQL cluster",
        )
        archived_provenance, legacy = recorded_snapshot_provenance(backup, recorded)
        if legacy:
            require(
                current_provenance is None,
                "Archived DEV Golden backup predates conversion provenance tracking and cannot "
                "safely restore this converted PostgreSQL cluster; keep the backup and create a "
                "fresh DEV Golden backup from the current cluster",
            )
        else:
            require(
                archived_provenance == current_provenance,
                "Archived DEV Golden backup conversion provenance differs from this DEV cluster",
            )
        with (
            isolated_stage(self.env.source) as stage,
            tempfile.TemporaryDirectory(prefix="florabase-dev-golden-archived-") as temporary,
        ):
            stage.load(backup)
            with self.maintenance() as (offline, operation, transaction):
                require(
                    transaction["conversion"] == current_provenance,
                    "DEV conversion provenance changed during maintenance",
                )
                self.verified_backup(stage, offline, operation, transaction)
                credentials = stage.helper("owner-export")
                require(
                    read_metadata(operation_path / "before.json") == recorded,
                    "Archived DEV Golden manifest changed",
                )
                self.validate_manifest(recorded, token)
                stage.load(backup)
                stage.helper("owner-import", data=credentials)
                selected = Path(temporary) / "selected"
                stage.export(selected)
                self.write_journal(transaction, "replace")
                self.restore_checked(
                    stage,
                    offline,
                    selected,
                    transaction["token"],
                    system_id=transaction["system_id"],
                    conversion=transaction["conversion"],
                )
                require(
                    stage.helper("owner-export") == credentials,
                    "Restored DEV owner profile differs",
                )
        print(f"Restored verified DEV backup {token}")

    def recover(self) -> None:
        transaction = read_metadata(self.pending)
        token = transaction["token"]
        require(
            isinstance(token, str) and re.fullmatch(r"[0-9a-f]{32}", token),
            "Invalid pending DEV Golden operation token",
        )
        self.services = self.env.dev_containers(self.env.containers())
        self.images = {name: item["Image"] for name, item in self.services.items()}
        helpers = self.helpers(token)
        self.validate(helpers=set(helpers.values()))
        backup = self.validate_pending(transaction)
        if transaction["phase"] == "replace":
            require(
                all(not item["State"]["Running"] for item in self.services.values()),
                "DEV writers are running during incomplete replacement; recovery refused",
            )
            assert backup is not None
            self.remove_helpers(token)
            with isolated_stage(self.env.source) as stage:
                with self.offline_db(transaction) as offline:
                    self.check_cluster(offline, transaction)
                    self.restore_checked(
                        stage,
                        offline,
                        backup,
                        token,
                        system_id=transaction["system_id"],
                        conversion=transaction.get("conversion"),
                    )
            print(f"Recovered previous DEV collection from {backup}", flush=True)
            self.write_journal(transaction, "start")
        else:
            self.remove_helpers(token)
        self.restart(transaction)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("status", "verify", "init", "reset"))
    args = parser.parse_args()
    action = (
        "recover" if args.action == "reset" and os.environ.get("RECOVER") == "1" else args.action
    )
    try:
        if action in CONFIRMATIONS:
            expected = CONFIRMATIONS[action]
            require(
                os.environ.get("CONFIRM_DEV_GOLDEN") == expected,
                f"Set CONFIRM_DEV_GOLDEN={expected} for this DEV Golden operation",
            )
        photos, gbif_pack = optional_inputs(action)
        local_docker()
        repo = Repository(Path.cwd())
        repo.require_origin()
        require(
            repo.source == repo.primary and repo.git("branch", "--show-current") == "main",
            "Run DEV Golden from the primary main checkout",
        )
        env = Environment(repo, "dev")
        require(env.project == DEV_PROJECT, "Unexpected DEV project")
        pending = dev_golden_pending(env)
        recovering = action == "recover" and not os.environ.get("BACKUP") and pending.is_file()
        require(not repo.git("status", "--porcelain"), "Primary main must be clean")
        require(
            action in {"status", "verify"}
            or recovering
            or repo.git("rev-parse", "HEAD") == repo.git("rev-parse", "origin/main"),
            "Primary main must match origin/main",
        )
        target = DevGolden(env, pending)
        with machine_lock(DEV_PROJECT, f"DEV Golden {action}"):
            if action == "status":
                target.status()
                return 0
            with full_capacity(f"DEV Golden {action}"):
                require(
                    action == "recover" or not os.environ.get("BACKUP"),
                    "BACKUP requires RECOVER=1",
                )
                if action == "verify":
                    return target.verify()
                if action == "recover":
                    backup = os.environ.get("BACKUP", "")
                    if backup:
                        target.restore_backup(backup)
                    else:
                        target.recover()
                else:
                    target.change(action, photos=photos, gbif_pack=gbif_pack)
    except (WorkflowError, ResourceError, OSError, ValueError, KeyError) as error:
        print(f"DEV Golden: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
