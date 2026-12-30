#!/usr/bin/env python3
"""Unattended PostgreSQL 18 -> 19 automatic conversion smoke and Phase 1 verification harness.

Starts from the published v0.1.0-beta.17 images by exact digest. Those exist for linux/amd64 only, so
linux/arm64 uses `--origin official`: the official PostgreSQL 18.7 image with the beta.17 start scripts,
filled by the candidate backend. That proves the conversion on arm64, not an upgrade from beta.17.
Loads the origin-compatible Golden dataset, photos and collation test names, and compares full table
content (MD5 of ordered rows), columns, normalized constraints, functions, triggers, indexes,
encoding, collation and extensions before any post-conversion sign-in.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import secrets
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(ROOT / "scripts"))

from smoke_beta_runtime_client import (  # noqa: E402
    Client,
    seed as seed_media,
    snapshot as snapshot_media,
)

# Published v0.1.0-beta.17 images by exact digest (docs/release/evidence/beta-17-publication.md).
BETA17_POSTGRES = (
    "ghcr.io/alessandrorossato/florabase-postgres:18.7-alpine3.24-florabase.10"
    "@sha256:901cebc81916a9efce06b71f6d06844cd5a7e087095c1e5ac5331e8ab56f6b8c"
)
BETA17_BACKEND = (
    "ghcr.io/alessandrorossato/florabase-backend:0.1.0-beta.17"
    "@sha256:410c02bc005f703b7fc7360bde2a40d84371111b8cb50a7ef10e7ab67decba63"
)
BETA17_FRONTEND = (
    "ghcr.io/alessandrorossato/florabase-frontend:0.1.0-beta.17"
    "@sha256:fb3d7d433165bc2a8b91bd56a43af71834f29b8684b4e34e4550cb0279a1e102"
)

BETA17_TAG = "v0.1.0-beta.17"
ORIGIN_IMAGES: set[str] = set()

FOLDER_SETUP = (
    "mkdir -p /bind/data/postgres /bind/data/media /bind/data/state /bind/backup/pre-upgrade && "
    "chmod a+rx /bind/data && chmod a+x /bind/backup && "
    "chown 70:70 /bind/data/postgres && chmod 0700 /bind/data/postgres && "
    "chown 10001:10001 /bind/data/media /bind/data/state /bind/backup/pre-upgrade && "
    "chmod 0700 /bind/data/media /bind/backup/pre-upgrade && chmod 0755 /bind/data/state"
)
ORIGIN = "https://pg19-smoke.example.invalid"
GOLDEN_OWNER_LOGIN = "golden-owner"
GOLDEN_OWNER_PASSWORD = "disposable-golden-owner-password"

# Botanical names covering accents, capitals, hyphens, spaces, and the hybrid sign (×).
COLLATION_NAMES: tuple[str, ...] = (
    "Acacia dealbata",
    "Aloe vera",
    "Áloë arborescens",
    "Ångströmia longipes",
    "Ärgeria testii",
    "A-beta minor",
    "A beta major",
    "Crassula ovata",
    "Crassula × portulacea",
    "Érica carnea",
    "épiphyllum oxypetalum",
    "Fatsia japonica",
    "× Fatshedera lizei",
    "Ölbaumia testii",
    "Überia testii",
)


def require(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def run(
    cmd: list[str],
    *,
    env: dict[str, str] | None = None,
    check: bool = True,
    timeout: int = 360,
) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(
        cmd,
        env=env,
        text=True,
        capture_output=True,
        timeout=timeout,
        check=False,
    )
    if check and result.returncode != 0:
        raise RuntimeError(
            f"command failed ({result.returncode}): {' '.join(cmd)}\n"
            f"--- stdout ---\n{result.stdout[-2000:]}\n"
            f"--- stderr ---\n{result.stderr[-2000:]}"
        )
    return result


def pull_required(image: str) -> None:
    """Pull a pinned image; fail if it cannot be downloaded."""
    res = run(["docker", "image", "inspect", image], check=False)
    if res.returncode == 0:
        return
    run(["docker", "pull", image], check=True, timeout=300)


def build_official_origin() -> str:
    """PostgreSQL 18.7 for the native platform with the unchanged beta.17 start scripts.

    The base is the pinned converter source. The beta.17 image itself also removes gosu and updates
    Alpine packages; neither changes the data folder this smoke converts.
    """
    pinned = json.loads((ROOT / "release/inputs.json").read_text())["postgresql"]["converter"]
    tag = "florabase-pg18-origin:" + secrets.token_hex(4)
    scripts = ("florabase-postgres-entrypoint", "florabase-postgres-refuse-root")
    with tempfile.TemporaryDirectory(prefix="florabase-pg18-origin-") as temporary:
        context = Path(temporary)
        for script in scripts:
            content = run(
                ["git", "-C", str(ROOT), "show", f"{BETA17_TAG}:postgres/{script}.sh"]
            ).stdout
            (context / script).write_text(content, encoding="utf-8")
        (context / "Dockerfile").write_text(
            f"FROM {pinned['reference']}\n"
            + "".join(f"COPY --chmod=0755 {name} /usr/local/bin/{name}\n" for name in scripts)
            + "ENV PGDATA=/var/lib/postgresql/postgres/18/docker "
            "POSTGRES_DB=florabase POSTGRES_USER=florabase\n"
            "HEALTHCHECK --interval=30s --timeout=3s --start-period=30s --start-interval=1s "
            '--retries=4 CMD pg_isready -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"\n'
            "USER 70:70\n"
            'ENTRYPOINT ["florabase-postgres-entrypoint"]\n'
            'CMD ["postgres", "-c", "timezone=UTC"]\n',
            encoding="utf-8",
        )
        run(["docker", "build", "--tag", tag, str(context)], timeout=600)
    return tag


def normalize_constraint_def(definition: str) -> str:
    """Normalize PG 18 vs PG 19 constraint deparsing (redundant parens and text/varchar casts)."""
    text = (
        definition.replace("::character varying", "").replace("::text[]", "").replace("::text", "")
    )
    text = text.replace("(", "").replace(")", "")
    return re.sub(r"\s+", " ", text).strip()


class DisposableStack:
    """Isolated compose.yaml stack backed by a temporary bind-mounted data/backup folder."""

    def __init__(
        self,
        name: str,
        *,
        db_image: str,
        backend_image: str,
        frontend_image: str,
        db_password: str,
        helper_image: str,
    ) -> None:
        self.tag = f"florabase-pg19-{name}-{secrets.token_hex(4)}"
        self.root = Path(tempfile.mkdtemp(prefix=f"{self.tag}-"))
        self.root.chmod(0o755)
        self.data_dir = self.root / "data"
        self.backup_dir = self.root / "backup"
        self.probe_dir = self.root / "probe"
        self.data_dir.mkdir(mode=0o755)
        self.backup_dir.mkdir(mode=0o755)
        self.probe_dir.mkdir(mode=0o777)
        self.probe_dir.chmod(0o777)
        self.sentinel = self.root / "test-enabled"
        self.sentinel.write_text("enabled\n", encoding="utf-8")
        self.sentinel.chmod(0o644)
        self.override_file = self.root / "override.yaml"
        self.env_file = self.root / ".env"
        self.db_image = db_image
        self.backend_image = backend_image
        self.frontend_image = frontend_image
        self.db_password = db_password
        self.helper_image = helper_image
        self.db_fault: str = ""
        self.backend_fault: str = ""
        self.db_init: bool = False
        self.enable_fault_sentinel: bool = False
        self.refusal_backoff: str = "0"
        self.extra_db_volumes: list[str] = []
        self.host_port: int | None = None
        self._init_folders()

    def _init_folders(self) -> None:
        run(
            [
                "docker",
                "run",
                "--rm",
                "--user",
                "0:0",
                "--entrypoint",
                "/bin/sh",
                "-v",
                f"{self.root}:/bind",
                self.helper_image,
                "-ec",
                FOLDER_SETUP,
            ]
        )

    def root_sh(self, script: str, *, check: bool = True) -> subprocess.CompletedProcess[str]:
        return run(
            [
                "docker",
                "run",
                "--rm",
                "--user",
                "0:0",
                "--entrypoint",
                "/bin/sh",
                "-v",
                f"{self.root}:/bind",
                self.helper_image,
                "-ec",
                script,
            ],
            check=check,
        )

    def controldata(self, image: str, cluster_rel: str) -> dict[str, str]:
        """Run pg_controldata on a cluster inside data/ using the given postgres image."""
        bin_path = (
            "/opt/postgresql-18/bin/pg_controldata"
            if cluster_rel.startswith("postgres/18") and image not in ORIGIN_IMAGES
            else "pg_controldata"
        )
        res = run(
            [
                "docker",
                "run",
                "--rm",
                "--network",
                "none",
                "--entrypoint",
                "/bin/sh",
                "-v",
                f"{self.data_dir}:/var/lib/postgresql:ro",
                image,
                "-c",
                f"{bin_path} /var/lib/postgresql/{cluster_rel}",
            ]
        )
        fields: dict[str, str] = {}
        for line in res.stdout.splitlines():
            key, sep, val = line.partition(":")
            if sep:
                fields[key.strip()] = val.strip()
        return fields

    def copy_data_from(self, other: DisposableStack) -> None:
        """Clone other's data/ and backup/ trees preserving exact owners and modes."""
        run(
            [
                "docker",
                "run",
                "--rm",
                "--user",
                "0:0",
                "--entrypoint",
                "/bin/sh",
                "-v",
                f"{other.root}:/src:ro",
                "-v",
                f"{self.root}:/dst",
                self.helper_image,
                "-ec",
                "rm -rf /dst/data /dst/backup && cp -a /src/data /dst/data && cp -a /src/backup /dst/backup",
            ]
        )

    def _write_compose_files(self, *, owner_bootstrap: bool = False) -> None:
        self.env_file.write_text("", encoding="utf-8")

        db_env = [
            "TZ=UTC",
            f"FLORABASE_DB_PASSWORD={self.db_password}",
            f"FLORABASE_REFUSAL_BACKOFF_SECONDS={self.refusal_backoff}",
        ]
        if self.db_fault:
            db_env.append(f"FLORABASE_UPGRADE_TEST_FAULT={self.db_fault}")
        db_vols = [f"{self.data_dir}:/var/lib/postgresql", *self.extra_db_volumes]
        if self.enable_fault_sentinel:
            db_vols.append(f"{self.sentinel}:/etc/florabase-upgrade-test-enabled:ro")

        be_env = [
            "TZ=UTC",
            f"FLORABASE_DB_PASSWORD={self.db_password}",
            f"FLORABASE_CANONICAL_ORIGIN={ORIGIN}",
            "FLORABASE_REFERENCES_SETUP=off",
        ]
        if owner_bootstrap:
            be_env.append(f"FLORABASE_OWNER_LOGIN={GOLDEN_OWNER_LOGIN}")
            be_env.append(f"FLORABASE_OWNER_PASSWORD={GOLDEN_OWNER_PASSWORD}")
        if self.backend_fault:
            be_env.append(f"FLORABASE_UPGRADE_TEST_FAULT={self.backend_fault}")
        be_vols = [
            f"{self.data_dir}:/var/lib/florabase/data",
            f"{self.backup_dir}:/var/lib/florabase/backup",
        ]
        if self.enable_fault_sentinel:
            be_vols.append(f"{self.sentinel}:/etc/florabase-upgrade-test-enabled:ro")

        def yaml_list(items: list[str], indent: str = "      ") -> str:
            return "\n".join(f"{indent}- {json.dumps(item)}" for item in items)

        init_line = "    init: true\n" if self.db_init else ""
        override_yaml = (
            "services:\n"
            "  db:\n"
            f"    image: {json.dumps(self.db_image)}\n"
            f"    container_name: {json.dumps(f'{self.tag}-db')}\n"
            '    restart: "no"\n'
            f"{init_line}"
            "    environment: !override\n"
            f"{yaml_list(db_env)}\n"
            "    volumes: !override\n"
            f"{yaml_list(db_vols)}\n"
            "  backend:\n"
            f"    image: {json.dumps(self.backend_image)}\n"
            f"    container_name: {json.dumps(f'{self.tag}-backend')}\n"
            '    restart: "no"\n'
            "    environment: !override\n"
            f"{yaml_list(be_env)}\n"
            "    volumes: !override\n"
            f"{yaml_list(be_vols)}\n"
            "  frontend:\n"
            f"    image: {json.dumps(self.frontend_image)}\n"
            f"    container_name: {json.dumps(f'{self.tag}-frontend')}\n"
            '    restart: "no"\n'
            "    ports: !override\n"
            '      - "127.0.0.1::8080"\n'
        )
        self.override_file.write_text(override_yaml, encoding="utf-8")

    def compose(
        self, *args: str, check: bool = True, timeout: int = 420
    ) -> subprocess.CompletedProcess[str]:
        cmd = [
            "docker",
            "compose",
            "--project-name",
            self.tag,
            "--project-directory",
            str(self.root),
            "--env-file",
            str(self.env_file),
            "--file",
            str(ROOT / "compose.yaml"),
            "--file",
            str(self.override_file),
            *args,
        ]
        return run(cmd, check=check, timeout=timeout)

    def up(
        self,
        *,
        owner_bootstrap: bool = False,
        wait: bool = True,
        services: list[str] | None = None,
        check: bool = True,
        timeout: int = 420,
    ) -> subprocess.CompletedProcess[str]:
        self._write_compose_files(owner_bootstrap=owner_bootstrap)
        args = ["up", "-d"]
        if wait:
            args.append("--wait")
        if services:
            args.extend(services)
        res = self.compose(*args, check=False, timeout=timeout)
        if check and res.returncode != 0:
            db_logs = self.logs("db")[-2500:]
            be_logs = self.logs("backend")[-2500:]
            raise RuntimeError(
                f"compose up failed ({res.returncode}):\n{res.stderr[-1500:]}\n"
                f"--- db logs ---\n{db_logs}\n--- backend logs ---\n{be_logs}"
            )
        if res.returncode == 0 and (services is None or "frontend" in services):
            port_out = self.compose("port", "frontend", "8080").stdout.strip()
            self.host_port = int(port_out.rsplit(":", 1)[1])
        return res

    def down(self) -> None:
        if self.override_file.exists() and self.env_file.exists():
            self.compose("down", "--remove-orphans", check=False)

    def logs(self, service: str) -> str:
        return self.compose("logs", "--no-color", service, check=False).stdout

    def psql(self, sql: str) -> str:
        res = self.compose(
            "exec",
            "-T",
            "db",
            "psql",
            "-U",
            "florabase",
            "-d",
            "florabase",
            "-AtX",
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            sql,
        )
        return res.stdout.strip()

    def wait_exit(self, service: str, timeout: int = 120) -> int:
        cname = f"{self.tag}-{service}"
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            res = run(
                ["docker", "inspect", "-f", "{{.State.Status}} {{.State.ExitCode}}", cname],
                check=False,
            )
            if res.returncode == 0:
                parts = res.stdout.strip().split()
                if len(parts) == 2 and parts[0] == "exited":
                    return int(parts[1])
            time.sleep(0.5)
        raise RuntimeError(f"container {cname} did not exit within {timeout}s")

    def cleanup(self) -> None:
        self.down()
        self.root_sh("rm -rf /bind/data /bind/backup /bind/probe", check=False)
        shutil.rmtree(self.root, ignore_errors=True)


