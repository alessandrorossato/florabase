#!/usr/bin/env python3
"""Unattended PostgreSQL 18 -> 19 automatic conversion smoke and Phase 1 verification harness.

Starts from the published v0.1.0-beta.17 images by exact digest, never from a simulated PG 18.
Uses only uniquely named disposable containers, networks and temporary host directories.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(ROOT / "scripts"))

from smoke_beta_runtime_client import Client, seed as seed_media, snapshot as snapshot_media  # noqa: E402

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

FOLDER_SETUP = (
    "mkdir -p /bind/data/postgres /bind/data/media /bind/data/state /bind/backup/pre-upgrade && "
    "chmod a+rx /bind/data && chmod a+x /bind/backup && "
    "chown 70:70 /bind/data/postgres && chmod 0700 /bind/data/postgres && "
    "chown 10001:10001 /bind/data/media /bind/data/state /bind/backup/pre-upgrade && "
    "chmod 0700 /bind/data/media /bind/backup/pre-upgrade && chmod 0755 /bind/data/state"
)
ORIGIN = "https://pg19-smoke.example.invalid"
OWNER_LOGIN = "pg19-owner"
OWNER_PASSWORD = "correct-horse-battery-staple-pg19"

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
    timeout: int = 300,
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
        self.data_dir.mkdir(mode=0o755)
        self.backup_dir.mkdir(mode=0o755)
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
        self.db_tmpfs_size: str = ""
        self.enable_fault_sentinel: bool = False
        self.refusal_backoff: str = "0"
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
            f"TZ=UTC",
            f"FLORABASE_DB_PASSWORD={self.db_password}",
            f"FLORABASE_REFUSAL_BACKOFF_SECONDS={self.refusal_backoff}",
        ]
        if self.db_fault:
            db_env.append(f"FLORABASE_UPGRADE_TEST_FAULT={self.db_fault}")
        db_vols = [f"{self.data_dir}:/var/lib/postgresql"]
        if self.enable_fault_sentinel:
            db_vols.append(f"{self.sentinel}:/etc/florabase-upgrade-test-enabled:ro")

        be_env = [
            "TZ=UTC",
            f"FLORABASE_DB_PASSWORD={self.db_password}",
            f"FLORABASE_CANONICAL_ORIGIN={ORIGIN}",
            "FLORABASE_REFERENCES_SETUP=off",
        ]
        if owner_bootstrap:
            be_env.append(f"FLORABASE_OWNER_LOGIN={OWNER_LOGIN}")
            be_env.append(f"FLORABASE_OWNER_PASSWORD={OWNER_PASSWORD}")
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
        self, *args: str, check: bool = True, timeout: int = 360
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
        timeout: int = 360,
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
        # Clean root-owned files created inside bind mounts before removing tempdir.
        self.root_sh("rm -rf /bind/data /bind/backup", check=False)
        shutil.rmtree(self.root, ignore_errors=True)


def capture_db_snapshot(stack: DisposableStack) -> dict[str, Any]:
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
    for schema, table in tables:
        cnt = int(stack.psql(f'SELECT count(*) FROM "{schema}"."{table}"'))
        row_counts[f"{schema}.{table}"] = cnt

    def query_json_list(sql: str) -> list[str]:
        raw = stack.psql(f"SELECT coalesce(json_agg(v ORDER BY v), '[]'::json) FROM ({sql}) t(v)")
        return [str(x) for x in json.loads(raw)]

    indexes = query_json_list(
        "SELECT schemaname || '.' || tablename || '.' || indexname || '=' || indexdef "
        "FROM pg_indexes WHERE schemaname = 'public'"
    )
    constraints = query_json_list(
        "SELECT conrelid::regclass::text || '.' || conname || '(' || contype::text || ',valid=' || convalidated::text || ')' "
        "FROM pg_constraint WHERE connamespace = 'public'::regnamespace"
    )
    functions = query_json_list(
        "SELECT proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' "
        "FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace "
        "WHERE n.nspname = 'public'"
    )
    triggers = query_json_list(
        "SELECT tgrelid::regclass::text || '.' || tgname || '=' || pg_get_triggerdef(oid) "
        "FROM pg_trigger WHERE NOT tgisinternal "
        "AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace)"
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
        "indexes": indexes,
        "constraints": constraints,
        "functions": functions,
        "triggers": triggers,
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


def seed_beta17_data(stack: DisposableStack) -> dict[str, Any]:
    """Seed realistic collection records, collation names, and photos via the live API."""
    assert stack.host_port is not None
    client = Client(f"http://127.0.0.1:{stack.host_port}", ORIGIN)
    client.login(OWNER_LOGIN, OWNER_PASSWORD)

    seed_media(client)
    for name in COLLATION_NAMES:
        client.json(
            "/api/v1/botanical-identities",
            "POST",
            {"scientific_name": name},
            201,
        )

    list_before = client.json("/api/v1/botanical-identities?limit=100")
    items_before = list_before["items"] if isinstance(list_before, dict) else list_before
    api_order_before = [item["scientific_name"] for item in items_before]
    media_before = snapshot_media(client)
    return {
        "media_before": media_before,
        "api_order_before": api_order_before,
    }


def verify_api_after(stack: DisposableStack, seeded: dict[str, Any]) -> list[str]:
    assert stack.host_port is not None
    client = Client(f"http://127.0.0.1:{stack.host_port}", ORIGIN)
    client.login(OWNER_LOGIN, OWNER_PASSWORD)

    list_after = client.json("/api/v1/botanical-identities?limit=100")
    items_after = list_after["items"] if isinstance(list_after, dict) else list_after
    api_order_after = [item["scientific_name"] for item in items_after]
    media_after = snapshot_media(client)
    require(
        media_after == seeded["media_before"],
        f"media/photo snapshot changed after conversion:\nBefore: {seeded['media_before']}\nAfter: {media_after}",
    )
    return api_order_after


def compare_snapshots(before: dict[str, Any], after: dict[str, Any]) -> None:
    require(before["major"] == 18, f"expected before major 18, got {before['major']}")
    require(after["major"] == 19, f"expected after major 19, got {after['major']}")
    for key in ("indexes", "constraints", "functions", "triggers"):
        if before[key] != after[key]:
            only_before = sorted(set(before[key]) - set(after[key]))
            only_after = sorted(set(after[key]) - set(before[key]))
            raise RuntimeError(
                f"{key} differ after conversion!\n"
                f"Only before ({len(only_before)}): {only_before[:5]}\n"
                f"Only after ({len(only_after)}): {only_after[:5]}"
            )
    # auth_sessions may differ by 1 because verify_api_after signs in; compare all other tables strictly.
    for table, count in before["row_counts"].items():
        if table == "public.auth_sessions":
            continue
        require(
            after["row_counts"].get(table) == count,
            f"table {table} row count changed: before={count}, after={after['row_counts'].get(table)}",
        )
    require(
        set(before["row_counts"]) == set(after["row_counts"]),
        f"table set changed: {set(before['row_counts']) ^ set(after['row_counts'])}",
    )


def run_case_no_space(
    base_stack: DisposableStack, pg19_image: str, password: str
) -> None:
    """Case 3 (no space): mount a tiny tmpfs just above the 18 folder size so free < 1.5x."""
    size_kb = int(base_stack.root_sh("du -sk /bind/data/postgres/18/docker | awk '{print $1}'").stdout.strip())
    # Give ~1.25x the PG 18 folder size so copy fits, but < 1.5x free space remains.
    tmpfs_mb = max(40, (size_kb * 13 // 10) // 1024 + 8)
    cname = f"florabase-pg19-nospace-{secrets.token_hex(4)}"
    try:
        # Copy beta.17 data into a constrained tmpfs inside a single container and run candidate entrypoint.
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


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--postgres-image", default="florabase-pg19-phase1-dev:test")
    parser.add_argument("--backend-image", default="florabase-backend-phase1-dev:test")
    parser.add_argument("--frontend-image", default=BETA17_FRONTEND)
    parser.add_argument("--mode", choices=("smoke", "phase1"), default="smoke")
    parser.add_argument(
        "--only-cases",
        default="",
        help="Optional comma-separated case numbers to run (e.g. 5,6,7) after a partial failure.",
    )
    args = parser.parse_args()
    only_cases = {c.strip() for c in args.only_cases.split(",") if c.strip()}

    def want(case_num: str) -> bool:
        return not only_cases or case_num in only_cases

    started = time.monotonic()
    print(f"== PG 18 -> 19 conversion harness (mode={args.mode}) ==", flush=True)
    for image in (BETA17_POSTGRES, BETA17_BACKEND, BETA17_FRONTEND):
        pull_required(image)

    password = f"pg19-smoke-{secrets.token_hex(12)}"
    stacks: list[DisposableStack] = []

    def new_stack(
        name: str,
        *,
        db_image: str = BETA17_POSTGRES,
        backend_image: str = BETA17_BACKEND,
        frontend_image: str = args.frontend_image,
        db_password: str = password,
    ) -> DisposableStack:
        st = DisposableStack(
            name,
            db_image=db_image,
            backend_image=backend_image,
            frontend_image=frontend_image,
            db_password=db_password,
            helper_image=BETA17_BACKEND,
        )
        stacks.append(st)
        return st

    try:
        # --- Build golden beta.17 baseline ---
        t0 = time.monotonic()
        base = new_stack("beta17-base")
        base.up(owner_bootstrap=True)
        seeded = seed_beta17_data(base)
        snap18 = capture_db_snapshot(base)
        marker18 = read_marker(base)
        require(marker18.get("FLORABASE_PG_MAJOR") == "18", f"unexpected beta17 marker: {marker18}")
        base.down()
        print(f"PASS baseline beta.17 seeded ({time.monotonic() - t0:.1f}s)", flush=True)

        # --- Case 1 + Case 9: Published beta.17 -> Candidate PG 19 ---
        if want("1") or want("8") or want("9"):
            t1 = time.monotonic()
            c1 = new_stack("case1", db_image=args.postgres_image, backend_image=args.backend_image)
            c1.copy_data_from(base)
            c1.up()
            conv_log = c1.logs("db")
            snap19 = capture_db_snapshot(c1)
            marker19 = read_marker(c1)
            marker18_bak = read_marker(c1, "installation.env.pg18")
            require(
                marker19.get("FLORABASE_INSTALLATION_ID") == marker18.get("FLORABASE_INSTALLATION_ID"),
                f"installation id changed: {marker18} -> {marker19}",
            )
            require(marker19.get("FLORABASE_PG_MAJOR") == "19", f"marker not updated to 19: {marker19}")
            require(marker18_bak == marker18, f"installation.env.pg18 mismatch: {marker18_bak}")
            compare_snapshots(snap18, snap19)
            api_order_after = verify_api_after(c1, seeded)

            # Case 9: Collation / sort order check (report differences if any without adjusting test!)
            if snap18["ordered_names"] != snap19["ordered_names"]:
                print("COLLATION ORDER DIFFERENCE DETECTED (SQL ORDER BY scientific_name):", flush=True)
                print("  PG 18.7 (Alpine 3.24):", snap18["ordered_names"], flush=True)
                print("  PG 19.0 (Alpine 3.25):", snap19["ordered_names"], flush=True)
                raise RuntimeError("Collation order changed between PG 18.7 and PG 19.0")
            if seeded["api_order_before"] != api_order_after:
                print("COLLATION ORDER DIFFERENCE DETECTED (API list):", flush=True)
                print("  PG 18.7:", seeded["api_order_before"], flush=True)
                print("  PG 19.0:", api_order_after, flush=True)
                raise RuntimeError("API order changed between PG 18.7 and PG 19.0")
            print(f"PASS case 1 & case 9: beta.17 -> PG 19 + collation order ({time.monotonic() - t1:.1f}s)", flush=True)
            print("--- normal conversion db log ---", flush=True)
            for line in conv_log.splitlines():
                if "florabase-db:" in line:
                    print(" ", line, flush=True)
            print("--- end normal conversion db log ---", flush=True)

            # --- Case 8: Second start of converted installation ---
            t8 = time.monotonic()
            completed_before = c1.root_sh("cat /bind/data/postgres/upgrade-18-to-19/completed.env").stdout
            dumps_before = c1.root_sh("ls -1 /bind/data/postgres/upgrade-18-to-19/*.dump").stdout
            c1.down()
            c1.up()
            completed_after = c1.root_sh("cat /bind/data/postgres/upgrade-18-to-19/completed.env").stdout
            dumps_after = c1.root_sh("ls -1 /bind/data/postgres/upgrade-18-to-19/*.dump").stdout
            marker19_after = read_marker(c1)
            require(completed_before == completed_after, "completed.env changed on second start")
            require(dumps_before == dumps_after, "new dump created on second start")
            require(marker19_after == marker19, "installation.env changed on second start")
            c1.down()
            print(f"PASS case 8: second start idempotent ({time.monotonic() - t8:.1f}s)", flush=True)

        # --- Case 3 (no space) ---
        if want("3"):
            t3ns = time.monotonic()
            run_case_no_space(base, args.postgres_image, password)
            print(f"PASS case 3 (no space): refused cleanly ({time.monotonic() - t3ns:.1f}s)", flush=True)

        # --- Case 2 (SIGKILL/TERM faults) ---
        fault_list = (
            []
            if not want("2")
            else (
                ["kill-during-restore"]
                if args.mode == "smoke"
                else [
                    "kill-during-dump",
                    "kill-during-initdb",
                    "kill-during-restore",
                    "term-during-restore",
                    "kill-before-rename",
                    "kill-before-completed",
                    "kill-between-marker-writes",
                ]
            )
        )
        for fault in fault_list:
            tf = time.monotonic()
            cf = new_stack(
                f"fault-{fault}",
                db_image=args.postgres_image,
                backend_image=args.backend_image,
            )
            cf.copy_data_from(base)
            cf.enable_fault_sentinel = True
            if fault == "kill-between-marker-writes":
                cf.backend_fault = fault
                cf.up(wait=False, services=["db", "backend"])
                code = cf.wait_exit("backend", timeout=120)
                require(
                    code in (1, 137),
                    f"expected backend kill/failure exit (1 or 137) for {fault}, got {code}",
                )
                require(
                    read_marker(cf).get("FLORABASE_PG_MAJOR") == "18",
                    "marker should still be 18 after kill-between-marker-writes",
                )
                require(
                    bool(read_marker(cf, "installation.env.pg18")),
                    "installation.env.pg18 should exist after kill-between-marker-writes",
                )
            else:
                cf.db_fault = fault
                cf.up(wait=False, services=["db"])
                code = cf.wait_exit("db", timeout=120)
                expected_code = 143 if fault.startswith("term-") else 137
                require(
                    code == expected_code,
                    f"expected db exit {expected_code} for {fault}, got {code}\n{cf.logs('db')}",
                )
            cf.down()
            cf.db_fault = ""
            cf.backend_fault = ""
            cf.enable_fault_sentinel = False
            cf.up()
            compare_snapshots(snap18, capture_db_snapshot(cf))
            verify_api_after(cf, seeded)
            cf.down()
            print(f"PASS case 2 ({fault}): recovered cleanly ({time.monotonic() - tf:.1f}s)", flush=True)

        if args.mode == "phase1":
            # --- Case 3 (remaining refusal cases) ---
            for subcase in (
                ("wrong-password", "damaged-18", "unknown-revision", "foreign-id")
                if want("3")
                else ()
            ):
                t3 = time.monotonic()
                c3 = new_stack(
                    f"case3-{subcase}",
                    db_image=args.postgres_image,
                    backend_image=args.backend_image,
                    db_password="wrong-password-test" if subcase == "wrong-password" else password,
                )
                c3.copy_data_from(base)
                if subcase == "damaged-18":
                    c3.root_sh("printf 'corrupt' > /bind/data/postgres/18/docker/PG_VERSION")
                elif subcase == "foreign-id":
                    c3.root_sh(
                        "sed -i 's/^FLORABASE_PG_SYSTEM_ID=.*/FLORABASE_PG_SYSTEM_ID=1111111111111111111/' "
                        "/bind/data/state/installation.env"
                    )
                elif subcase == "unknown-revision":
                    c3.db_image = BETA17_POSTGRES
                    c3.backend_image = BETA17_BACKEND
                    c3.up(services=["db"])
                    c3.psql("UPDATE alembic_version SET version_num = '20261220_0063'")
                    c3.down()
                    c3.db_image = args.postgres_image
                    c3.backend_image = args.backend_image

                c3.up(wait=False, services=["db"])
                code = c3.wait_exit("db", timeout=60)
                logs = c3.logs("db")
                require(code != 0, f"case 3 ({subcase}) unexpectedly succeeded:\n{logs}")
                require("REFUSED:" in logs, f"case 3 ({subcase}) missing REFUSED message:\n{logs}")
                c3.down()

                if subcase != "damaged-18":
                    # Restore marker if foreign-id or password if wrong-password, and confirm beta.17 still starts!
                    if subcase == "foreign-id":
                        c3.root_sh(
                            f"sed -i 's/^FLORABASE_PG_SYSTEM_ID=.*/FLORABASE_PG_SYSTEM_ID={marker18['FLORABASE_PG_SYSTEM_ID']}/' "
                            "/bind/data/state/installation.env"
                        )
                    c3.db_password = password
                    c3.db_image = BETA17_POSTGRES
                    c3.backend_image = BETA17_BACKEND
                    c3.up(services=["db"])
                    require(
                        int(c3.psql("SHOW server_version_num")) // 10000 == 18,
                        f"beta.17 failed to restart after {subcase}",
                    )
                    c3.down()
                print(f"PASS case 3 ({subcase}): refused & beta.17 intact ({time.monotonic() - t3:.1f}s)", flush=True)

            # --- Case 4 (Trap 1: 18 -> 19 -> back to 18 -> write -> 19) ---
            if want("4"):
                t4 = time.monotonic()
                c4 = new_stack("case4-trap1", db_image=args.postgres_image, backend_image=args.backend_image)
                c4.copy_data_from(base)
                c4.up()
                c4.down()
                # Go back to 18: restore installation.env.pg18 -> installation.env
                c4.root_sh("cp -a /bind/data/state/installation.env.pg18 /bind/data/state/installation.env")
                c4.db_image = BETA17_POSTGRES
                c4.backend_image = BETA17_BACKEND
                c4.up()
                assert c4.host_port is not None
                cl18 = Client(f"http://127.0.0.1:{c4.host_port}", ORIGIN)
                cl18.login(OWNER_LOGIN, OWNER_PASSWORD)
                cl18.json(
                    "/api/v1/botanical-identities",
                    "POST",
                    {"scientific_name": "Traponea rediviva"},
                    201,
                )
                c4.down()
                # Move back to 19
                c4.db_image = args.postgres_image
                c4.backend_image = args.backend_image
                c4.up()
                found_row = c4.psql("SELECT count(*) FROM botanical_identities WHERE scientific_name = 'Traponea rediviva'")
                require(found_row == "1", f"Trap 1 failed: new row missing after re-conversion (count={found_row})")
                superseded = c4.root_sh("ls -d /bind/data/postgres/19/docker.superseded-*").stdout.strip()
                require(bool(superseded), "Trap 1 failed: earlier 19/docker was not renamed to docker.superseded-*")
                c4.down()
                print(f"PASS case 4 (Trap 1): new row present, superseded={superseded} ({time.monotonic() - t4:.1f}s)", flush=True)

            # --- Case 5 (Trap 2: unclean stop with and without init: true) ---
            for use_init in ((False, True) if want("5") else ()):
                t5 = time.monotonic()
                c5 = new_stack(
                    f"case5-init-{str(use_init).lower()}",
                    db_image=BETA17_POSTGRES,
                    backend_image=BETA17_BACKEND,
                )
                c5.copy_data_from(base)
                c5.up(services=["db"])
                # Unclean stop: SIGKILL db container so postmaster.pid remains with PID 1.
                run(["docker", "kill", "-s", "KILL", f"{c5.tag}-db"])
                c5.down()
                require(
                    c5.root_sh("test -f /bind/data/postgres/18/docker/postmaster.pid", check=False).returncode == 0,
                    "postmaster.pid was not left behind after SIGKILL",
                )
                c5.db_image = args.postgres_image
                c5.backend_image = args.backend_image
                c5.db_init = use_init
                if not use_init:
                    c5.up()
                    compare_snapshots(snap18, capture_db_snapshot(c5))
                    c5.down()
                    print(f"PASS case 5 (unclean stop, init=False): converted cleanly ({time.monotonic() - t5:.1f}s)", flush=True)
                else:
                    c5.up(wait=False, services=["db"])
                    code = c5.wait_exit("db", timeout=60)
                    logs = c5.logs("db")
                    require(code != 0, f"expected refusal with init=True after unclean stop:\n{logs}")
                    require("postmaster.pid" in logs, f"expected postmaster.pid remedy, got:\n{logs}")
                    require(
                        c5.root_sh("test -f /bind/data/postgres/18/docker/postmaster.pid", check=False).returncode == 0,
                        "postmaster.pid must never be deleted",
                    )
                    c5.down()
                    print(f"PASS case 5 (unclean stop, init=True): refused safely with remedy ({time.monotonic() - t5:.1f}s)", flush=True)

            # --- Case 6 (>3 minute conversion with docker compose up -d --wait) ---
            if want("6"):
                t6 = time.monotonic()
                c6 = new_stack("case6-slow", db_image=args.postgres_image, backend_image=args.backend_image)
                c6.copy_data_from(base)
                c6.enable_fault_sentinel = True
                c6.db_fault = "sleep-seconds=190"
                c6.up(timeout=420)
                elapsed6 = time.monotonic() - t6
                require(elapsed6 >= 190.0, f"expected >3m conversion, took {elapsed6:.1f}s")
                compare_snapshots(snap18, capture_db_snapshot(c6))
                verify_api_after(c6, seeded)
                c6.down()
                print(f"PASS case 6 (>3m conversion healthy with --wait): {elapsed6:.1f}s", flush=True)

            # --- Case 7 (new 19 install + mixed backend/db) ---
            if want("7"):
                t7 = time.monotonic()
                c7_new = new_stack("case7-new19", db_image=args.postgres_image, backend_image=args.backend_image)
                c7_new.up(owner_bootstrap=True)
                require(int(c7_new.psql("SHOW server_version_num")) // 10000 == 19, "new install not PG 19")
                require(read_marker(c7_new).get("FLORABASE_PG_MAJOR") == "19", "new install marker not 19")
                c7_new.down()

                # New backend with old db (PG 18) works.
                c7_new_be = new_stack("case7-newbe-olddb", db_image=BETA17_POSTGRES, backend_image=args.backend_image)
                c7_new_be.copy_data_from(base)
                c7_new_be.up()
                verify_api_after(c7_new_be, seeded)
                c7_new_be.down()

                # Old backend with new db (PG 19, already converted) refuses and changes nothing.
                c7_old_be = new_stack("case7-oldbe-newdb", db_image=args.postgres_image, backend_image=BETA17_BACKEND)
                c7_old_be.copy_data_from(base)
                c7_old_be.up(wait=False, services=["db", "backend"])
                code = c7_old_be.wait_exit("backend", timeout=120)
                require(code != 0, "old backend unexpectedly accepted converted PG 19 cluster")
                require(
                    read_marker(c7_old_be).get("FLORABASE_PG_MAJOR") == "18",
                    "old backend modified marker on refusal",
                )
                c7_old_be.down()
                print(f"PASS case 7: new 19 + mixed backend/db ({time.monotonic() - t7:.1f}s)", flush=True)

        total = time.monotonic() - started
        print(f"ALL PG 18 -> 19 CHECKS PASSED (mode={args.mode}, total={total:.1f}s)", flush=True)
        return 0
    finally:
        for st in reversed(stacks):
            st.cleanup()


if __name__ == "__main__":
    raise SystemExit(main())