def capture_db_snapshot(stack: DisposableStack) -> dict[str, Any]:
    """Capture full content MD5s, schema metadata, functions, triggers, indexes, encoding & collation."""
    tables = [
        line.split("|")
        for line in stack.psql(
            "SELECT schemaname, tablename FROM pg_tables "
            "WHERE schemaname NOT IN ('pg_catalog', 'information_schema') "
            "ORDER BY schemaname, tablename"
        ).splitlines()
        if line
    ]
    row_counts: dict[str, int] = {}
    table_md5: dict[str, str] = {}
    for schema, table in tables:
        fq = f"{schema}.{table}"
        res = stack.psql(
            f"SELECT count(*)::text || '|' || "
            f"md5(coalesce(string_agg(r, E'\\n' ORDER BY r), '')) "
            f'FROM (SELECT to_jsonb(t)::text AS r FROM "{schema}"."{table}" AS t) sub'
        )
        cnt_s, digest = res.split("|", 1)
        row_counts[fq] = int(cnt_s)
        table_md5[fq] = digest

    def query_json_list(sql: str) -> list[str]:
        raw = stack.psql(f"SELECT coalesce(json_agg(v ORDER BY v), '[]'::json) FROM ({sql}) t(v)")
        return [str(x) for x in json.loads(raw)]

    indexes = query_json_list(
        "SELECT schemaname || '.' || tablename || '.' || indexname || '=' || indexdef "
        "FROM pg_indexes WHERE schemaname = 'public'"
    )
    raw_constraints = json.loads(
        stack.psql(
            "SELECT coalesce(json_agg(json_build_object("
            "'key', conrelid::regclass::text || '.' || conname || '(' || contype::text || ',valid=' || convalidated::text || ')', "
            "'def', pg_get_constraintdef(oid)"
            ") ORDER BY conrelid::regclass::text, conname), '[]'::json) "
            "FROM pg_constraint WHERE connamespace = 'public'::regnamespace"
        )
    )
    constraints = sorted(
        f"{item['key']}={normalize_constraint_def(item['def'])}" for item in raw_constraints
    )
    functions = query_json_list(
        "SELECT proname || '(' || pg_get_function_identity_arguments(p.oid) || ')=' || pg_get_functiondef(p.oid) "
        "FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace "
        "WHERE n.nspname = 'public'"
    )
    triggers = query_json_list(
        "SELECT tgrelid::regclass::text || '.' || tgname || '=' || pg_get_triggerdef(oid) "
        "FROM pg_trigger WHERE NOT tgisinternal "
        "AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace)"
    )
    columns = query_json_list(
        "SELECT table_name || '.' || column_name || '|' || data_type || '|' || udt_name || '|' || "
        "coalesce(column_default, '') || '|' || is_nullable "
        "FROM information_schema.columns WHERE table_schema = 'public'"
    )
    extensions = query_json_list("SELECT extname FROM pg_extension")
    db_meta = stack.psql(
        "SELECT pg_encoding_to_char(encoding) || '|' || datcollate || '|' || datctype "
        "FROM pg_database WHERE datname = current_database()"
    )
    ordered_names = json.loads(
        stack.psql(
            "SELECT coalesce(json_agg(scientific_name ORDER BY scientific_name), '[]'::json) "
            "FROM botanical_identities"
        )
    )
    major = int(stack.psql("SHOW server_version_num")) // 10000
    return {
        "major": major,
        "row_counts": row_counts,
        "table_md5": table_md5,
        "indexes": indexes,
        "constraints": constraints,
        "functions": functions,
        "triggers": triggers,
        "columns": columns,
        "extensions": extensions,
        "db_meta": db_meta,
        "ordered_names": ordered_names,
    }


def read_marker(stack: DisposableStack, filename: str = "installation.env") -> dict[str, str]:
    res = stack.root_sh(f"cat /bind/data/state/{filename}", check=False)
    if res.returncode != 0:
        return {}
    out: dict[str, str] = {}
    for line in res.stdout.splitlines():
        k, sep, v = line.partition("=")
        if sep:
            out[k] = v
    return out


def list_all_identities(client: Client) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    offset = 0
    while True:
        page = client.json(f"/api/v1/botanical-identities?limit=100&offset={offset}")
        batch = page["items"] if isinstance(page, dict) else page
        if not batch:
            break
        items.extend(batch)
        if isinstance(page, list) or len(batch) < 100:
            break
        offset += len(batch)
    return items


def beta17_scripts(directory: Path) -> Path:
    """Use the archived generator with its matching backend and fixtures."""
    archive = directory / "scripts.tar"
    run(["git", "-C", str(ROOT), "archive", "-o", str(archive), BETA17_TAG, "scripts"])
    with tarfile.open(archive) as source:
        source.extractall(directory, filter="data")

    # The data filter ignores directory modes. A restrictive umask can block
    # the non-root backend from traversing the read-only /golden mount.
    scripts = directory / "scripts"
    if scripts.is_symlink():
        raise ValueError("Expected a real scripts directory")
    for root, _, files in os.walk(scripts, followlinks=False):
        Path(root).chmod(0o755)
        for name in files:
            path = Path(root) / name
            info = path.lstat()
            if stat.S_ISREG(info.st_mode) and info.st_nlink == 1:
                path.chmod(0o644 | (info.st_mode & 0o111))
    return scripts


def seed_origin(stack: DisposableStack, scripts: Path, profile: str) -> dict[str, Any]:
    """Load the matching Golden dataset, extra photos, and 15 collation names on the origin stack."""
    pw = stack.db_password
    gen_cmd = (
        "python /golden/golden_dataset.py create-copy --copy golden_smoke && "
        f"python /golden/golden_dataset.py generate --copy golden_smoke --profile {profile} && "
        "cp -a /tmp/florabase-golden/golden_smoke/. /var/lib/florabase/data/media/ && "
        "pg_dump --format=custom --no-owner --no-privileges "
        f"postgresql://florabase:{pw}@db:5432/golden_smoke -f /tmp/g.dump && "
        "pg_restore --clean --if-exists --single-transaction --exit-on-error --no-owner --no-privileges "
        f"-d postgresql://florabase:{pw}@db:5432/florabase /tmp/g.dump && "
        "python /golden/golden_dataset.py retire-copy --copy golden_smoke"
    )
    stack.compose(
        "run",
        "--rm",
        "-T",
        "--no-deps",
        "-v",
        f"{scripts}:/golden:ro",
        "-e",
        f"FLORABASE_DATABASE_URL=postgresql+psycopg://florabase:{pw}@db:5432/florabase",
        "-e",
        "FLORABASE_DATABASE_DISPOSABLE=true",
        "-e",
        "FLORABASE_ENVIRONMENT=test",
        "-e",
        f"FLORABASE_CANONICAL_ORIGIN={ORIGIN}",
        "backend",
        "sh",
        "-ec",
        gen_cmd,
    )

    assert stack.host_port is not None
    client = Client(f"http://127.0.0.1:{stack.host_port}", ORIGIN)
    client.login(GOLDEN_OWNER_LOGIN, GOLDEN_OWNER_PASSWORD)
    seed_media(client)
    existing_names = {item["scientific_name"] for item in list_all_identities(client)}
    for name in COLLATION_NAMES:
        if name in existing_names:
            continue
        client.json(
            "/api/v1/botanical-identities",
            "POST",
            {"scientific_name": name},
            201,
        )

    items_before = list_all_identities(client)
    api_order_before = [
        item["scientific_name"]
        for item in items_before
        if item["scientific_name"] in COLLATION_NAMES
    ]
    media_before = snapshot_media(client)
    return {
        "media_before": media_before,
        "api_order_before": api_order_before,
    }


def verify_api_after(stack: DisposableStack, seeded: dict[str, Any]) -> list[str]:
    assert stack.host_port is not None
    client = Client(f"http://127.0.0.1:{stack.host_port}", ORIGIN)
    client.login(GOLDEN_OWNER_LOGIN, GOLDEN_OWNER_PASSWORD)

    items_after = list_all_identities(client)
    api_order_after = [
        item["scientific_name"]
        for item in items_after
        if item["scientific_name"] in COLLATION_NAMES
    ]
    media_after = snapshot_media(client)
    require(
        media_after == seeded["media_before"],
        "media/photo snapshot changed after conversion",
    )
    return api_order_after


def compare_snapshots(before: dict[str, Any], after: dict[str, Any]) -> None:
    """Compare full database content and schema strictly (captured before any post-conversion sign-in)."""
    require(before["major"] == 18, f"expected before major 18, got {before['major']}")
    require(after["major"] == 19, f"expected after major 19, got {after['major']}")
    require(
        before["db_meta"] == after["db_meta"],
        f"encoding/collation changed: {before['db_meta']} -> {after['db_meta']}",
    )
    require(
        before["extensions"] == after["extensions"],
        f"extensions changed: {before['extensions']} -> {after['extensions']}",
    )

    for key in ("indexes", "constraints", "functions", "triggers", "columns"):
        if before[key] != after[key]:
            only_before = sorted(set(before[key]) - set(after[key]))
            only_after = sorted(set(after[key]) - set(before[key]))
            raise RuntimeError(
                f"{key} differ after conversion!\n"
                f"Only before ({len(only_before)}): {only_before[:5]}\n"
                f"Only after ({len(only_after)}): {only_after[:5]}"
            )

    require(
        set(before["row_counts"]) == set(after["row_counts"]),
        f"table set changed: {set(before['row_counts']) ^ set(after['row_counts'])}",
    )
    for table in sorted(before["row_counts"]):
        require(
            before["row_counts"][table] == after["row_counts"][table],
            f"table {table} row count changed: before={before['row_counts'][table]}, after={after['row_counts'][table]}",
        )
        require(
            before["table_md5"][table] == after["table_md5"][table],
            f"table {table} content MD5 changed: before={before['table_md5'][table]}, after={after['table_md5'][table]}",
        )


def start_converted(
    stack: DisposableStack, snap18: dict[str, Any], timeout: int = 420
) -> dict[str, Any]:
    """Convert with the database alone, compare it with PostgreSQL 18, then start the rest.

    The comparison comes before the backend starts, because the backend then applies the
    migrations of the candidate, which may change the schema.
    """
    stack.up(services=["db"], timeout=timeout)
    snap19 = capture_db_snapshot(stack)
    compare_snapshots(snap18, snap19)
    stack.up(timeout=timeout)
    return snap19


def run_case_no_space(base_stack: DisposableStack, pg19_image: str, password: str) -> None:
    """Case 3 (no space): mount a tiny tmpfs just above the 18 folder size so free < 1.5x."""
    size_kb = int(
        base_stack.root_sh("du -sk /bind/data/postgres/18/docker | awk '{print $1}'").stdout.strip()
    )
    tmpfs_mb = max(40, (size_kb * 13 // 10) // 1024 + 8)
    cname = f"florabase-pg19-nospace-{secrets.token_hex(4)}"
    try:
        res = run(
            [
                "docker",
                "run",
                "--name",
                cname,
                "--network",
                "none",
                "--user",
                "0:0",
                "--entrypoint",
                "/bin/sh",
                "--tmpfs",
                f"/tight:rw,size={tmpfs_mb}m",
                "-v",
                f"{base_stack.root}/data:/src:ro",
                "-e",
                f"FLORABASE_DB_PASSWORD={password}",
                "-e",
                "FLORABASE_PG_ROOT=/tight",
                "-e",
                "FLORABASE_REFUSAL_BACKOFF_SECONDS=0",
                pg19_image,
                "-ec",
                "cp -a /src/. /tight/ && "
                "su -s /bin/sh postgres -c 'florabase-postgres-entrypoint postgres -c timezone=UTC'",
            ],
            check=False,
        )
        combined = res.stdout + res.stderr
        require(res.returncode != 0, f"no-space conversion unexpectedly succeeded:\n{combined}")
        require(
            "not enough free space" in combined,
            f"expected 'not enough free space' refusal, got:\n{combined}",
        )
    finally:
        run(["docker", "rm", "-f", cname], check=False)


def make_slow_wrapper(
    stack: DisposableStack,
    tool_name: str,
    ready_name: str,
    *,
    skip_when_arg: str = "",
    sleep_seconds: int = 30,
) -> Path:
    """Create a wrapper script mounted over /usr/local/bin/<tool_name> that signals ready and pauses."""
    wrapper = stack.root / f"wrap-{tool_name}"
    skip_clause = ""
    if skip_when_arg:
        skip_clause = (
            f'for a in "$@"; do if [ "$a" = "{skip_when_arg}" ]; then '
            f'echo "1; ok"; echo "2; ok"; exit 0; fi; done\n'
        )
    wrapper.write_text(
        f"#!/bin/sh\n{skip_clause}touch /tmp/probe/{ready_name}\nexec sleep {sleep_seconds}\n",
        encoding="utf-8",
    )
    wrapper.chmod(0o755)
    return wrapper


def wait_for_probe_file(path: Path, timeout: int = 60) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if path.exists():
            return
        time.sleep(0.2)
    raise RuntimeError(f"wrapper did not reach {path.name} within {timeout}s")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--postgres-image", default="florabase-pg19-phase1-dev:test")
    parser.add_argument("--backend-image", default="florabase-backend-phase1-dev:test")
    parser.add_argument("--frontend-image", default=BETA17_FRONTEND)
    parser.add_argument("--mode", choices=("smoke", "phase1"), default="smoke")
    parser.add_argument(
        "--origin",
        choices=("beta17", "official"),
        default="beta17",
        help="official: PostgreSQL 18.7 without the amd64-only beta.17 images (smoke mode only)",
    )
    parser.add_argument(
        "--only-cases",
        default="",
        help="Optional comma-separated case numbers to run (e.g. 1,4,8).",
    )
    args = parser.parse_args()
    if args.origin == "official" and args.mode != "smoke":
        parser.error("--origin official supports only --mode smoke")
    only_cases = {c.strip() for c in args.only_cases.split(",") if c.strip()}

    def want(case_num: str) -> bool:
        return not only_cases or case_num in only_cases

    started = time.monotonic()
    print(
        f"== PG 18 -> 19 conversion harness (mode={args.mode}, origin={args.origin}) ==", flush=True
    )
    if args.origin == "official":
        origin_postgres = build_official_origin()
        origin_backend = args.backend_image
    else:
        origin_postgres, origin_backend = BETA17_POSTGRES, BETA17_BACKEND
        for image in (BETA17_POSTGRES, BETA17_BACKEND, BETA17_FRONTEND):
            pull_required(image)
    ORIGIN_IMAGES.add(origin_postgres)

    password = f"pg19-smoke-{secrets.token_hex(12)}"
    stacks: list[DisposableStack] = []

    def new_stack(
        name: str,
        *,
        db_image: str = origin_postgres,
        backend_image: str = origin_backend,
        frontend_image: str = args.frontend_image,
        db_password: str = password,
    ) -> DisposableStack:
        st = DisposableStack(
            name,
            db_image=db_image,
            backend_image=backend_image,
            frontend_image=frontend_image,
            db_password=db_password,
            helper_image=origin_backend,
        )
        stacks.append(st)
        return st

    try:
        # --- Build the origin baseline ---
        t0 = time.monotonic()
        base = new_stack("beta17-base")
        base.up(owner_bootstrap=False)
        with tempfile.TemporaryDirectory(prefix="florabase-origin-") as directory:
            scripts, profile = ROOT / "scripts", "smoke"
            if args.origin == "beta17":
                scripts, profile = beta17_scripts(Path(directory)), "comprehensive"
            seeded = seed_origin(base, scripts, profile)
        snap18 = capture_db_snapshot(base)
        populated_tables = sum(1 for c in snap18["row_counts"].values() if c > 0)
        require(
            populated_tables >= 40,
            f"expected golden {profile} dataset to populate >=40 tables, got {populated_tables}",
        )
        marker18 = read_marker(base)
        require(marker18.get("FLORABASE_PG_MAJOR") == "18", f"unexpected beta17 marker: {marker18}")
        base.down()
        print(
            f"PASS baseline {args.origin} golden {profile} seeded "
            f"({populated_tables}/{len(snap18['row_counts'])} tables populated, {time.monotonic() - t0:.1f}s)",
            flush=True,
        )

        # --- Case 1 + Case 9: Published beta.17 -> Candidate PG 19 ---
        if want("1") or want("8") or want("9"):
            t1 = time.monotonic()
            c1 = new_stack("case1", db_image=args.postgres_image, backend_image=args.backend_image)
            c1.copy_data_from(base)
            # Every table (including auth_sessions) must match before any sign-in or migration.
            snap19 = start_converted(c1, snap18)
            conv_log = c1.logs("db")
            marker19 = read_marker(c1)
            marker18_bak = read_marker(c1, "installation.env.pg18")
            require(
                marker19.get("FLORABASE_INSTALLATION_ID")
                == marker18.get("FLORABASE_INSTALLATION_ID"),
                f"installation id changed: {marker18} -> {marker19}",
            )
            require(
                marker19.get("FLORABASE_PG_MAJOR") == "19", f"marker not updated to 19: {marker19}"
            )
            require(marker18_bak == marker18, f"installation.env.pg18 mismatch: {marker18_bak}")
            api_order_after = verify_api_after(c1, seeded)

            # Case 9: Collation / sort order check (report differences if any without adjusting test!)
            if snap18["ordered_names"] != snap19["ordered_names"]:
                print(
                    "COLLATION ORDER DIFFERENCE DETECTED (SQL ORDER BY scientific_name):",
                    flush=True,
                )
                print("  PG 18.7 (Alpine 3.24):", snap18["ordered_names"], flush=True)
                print("  PG 19.0 (Alpine 3.25):", snap19["ordered_names"], flush=True)
                raise RuntimeError("Collation order changed between PG 18.7 and PG 19.0")
            if seeded["api_order_before"] != api_order_after:
                print("COLLATION ORDER DIFFERENCE DETECTED (API list):", flush=True)
                print("  PG 18.7:", seeded["api_order_before"], flush=True)
                print("  PG 19.0:", api_order_after, flush=True)
                raise RuntimeError("API order changed between PG 18.7 and PG 19.0")
            print(
                f"PASS case 1 & case 9: {args.origin} golden -> PG 19 (all {len(snap18['row_counts'])} tables MD5 + schema + photos + collation, {time.monotonic() - t1:.1f}s)",
                flush=True,
            )
            print("--- normal conversion db log ---", flush=True)
            for line in conv_log.splitlines():
                if "florabase-db:" in line:
                    print(" ", line, flush=True)
            print("--- end normal conversion db log ---", flush=True)

            # --- Case 8: Second start of converted installation ---
            t8 = time.monotonic()
            completed_before = c1.root_sh(
                "cat /bind/data/postgres/upgrade-18-to-19/completed.env"
            ).stdout
            dumps_before = c1.root_sh("ls -1 /bind/data/postgres/upgrade-18-to-19/*.dump").stdout
            c1.down()
            cd18_before = c1.controldata(args.postgres_image, "postgres/18/docker")
            cd19_before = c1.controldata(args.postgres_image, "postgres/19/docker")
            require(
                cd18_before.get("Database cluster state") == "shut down",
                f"PG 18 not shut down before 2nd start: {cd18_before.get('Database cluster state')}",
            )
            c1.up()
            completed_after = c1.root_sh(
                "cat /bind/data/postgres/upgrade-18-to-19/completed.env"
            ).stdout
            dumps_after = c1.root_sh("ls -1 /bind/data/postgres/upgrade-18-to-19/*.dump").stdout
            marker19_after = read_marker(c1)
            c1.down()
            cd18_after = c1.controldata(args.postgres_image, "postgres/18/docker")
            cd19_after = c1.controldata(args.postgres_image, "postgres/19/docker")
            require(completed_before == completed_after, "completed.env changed on second start")
            require(dumps_before == dumps_after, "new dump created on second start")
            require(marker19_after == marker19, "installation.env changed on second start")
            require(
                cd18_before.get("Latest checkpoint location")
                == cd18_after.get("Latest checkpoint location"),
                "PG 18 checkpoint changed on second start",
            )
            require(
                cd18_after.get("Database cluster state") == "shut down",
                f"PG 18 state changed on second start: {cd18_after.get('Database cluster state')}",
            )
            require(
                cd19_before.get("Database system identifier")
                == cd19_after.get("Database system identifier"),
                "PG 19 system identifier changed on second start",
            )
            print(
                f"PASS case 8: second start idempotent (18 ckpt/state + 19 id + completed.env unchanged, {time.monotonic() - t8:.1f}s)",
                flush=True,
            )

        # --- Case 4 (WAL-only write + kill on 18 -> 19, Finding 1 — in BOTH smoke and phase1) ---
        if want("4") or args.mode == "smoke":
            t4k = time.monotonic()
            c4k = new_stack(
                "case4-kill", db_image=args.postgres_image, backend_image=args.backend_image
            )
            c4k.copy_data_from(base)
            c4k.up()
            c4k.down()
            # Go back to beta.17, insert a row, and SIGKILL within seconds (same checkpoint, state='in production').
            c4k.root_sh(
                "cp -a /bind/data/state/installation.env.pg18 /bind/data/state/installation.env"
            )
            c4k.db_image = origin_postgres
            c4k.backend_image = origin_backend
            c4k.up()
            assert c4k.host_port is not None
            cl18k = Client(f"http://127.0.0.1:{c4k.host_port}", ORIGIN)
            cl18k.login(GOLDEN_OWNER_LOGIN, GOLDEN_OWNER_PASSWORD)
            cl18k.json(
                "/api/v1/botanical-identities",
                "POST",
                {"scientific_name": "Killtesta walonly"},
                201,
            )
            run(["docker", "kill", "-s", "KILL", f"{c4k.tag}-db"])
            c4k.down()
            cd18_kill = c4k.controldata(args.postgres_image, "postgres/18/docker")
            require(
                cd18_kill.get("Database cluster state") != "shut down",
                f"expected unclean PG 18 state after kill, got {cd18_kill.get('Database cluster state')}",
            )
            c4k.db_image = args.postgres_image
            c4k.backend_image = args.backend_image
            c4k.up()
            found_k = c4k.psql(
                "SELECT count(*) FROM botanical_identities WHERE scientific_name = 'Killtesta walonly'"
            )
            require(
                found_k == "1", f"Finding 1 failed: WAL-only row missing on 19 (count={found_k})"
            )
            sup_k = c4k.root_sh("ls -d /bind/data/postgres/19/docker.superseded-*").stdout.strip()
            require(
                bool(sup_k),
                "Finding 1 failed: earlier 19/docker was not renamed to docker.superseded-*",
            )
            c4k.down()
            print(
                f"PASS case 4 (Finding 1 WAL-only kill): new row present, superseded={sup_k} ({time.monotonic() - t4k:.1f}s)",
                flush=True,
            )

        # --- Case 3 (no space — in BOTH smoke and phase1) ---
        if want("3"):
            t3ns = time.monotonic()
            run_case_no_space(base, args.postgres_image, password)
            print(
                f"PASS case 3 (no space): refused cleanly ({time.monotonic() - t3ns:.1f}s)",
                flush=True,
            )

        # --- Case 2: Real external SIGKILL while pg_restore (and pg_dump/initdb in phase1) is running ---
        if want("2"):
            live_kill_tools = (
                [("pg_restore", "--list")]
                if args.mode == "smoke"
                else [("pg_dump", ""), ("initdb", ""), ("pg_restore", "--list")]
            )
            for tool_name, skip_arg in live_kill_tools:
                tk = time.monotonic()
                ck = new_stack(
                    f"kill-{tool_name.replace('_', '')}",
                    db_image=args.postgres_image,
                    backend_image=args.backend_image,
                )
                ck.copy_data_from(base)
                ready_name = f"in_{tool_name}"
                wrapper = make_slow_wrapper(ck, tool_name, ready_name, skip_when_arg=skip_arg)
                ck.extra_db_volumes = [
                    f"{wrapper}:/usr/local/bin/{tool_name}:ro",
                    f"{ck.probe_dir}:/tmp/probe",
                ]
                ck.up(wait=False, services=["db"])
                wait_for_probe_file(ck.probe_dir / ready_name, timeout=60)
                run(["docker", "kill", "-s", "KILL", f"{ck.tag}-db"])
                code = ck.wait_exit("db", timeout=30)
                require(
                    code == 137, f"expected 137 on external kill during {tool_name}, got {code}"
                )
                ck.down()
                ck.extra_db_volumes = []
                start_converted(ck, snap18)
                verify_api_after(ck, seeded)
                ck.down()
                print(
                    f"PASS case 2 (real external SIGKILL during {tool_name}): recovered cleanly ({time.monotonic() - tk:.1f}s)",
                    flush=True,
                )

        if args.mode == "phase1":
            # --- Case 2 (real docker stop during slow restore & slow dump — Finding 4) ---
            if want("2"):
                for tool_name, skip_arg in (("pg_restore", "--list"), ("pg_dump", "")):
                    ts = time.monotonic()
                    cs = new_stack(
                        f"stop-{tool_name.replace('_', '')}",
                        db_image=args.postgres_image,
                        backend_image=args.backend_image,
                    )
                    cs.copy_data_from(base)
                    ready_name = f"stop_{tool_name}"
                    wrapper = make_slow_wrapper(
                        cs, tool_name, ready_name, skip_when_arg=skip_arg, sleep_seconds=25
                    )
                    cs.extra_db_volumes = [
                        f"{wrapper}:/usr/local/bin/{tool_name}:ro",
                        f"{cs.probe_dir}:/tmp/probe",
                    ]
                    cs.up(wait=False, services=["db"])
                    wait_for_probe_file(cs.probe_dir / ready_name, timeout=60)
                    t_stop = time.monotonic()
                    run(["docker", "stop", f"{cs.tag}-db"])
                    stop_elapsed = time.monotonic() - t_stop
                    code = cs.wait_exit("db", timeout=15)
                    logs = cs.logs("db")
                    require(
                        stop_elapsed < 8.0,
                        f"Finding 4 failed: docker stop during {tool_name} took {stop_elapsed:.1f}s (>=8s)",
                    )
                    require(
                        code in (130, 143),
                        f"Finding 4 failed: expected clean signal exit 130/143 during {tool_name}, got {code}\n{logs}",
                    )
                    require(
                        "received SIG" in logs, f"missing signal log during {tool_name}:\n{logs}"
                    )
                    cs.down()
                    if tool_name == "pg_dump":
                        cd18_stop = cs.controldata(args.postgres_image, "postgres/18/docker")
                        require(
                            cd18_stop.get("Database cluster state") == "shut down",
                            f"Finding 4 failed: PG 18 not shut down after docker stop during pg_dump: {cd18_stop.get('Database cluster state')}",
                        )
                        require(
                            cs.root_sh(
                                "test -f /bind/data/postgres/18/docker/postmaster.pid", check=False
                            ).returncode
                            != 0,
                            "postmaster.pid remained after clean docker stop during pg_dump",
                        )
                    cs.extra_db_volumes = []
                    start_converted(cs, snap18)
                    cs.down()
                    print(
                        f"PASS case 2 (Finding 4 real docker stop during {tool_name}: {stop_elapsed:.2f}s, exit={code}): recovered ({time.monotonic() - ts:.1f}s)",
                        flush=True,
                    )

                # --- Case 2 (real docker stop during PG 18 startup/recovery — Sec 2.2) ---
                tsr = time.monotonic()
                csr = new_stack(
                    "stop-pg18-recovery",
                    db_image=args.postgres_image,
                    backend_image=args.backend_image,
                )
                csr.copy_data_from(base)
                pg_ctl_real = csr.probe_dir / "pg_ctl.real"
                run(
                    [
                        "docker",
                        "run",
                        "--rm",
                        "--entrypoint",
                        "/bin/sh",
                        "-v",
                        f"{csr.probe_dir}:/out",
                        args.postgres_image,
                        "-c",
                        "cp /opt/postgresql-18/bin/pg_ctl /out/pg_ctl.real && chmod 0755 /out/pg_ctl.real",
                    ]
                )
                pg_ctl_wrap = csr.root / "slow_pg_ctl"
                pg_ctl_wrap.write_text(
                    "#!/bin/sh\n"
                    "is_start=0\n"
                    'for a in "$@"; do [ "$a" = "start" ] && is_start=1; done\n'
                    'if [ "$is_start" = "1" ]; then\n'
                    '  /tmp/pg_ctl.real "$@"\n'
                    "  touch /tmp/probe/stop_pg18_recovery\n"
                    "  exec sleep 25\n"
                    "fi\n"
                    'exec /tmp/pg_ctl.real "$@"\n',
                    encoding="utf-8",
                )
                pg_ctl_wrap.chmod(0o755)
                csr.extra_db_volumes = [
                    f"{pg_ctl_real}:/tmp/pg_ctl.real:ro",
                    f"{pg_ctl_wrap}:/opt/postgresql-18/bin/pg_ctl:ro",
                    f"{csr.probe_dir}:/tmp/probe",
                ]
                csr.up(wait=False, services=["db"])
                wait_for_probe_file(csr.probe_dir / "stop_pg18_recovery", timeout=60)
                t_stop_r = time.monotonic()
                run(["docker", "stop", f"{csr.tag}-db"])
                stop_r_elapsed = time.monotonic() - t_stop_r
                code_r = csr.wait_exit("db", timeout=15)
                logs_r = csr.logs("db")
                require(
                    stop_r_elapsed < 8.0,
                    f"Sec 2.2 failed: docker stop during PG 18 recovery took {stop_r_elapsed:.1f}s (>=8s)",
                )
                require(
                    code_r in (130, 143),
                    f"Sec 2.2 failed: expected clean signal exit 130/143 during PG 18 recovery, got {code_r}\n{logs_r}",
                )
                require(
                    "received SIG" in logs_r, f"missing signal log during PG 18 recovery:\n{logs_r}"
                )
                csr.down()
                cd18_r = csr.controldata(args.postgres_image, "postgres/18/docker")
                require(
                    cd18_r.get("Database cluster state") == "shut down",
                    f"Sec 2.2 failed: PG 18 not shut down after docker stop during recovery: {cd18_r.get('Database cluster state')}",
                )
                require(
                    csr.root_sh(
                        "test -f /bind/data/postgres/18/docker/postmaster.pid", check=False
                    ).returncode
                    != 0,
                    "postmaster.pid remained after clean docker stop during recovery",
                )
                csr.extra_db_volumes = []
                start_converted(csr, snap18)
                csr.down()
                print(
                    f"PASS case 2 (Sec 2.2 real docker stop during PG 18 recovery: {stop_r_elapsed:.2f}s, exit={code_r}): recovered ({time.monotonic() - tsr:.1f}s)",
                    flush=True,
                )

                # --- Case 2 (boundary hooks: before-rename, before-completed, kill-between-marker-writes) ---
                for fault in ("before-rename", "before-completed", "kill-between-marker-writes"):
                    tf = time.monotonic()
                    cf = new_stack(
                        f"fault-{fault}",
                        db_image=args.postgres_image,
                        backend_image=args.backend_image,
                    )
                    cf.copy_data_from(base)
                    cf.enable_fault_sentinel = True
                    pg19_sys_before_restart = ""
                    if fault == "kill-between-marker-writes":
                        cf.backend_fault = fault
                        # The backend migrates before this fault stops it: compare first.
                        cf.up(services=["db"])
                        compare_snapshots(snap18, capture_db_snapshot(cf))
                        cf.up(wait=False, services=["db", "backend"])
                        code = cf.wait_exit("backend", timeout=120)
                        require(
                            code in (1, 137), f"expected backend kill exit for {fault}, got {code}"
                        )
                        require(
                            read_marker(cf).get("FLORABASE_PG_MAJOR") == "18",
                            "marker should still be 18 after kill-between-marker-writes",
                        )
                        require(
                            bool(read_marker(cf, "installation.env.pg18")),
                            "installation.env.pg18 should exist after kill-between-marker-writes",
                        )
                        cf.down()
                        pg19_sys_before_restart = cf.controldata(
                            args.postgres_image, "postgres/19/docker"
                        ).get("Database system identifier", "")
                        require(
                            bool(pg19_sys_before_restart), "missing PG 19 system id before restart"
                        )
                    else:
                        cf.db_fault = fault
                        cf.up(wait=False, services=["db"])
                        code = cf.wait_exit("db", timeout=120)
                        require(code == 137, f"expected db exit 137 for {fault}, got {code}")
                        cf.down()
                    cf.db_fault = ""
                    cf.backend_fault = ""
                    cf.enable_fault_sentinel = False
                    if fault == "kill-between-marker-writes":
                        cf.up()
                    else:
                        start_converted(cf, snap18)
                    verify_api_after(cf, seeded)
                    cf.down()
                    if fault == "kill-between-marker-writes":
                        sup = cf.root_sh(
                            "ls -d /bind/data/postgres/19/docker.superseded-* 2>/dev/null || true"
                        ).stdout.strip()
                        require(not sup, f"unexpected re-conversion after marker-write kill: {sup}")
                        pg19_sys_after = cf.controldata(
                            args.postgres_image, "postgres/19/docker"
                        ).get("Database system identifier", "")
                        require(
                            pg19_sys_after == pg19_sys_before_restart,
                            f"PG 19 system id changed after marker-write kill: {pg19_sys_before_restart} -> {pg19_sys_after}",
                        )
                    print(
                        f"PASS case 2 ({fault}): recovered cleanly ({time.monotonic() - tf:.1f}s)",
                        flush=True,
                    )

            # --- Case 3 (remaining refusal cases + Findings 2 & 3) ---
            if want("3"):
                # Finding 2 & 3: 3 failed restores -> REFUSED line, 18 shut down, <=1 work dump, 0 dated dumps
                tf3 = time.monotonic()
                cf3 = new_stack(
                    "case3-fail-restore",
                    db_image=args.postgres_image,
                    backend_image=args.backend_image,
                )
                cf3.copy_data_from(base)
                bad_restore = cf3.root / "bad_pg_restore"
                bad_restore.write_text(
                    "#!/bin/sh\n"
                    'for a in "$@"; do [ "$a" = "--list" ] && exec /bin/sh -c "echo 1; echo 2"; done\n'
                    'echo "simulated pg_restore failure" >&2\nexit 1\n',
                    encoding="utf-8",
                )
                bad_restore.chmod(0o755)
                cf3.extra_db_volumes = [f"{bad_restore}:/usr/local/bin/pg_restore:ro"]
                for attempt in range(3):
                    cf3.up(wait=False, services=["db"])
                    code = cf3.wait_exit("db", timeout=90)
                    logs = cf3.logs("db")
                    require(
                        code != 0, f"failed-restore attempt {attempt + 1} unexpectedly succeeded"
                    )
                    require(
                        "REFUSED:" in logs and "pg_restore" in logs and "intact" in logs,
                        f"Finding 2 failed on restore failure:\n{logs}",
                    )
                    cf3.down()
                    time.sleep(1.1)
                work_files = cf3.root_sh(
                    "ls -1 /bind/data/postgres/upgrade-18-to-19/in-progress.dump* 2>/dev/null || true"
                ).stdout.splitlines()
                dated_files = cf3.root_sh(
                    "ls -1 /bind/data/postgres/upgrade-18-to-19/florabase-pg18-*.dump 2>/dev/null || true"
                ).stdout.splitlines()
                require(
                    len(work_files) <= 1,
                    f"Finding 3 failed: expected <=1 work file, got {work_files}",
                )
                require(
                    len(dated_files) == 0,
                    f"Finding 3 failed: expected 0 dated dumps, got {dated_files}",
                )
                print(
                    f"PASS case 3 (Findings 2 & 3: 3 failed restores -> REFUSED + {len(work_files)} work file, 0 dated dumps, {time.monotonic() - tf3:.1f}s)",
                    flush=True,
                )

                # Finding 2: damaged table heap file causes pg_dump to fail -> 18 cleanly shut down, REFUSED printed
                tdt = time.monotonic()
                cdt = new_stack(
                    "case3-damaged-table",
                    db_image=args.postgres_image,
                    backend_image=args.backend_image,
                )
                cdt.copy_data_from(base)
                cdt.db_image, cdt.backend_image = origin_postgres, origin_backend
                cdt.up(services=["db"])
                relpath = cdt.psql("SELECT pg_relation_filepath('botanical_identities')")
                cdt.down()
                cdt.root_sh(
                    f"dd if=/dev/urandom of=/bind/data/postgres/18/docker/{relpath} bs=8192 count=1 conv=notrunc 2>/dev/null"
                )
                cdt.db_image, cdt.backend_image = args.postgres_image, args.backend_image
                cdt.refusal_backoff = "1"
                t_fail = time.monotonic()
                cdt.up(wait=False, services=["db"])
                code = cdt.wait_exit("db", timeout=90)
                logs = cdt.logs("db")
                cdt.down()
                require(code != 0, "damaged table file unexpectedly converted")
                require(
                    "REFUSED:" in logs and "pg_dump" in logs and "intact" in logs,
                    f"Finding 2 failed on damaged table pg_dump:\n{logs}",
                )
                cd18_dt = cdt.controldata(args.postgres_image, "postgres/18/docker")
                require(
                    cd18_dt.get("Database cluster state") == "shut down",
                    f"Finding 2 failed: PG 18 left in state '{cd18_dt.get('Database cluster state')}' after failing pg_dump",
                )
                require(
                    cdt.root_sh(
                        "test -f /bind/data/postgres/18/docker/postmaster.pid", check=False
                    ).returncode
                    != 0,
                    "Finding 2 failed: postmaster.pid left behind after failing pg_dump",
                )
                print(
                    f"PASS case 3 (Finding 2 damaged table file -> pg_dump failed, PG 18 shut down cleanly, REFUSED printed, {time.monotonic() - tdt:.1f}s)",
                    flush=True,
                )

                for subcase in (
                    "wrong-password",
                    "damaged-pgversion",
                    "unknown-revision",
                    "foreign-id",
                ):
                    t3 = time.monotonic()
                    c3 = new_stack(
                        f"case3-{subcase}",
                        db_image=args.postgres_image,
                        backend_image=args.backend_image,
                        db_password="wrong-password-test"
                        if subcase == "wrong-password"
                        else password,
                    )
                    c3.copy_data_from(base)
                    if subcase == "damaged-pgversion":
                        c3.root_sh("printf 'corrupt' > /bind/data/postgres/18/docker/PG_VERSION")
                    elif subcase == "foreign-id":
                        c3.root_sh(
                            "sed -i 's/^FLORABASE_PG_SYSTEM_ID=.*/FLORABASE_PG_SYSTEM_ID=1111111111111111111/' "
                            "/bind/data/state/installation.env"
                        )
                    elif subcase == "unknown-revision":
                        c3.db_image, c3.backend_image = origin_postgres, origin_backend
                        c3.up(services=["db"])
                        c3.psql("UPDATE alembic_version SET version_num = '20261220_0063'")
                        c3.down()
                        c3.db_image, c3.backend_image = args.postgres_image, args.backend_image

                    c3.up(wait=False, services=["db"])
                    code = c3.wait_exit("db", timeout=60)
                    logs = c3.logs("db")
                    require(code != 0, f"case 3 ({subcase}) unexpectedly succeeded:\n{logs}")
                    require(
                        "REFUSED:" in logs, f"case 3 ({subcase}) missing REFUSED message:\n{logs}"
                    )
                    c3.down()

                    if subcase != "damaged-pgversion":
                        if subcase == "foreign-id":
                            c3.root_sh(
                                f"sed -i 's/^FLORABASE_PG_SYSTEM_ID=.*/FLORABASE_PG_SYSTEM_ID={marker18['FLORABASE_PG_SYSTEM_ID']}/' "
                                "/bind/data/state/installation.env"
                            )
                        c3.db_password = password
                        c3.db_image, c3.backend_image = origin_postgres, origin_backend
                        c3.up(services=["db"])
                        require(
                            int(c3.psql("SHOW server_version_num")) // 10000 == 18,
                            f"beta.17 failed to restart after {subcase}",
                        )
                        c3.down()
                    print(
                        f"PASS case 3 ({subcase}): refused & beta.17 intact ({time.monotonic() - t3:.1f}s)",
                        flush=True,
                    )

            # --- Case 4 (Trap 1 clean stop: 18 -> 19 -> back to 18 -> write -> clean stop -> 19) ---
            if want("4"):
                t4 = time.monotonic()
                c4 = new_stack(
                    "case4-clean", db_image=args.postgres_image, backend_image=args.backend_image
                )
                c4.copy_data_from(base)
                c4.up()
                c4.down()
                c4.root_sh(
                    "cp -a /bind/data/state/installation.env.pg18 /bind/data/state/installation.env"
                )
                c4.db_image, c4.backend_image = origin_postgres, origin_backend
                c4.up()
                assert c4.host_port is not None
                cl18 = Client(f"http://127.0.0.1:{c4.host_port}", ORIGIN)
                cl18.login(GOLDEN_OWNER_LOGIN, GOLDEN_OWNER_PASSWORD)
                cl18.json(
                    "/api/v1/botanical-identities",
                    "POST",
                    {"scientific_name": "Traponea rediviva"},
                    201,
                )
                c4.down()
                c4.db_image, c4.backend_image = args.postgres_image, args.backend_image
                c4.up()
                found_row = c4.psql(
                    "SELECT count(*) FROM botanical_identities WHERE scientific_name = 'Traponea rediviva'"
                )
                require(
                    found_row == "1", f"Trap 1 clean failed: new row missing (count={found_row})"
                )
                superseded = c4.root_sh(
                    "ls -d /bind/data/postgres/19/docker.superseded-*"
                ).stdout.strip()
                require(bool(superseded), "Trap 1 clean failed: earlier 19/docker not renamed")
                # Also confirm both completed dumps are preserved (never deleted).
                dated_dumps = c4.root_sh(
                    "ls -1 /bind/data/postgres/upgrade-18-to-19/florabase-pg18-*.dump"
                ).stdout.splitlines()
                require(
                    len(dated_dumps) == 2,
                    f"expected 2 completed dumps preserved, got {dated_dumps}",
                )
                c4.down()
                print(
                    f"PASS case 4 (Trap 1 clean): new row present, 2 completed dumps kept, superseded={superseded} ({time.monotonic() - t4:.1f}s)",
                    flush=True,
                )

            # --- Case 5 (Trap 2: unclean stop with and without init: true) ---
            for use_init in (False, True) if want("5") else ():
                t5 = time.monotonic()
                c5 = new_stack(
                    f"case5-init-{str(use_init).lower()}",
                    db_image=origin_postgres,
                    backend_image=origin_backend,
                )
                c5.copy_data_from(base)
                c5.up(services=["db"])
                run(["docker", "kill", "-s", "KILL", f"{c5.tag}-db"])
                c5.down()
                require(
                    c5.root_sh(
                        "test -f /bind/data/postgres/18/docker/postmaster.pid", check=False
                    ).returncode
                    == 0,
                    "postmaster.pid was not left behind after SIGKILL",
                )
                c5.db_image, c5.backend_image = args.postgres_image, args.backend_image
                c5.db_init = use_init
                if not use_init:
                    start_converted(c5, snap18)
                    c5.down()
                    print(
                        f"PASS case 5 (unclean stop, init=False): converted cleanly ({time.monotonic() - t5:.1f}s)",
                        flush=True,
                    )
                else:
                    c5.up(wait=False, services=["db"])
                    code = c5.wait_exit("db", timeout=60)
                    logs = c5.logs("db")
                    require(
                        code != 0, f"expected refusal with init=True after unclean stop:\n{logs}"
                    )
                    require(
                        "postmaster.pid" in logs, f"expected postmaster.pid remedy, got:\n{logs}"
                    )
                    require(
                        c5.root_sh(
                            "test -f /bind/data/postgres/18/docker/postmaster.pid", check=False
                        ).returncode
                        == 0,
                        "postmaster.pid must never be deleted",
                    )
                    c5.down()
                    print(
                        f"PASS case 5 (unclean stop, init=True): refused safely with remedy ({time.monotonic() - t5:.1f}s)",
                        flush=True,
                    )

            # --- Case 6 (>3 minute conversion with docker compose up -d --wait) ---
            if want("6"):
                t6 = time.monotonic()
                c6 = new_stack(
                    "case6-slow", db_image=args.postgres_image, backend_image=args.backend_image
                )
                c6.copy_data_from(base)
                c6.enable_fault_sentinel = True
                c6.db_fault = "sleep-seconds=190"
                start_converted(c6, snap18)
                elapsed6 = time.monotonic() - t6
                require(elapsed6 >= 190.0, f"expected >3m conversion, took {elapsed6:.1f}s")
                verify_api_after(c6, seeded)
                c6.down()
                print(
                    f"PASS case 6 (>3m conversion healthy with --wait): {elapsed6:.1f}s", flush=True
                )

            # --- Case 7 (new 19 install + mixed backend/db + Finding 8 custom settings warnings) ---
            if want("7"):
                t7 = time.monotonic()
                c7_new = new_stack(
                    "case7-new19", db_image=args.postgres_image, backend_image=args.backend_image
                )
                c7_new.up(owner_bootstrap=True)
                require(
                    int(c7_new.psql("SHOW server_version_num")) // 10000 == 19,
                    "new install not PG 19",
                )
                require(
                    read_marker(c7_new).get("FLORABASE_PG_MAJOR") == "19",
                    "new install marker not 19",
                )
                c7_new.down()

                c7_new_be = new_stack(
                    "case7-newbe-olddb", db_image=origin_postgres, backend_image=args.backend_image
                )
                c7_new_be.copy_data_from(base)
                c7_new_be.up()
                verify_api_after(c7_new_be, seeded)
                c7_new_be.down()

                c7_old_be = new_stack(
                    "case7-oldbe-newdb", db_image=args.postgres_image, backend_image=origin_backend
                )
                c7_old_be.copy_data_from(base)
                c7_old_be.up(wait=False, services=["db", "backend"])
                code = c7_old_be.wait_exit("backend", timeout=120)
                require(code != 0, "old backend unexpectedly accepted converted PG 19 cluster")
                require(
                    read_marker(c7_old_be).get("FLORABASE_PG_MAJOR") == "18",
                    "old backend modified marker on refusal",
                )
                c7_old_be.down()

                # Finding 8: custom postgresql.conf, pg_hba.conf, and ALTER DATABASE SET warnings
                c8w = new_stack(
                    "case7-warnings", db_image=origin_postgres, backend_image=origin_backend
                )
                c8w.copy_data_from(base)
                c8w.up(services=["db"])
                c8w.psql("ALTER DATABASE florabase SET work_mem = '8MB'")
                c8w.down()
                c8w.root_sh(
                    "echo \"maintenance_work_mem = '96MB'\" >> /bind/data/postgres/18/docker/postgresql.conf && "
                    "echo 'host all all 192.0.2.1/32 scram-sha-256' >> /bind/data/postgres/18/docker/pg_hba.conf"
                )
                c8w.db_image, c8w.backend_image = args.postgres_image, args.backend_image
                c8w.up()
                wlogs = c8w.logs("db")
                require(
                    "maintenance_work_mem" in wlogs,
                    f"Finding 8: postgresql.conf warning missing:\n{wlogs}",
                )
                require(
                    "work_mem" in wlogs, f"Finding 8: ALTER DATABASE SET warning missing:\n{wlogs}"
                )
                require(
                    "8MB" not in wlogs,
                    f"Sec 2.4: ALTER DATABASE SET value must not be printed:\n{wlogs}",
                )
                require(
                    "custom pg_hba.conf rules" in wlogs,
                    f"Finding 8: pg_hba.conf warning missing:\n{wlogs}",
                )
                require(
                    "192.0.2.1" not in wlogs,
                    f"Finding 8: pg_hba.conf line was leaked in logs:\n{wlogs}",
                )
                c8w.down()
                print(
                    f"PASS case 7 (+ Finding 8 custom settings warnings): ({time.monotonic() - t7:.1f}s)",
                    flush=True,
                )

        total = time.monotonic() - started
        print(
            f"ALL PG 18 -> 19 CHECKS PASSED (mode={args.mode}, origin={args.origin}, total={total:.1f}s)",
            flush=True,
        )
        return 0
    finally:
        for st in reversed(stacks):
            st.cleanup()
        if args.origin == "official":
            run(["docker", "image", "rm", origin_postgres], check=False)


if __name__ == "__main__":
    raise SystemExit(main())
