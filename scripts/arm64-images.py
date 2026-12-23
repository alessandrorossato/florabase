#!/usr/bin/env python3
"""Native ARM64 image build and real compose.yaml smoke check (no registry push)."""

from __future__ import annotations

import argparse
import json
import os
import platform
import re
import secrets
import subprocess
import sys
import tempfile
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TextIO

from smoke_beta_runtime_client import Client, png, response_object
from workflow_resources import PROJECT_LABEL, Disposable, Owner

DEFAULT_PLATFORM = "linux/arm64"
ORIGIN = "https://arm64-smoke.invalid"
OWNER_LOGIN = "arm64-smoke-owner"
SERVICES = ("db", "backend", "frontend")
IMAGE_SPECS: tuple[tuple[str, str, str | None], ...] = (
    ("db", "postgres", None),
    ("backend", "backend", "runtime"),
    ("frontend", "frontend", "runtime"),
)
FOLDER_SETUP = (
    "mkdir -p /bind/data/postgres /bind/data/media /bind/data/state /bind/backup/pre-upgrade && "
    "chmod a+rx /bind/data && chmod a+x /bind/backup && "
    "chown 70:70 /bind/data/postgres && chmod 0700 /bind/data/postgres && "
    "chown 10001:10001 /bind/data/media /bind/data/state /bind/backup/pre-upgrade && "
    "chmod 0700 /bind/data/media /bind/backup/pre-upgrade && chmod 0755 /bind/data/state"
)
HOST_ARCH_MAP = {
    "aarch64": "arm64",
    "arm64": "arm64",
    "x86_64": "amd64",
    "amd64": "amd64",
}

CommandRunner = Callable[[list[str], Mapping[str, str] | None], str]


@dataclass(frozen=True)
class ImageInfo:
    service: str
    tag: str
    platform: str
    size_bytes: int


@dataclass(frozen=True)
class MemorySample:
    service: str
    container: str
    usage: str
    percent: str


def run_command(command: list[str], env: Mapping[str, str] | None = None) -> str:
    result = subprocess.run(
        command,
        env=dict(env) if env is not None else None,
        check=True,
        text=True,
        stdout=subprocess.PIPE,
    )
    return result.stdout.strip()


def normalize_host_platform(system_name: str | None = None, machine_name: str | None = None) -> str:
    os_name = (system_name if system_name is not None else platform.system()).strip().lower()
    raw_arch = (machine_name if machine_name is not None else platform.machine()).strip().lower()
    arch = HOST_ARCH_MAP.get(raw_arch, raw_arch)
    return f"{os_name}/{arch}"


def parse_expected_platform(value: str) -> tuple[str, str]:
    os_name, sep, arch = value.strip().partition("/")
    if not sep or os_name != "linux" or arch not in {"arm64", "amd64"}:
        raise ValueError(f"unsupported platform {value!r}; expected linux/arm64 or linux/amd64")
    return os_name, arch


def require_native_platform(
    expected_platform: str,
    *,
    runner: CommandRunner = run_command,
    host_platform: str | None = None,
) -> str:
    """Refuse to run unless both the host and Docker server are native for expected_platform."""
    parse_expected_platform(expected_platform)
    actual_host = host_platform if host_platform is not None else normalize_host_platform()
    if actual_host != expected_platform:
        raise RuntimeError(
            f"native {expected_platform} host required (found {actual_host}); "
            "emulation is not evidence"
        )
    server_platform = runner(
        ["docker", "version", "--format", "{{.Server.Os}}/{{.Server.Arch}}"],
        None,
    )
    if server_platform != expected_platform:
        raise RuntimeError(
            f"native {expected_platform} Docker server required (found {server_platform}); "
            "emulation is not evidence"
        )
    return server_platform


def project_version(repo_root: Path) -> str:
    package = json.loads((repo_root / "frontend" / "package.json").read_text(encoding="utf-8"))
    version = package.get("version")
    if not isinstance(version, str) or not version:
        raise RuntimeError("frontend/package.json is missing a valid version string")
    return version


def git_revision(repo_root: Path, runner: CommandRunner = run_command) -> str:
    try:
        sha = runner(["git", "-C", str(repo_root), "rev-parse", "HEAD"], None)
    except OSError:
        return "unknown"
    except subprocess.CalledProcessError:
        return "unknown"
    return sha if re.fullmatch(r"[0-9a-f]{40}", sha) else "unknown"


def build_image_command(
    *,
    context: Path,
    tag: str,
    expected_platform: str,
    target: str | None,
    version: str,
    revision: str,
    labels: Mapping[str, str],
) -> list[str]:
    command = [
        "docker",
        "build",
        "--platform",
        expected_platform,
        "--tag",
        tag,
    ]
    if target is not None:
        command.extend(
            [
                "--target",
                target,
                "--build-arg",
                f"VERSION={version}",
                "--build-arg",
                f"REVISION={revision}",
            ]
        )
    for key, value in labels.items():
        command.extend(["--label", f"{key}={value}"])
    command.append(str(context))
    return command


def inspect_built_image(
    service: str,
    tag: str,
    expected_platform: str,
    *,
    runner: CommandRunner = run_command,
) -> ImageInfo:
    raw = runner(["docker", "image", "inspect", tag], None)
    entries = json.loads(raw)
    if not isinstance(entries, list) or not entries or not isinstance(entries[0], dict):
        raise RuntimeError(f"{service}: docker image inspect returned no image metadata")
    image = entries[0]
    actual = f"{image.get('Os', '')}/{image.get('Architecture', '')}"
    if actual != expected_platform:
        raise RuntimeError(
            f"{service}: built image platform is {actual!r}, expected {expected_platform!r}"
        )
    size = image.get("Size")
    if not isinstance(size, int) or size <= 0:
        raise RuntimeError(f"{service}: invalid image size {size!r}")
    return ImageInfo(service=service, tag=tag, platform=actual, size_bytes=size)


def build_production_images(
    repo_root: Path,
    owner: Owner,
    expected_platform: str,
    *,
    runner: CommandRunner = run_command,
) -> dict[str, ImageInfo]:
    version = project_version(repo_root)
    revision = git_revision(repo_root, runner=runner)
    labels = owner.labels()
    built: dict[str, ImageInfo] = {}
    for service, folder, target in IMAGE_SPECS:
        tag = f"{owner.project}-{service}"
        command = build_image_command(
            context=repo_root / folder,
            tag=tag,
            expected_platform=expected_platform,
            target=target,
            version=version,
            revision=revision,
            labels=labels,
        )
        print(f"Building {service} ({expected_platform}) -> {tag}", flush=True)
        runner(command, None)
        built[service] = inspect_built_image(service, tag, expected_platform, runner=runner)
    return built


def render_compose_override(
    *,
    images: Mapping[str, str],
    data_dir: Path,
    backup_dir: Path,
    db_password: str,
    origin: str,
    labels: Mapping[str, str],
    owner_login: str | None = None,
    owner_password: str | None = None,
) -> str:
    service_labels = {key: value for key, value in labels.items() if key != PROJECT_LABEL}
    db_env = [
        "TZ=UTC",
        f"FLORABASE_DB_PASSWORD={db_password}",
    ]
    backend_env = [
        "TZ=UTC",
        f"FLORABASE_DB_PASSWORD={db_password}",
        f"FLORABASE_CANONICAL_ORIGIN={origin}",
        "FLORABASE_REFERENCES_SETUP=off",
    ]
    if owner_login is not None:
        backend_env.append(f"FLORABASE_OWNER_LOGIN={owner_login}")
    if owner_password is not None:
        backend_env.append(f"FLORABASE_OWNER_PASSWORD={owner_password}")
    frontend_env = ["TZ=UTC"]

    def label_lines(indent: str) -> list[str]:
        return [
            f"{indent}{json.dumps(key)}: {json.dumps(value)}"
            for key, value in sorted(service_labels.items())
        ]

    lines = [
        "services:",
        "  db:",
        f"    image: {json.dumps(images['db'])}",
        "    container_name: !reset null",
        "    labels:",
        *label_lines("      "),
        "    environment: !override",
        *(f"      - {json.dumps(item)}" for item in db_env),
        "    volumes: !override",
        f"      - {json.dumps(f'{data_dir}:/var/lib/postgresql')}",
        "  backend:",
        f"    image: {json.dumps(images['backend'])}",
        "    container_name: !reset null",
        "    labels:",
        *label_lines("      "),
        "    environment: !override",
        *(f"      - {json.dumps(item)}" for item in backend_env),
        "    volumes: !override",
        f"      - {json.dumps(f'{data_dir}:/var/lib/florabase/data')}",
        f"      - {json.dumps(f'{backup_dir}:/var/lib/florabase/backup')}",
        "  frontend:",
        f"    image: {json.dumps(images['frontend'])}",
        "    container_name: !reset null",
        "    labels:",
        *label_lines("      "),
        "    environment: !override",
        *(f"      - {json.dumps(item)}" for item in frontend_env),
        "    ports: !override",
        '      - "127.0.0.1:0:8080"',
        "networks:",
        "  default:",
        "    labels:",
        *label_lines("      "),
        "",
    ]
    return "\n".join(lines)


def clean_compose_env(base_env: Mapping[str, str] | None = None) -> dict[str, str]:
    source = os.environ if base_env is None else base_env
    return {
        key: value
        for key, value in source.items()
        if not key.startswith(("COMPOSE_", "FLORABASE_"))
    }


def parse_loopback_port(raw_port: str) -> str:
    address = raw_port.strip()
    match = re.fullmatch(r"127\.0\.0\.1:([0-9]{1,5})", address)
    if match is None or not 0 < int(match.group(1)) <= 65535:
        raise RuntimeError(f"frontend: missing valid loopback port (got {address!r})")
    return f"http://{address}"


def run_folder_helper(
    *,
    helper_image: str,
    work_root: Path,
    owner: Owner,
    shell_command: str,
    runner: CommandRunner = run_command,
) -> None:
    command = [
        "docker",
        "run",
        "--rm",
        "--network",
        "none",
        "--user",
        "0",
        "--entrypoint",
        "sh",
        "--mount",
        f"type=bind,src={work_root},dst=/bind",
    ]
    for key, value in owner.labels().items():
        command.extend(["--label", f"{key}={value}"])
    command.extend([helper_image, "-ec", shell_command])
    runner(command, None)


def collect_idle_memory(
    compose_cmd: list[str],
    env: Mapping[str, str],
    *,
    runner: CommandRunner = run_command,
) -> list[MemorySample]:
    container_by_service: dict[str, str] = {}
    for service in SERVICES:
        cid = runner([*compose_cmd, "ps", "-q", service], env).strip()
        if not cid:
            raise RuntimeError(f"{service}: missing running container ID for memory measurement")
        container_by_service[service] = cid
    raw = runner(
        [
            "docker",
            "stats",
            "--no-stream",
            "--format",
            "{{.ID}}\t{{.Name}}\t{{.MemUsage}}\t{{.MemPerc}}",
            *container_by_service.values(),
        ],
        None,
    )
    rows: dict[str, tuple[str, str, str]] = {}
    for line in raw.splitlines():
        parts = line.split("\t")
        if len(parts) != 4:
            continue
        cid, name, usage, percent = parts
        rows[cid] = (name, usage, percent)
    samples: list[MemorySample] = []
    for service in SERVICES:
        cid = container_by_service[service]
        match = next(
            (value for key, value in rows.items() if cid.startswith(key) or key.startswith(cid)),
            None,
        )
        if match is None:
            raise RuntimeError(f"{service}: missing docker stats row for container {cid}")
        name, usage, percent = match
        samples.append(MemorySample(service=service, container=name, usage=usage, percent=percent))
    return samples


def exercise_runtime(
    client: Client,
    *,
    owner_login: str,
    owner_password: str,
) -> dict[str, Any]:
    ready = response_object(client.request("/api/v1/ready")[0], "readiness")
    if ready.get("status") != "ok":
        raise RuntimeError(f"readiness: expected status='ok', got {ready!r}")
    client.login(owner_login, owner_password)
    session = response_object(client.request("/api/v1/auth/session")[0], "session")
    if session.get("owner") is not True or session.get("login_name") != owner_login:
        raise RuntimeError("session: owner sign-in verification failed")

    supplier = client.json(
        "/api/v1/suppliers",
        "POST",
        {"name": "ARM64 smoke nursery", "kind": "nursery"},
        expected=201,
    )
    supplier_id = supplier["id"]

    original = png(24, 140, 88)
    asset = client.upload(original, "arm64-smoke-photo")
    asset_id = asset["id"]
    content_url = asset.get("content_url")
    thumbnail_url = asset.get("thumbnail_url")
    if not isinstance(content_url, str) or not isinstance(thumbnail_url, str):
        raise RuntimeError("media upload: missing content_url or thumbnail_url")

    client.json(
        f"/api/v1/collection-records/supplier/{supplier_id}/media-links",
        "POST",
        {"media_asset_id": asset_id},
        expected=201,
    )

    thumb_bytes, _ = client.request(thumbnail_url)
    if not thumb_bytes:
        raise RuntimeError("media thumbnail: empty response body")
    content_bytes, _ = client.request(content_url)
    if content_bytes != original:
        raise RuntimeError("media content: downloaded bytes differ from uploaded PNG")

    return {
        "supplier_id": supplier_id,
        "supplier_name": "ARM64 smoke nursery",
        "asset_id": asset_id,
        "content_url": content_url,
        "thumbnail_url": thumbnail_url,
        "original": original,
    }


def verify_persisted(
    client: Client,
    *,
    owner_login: str,
    owner_password: str,
    expected: Mapping[str, Any],
) -> None:
    ready = response_object(client.request("/api/v1/ready")[0], "readiness after restart")
    if ready.get("status") != "ok":
        raise RuntimeError(f"readiness after restart: expected status='ok', got {ready!r}")
    client.login(owner_login, owner_password)
    supplier = client.json(f"/api/v1/suppliers/{expected['supplier_id']}")
    if supplier.get("name") != expected["supplier_name"]:
        raise RuntimeError("persistence: supplier record missing or altered after restart")
    content_bytes, _ = client.request(str(expected["content_url"]))
    if content_bytes != expected["original"]:
        raise RuntimeError("persistence: uploaded media differs after restart")
    thumb_bytes, _ = client.request(str(expected["thumbnail_url"]))
    if not thumb_bytes:
        raise RuntimeError("persistence: thumbnail unavailable after restart")


def format_mib(size_bytes: int) -> str:
    return f"{size_bytes / (1024 * 1024):.1f} MiB"


def format_summary(
    expected_platform: str,
    images: Mapping[str, ImageInfo],
    memory: list[MemorySample],
) -> str:
    lines = [
        f"ARM64_IMAGES_SMOKE_PASSED platform={expected_platform}",
        "Image sizes:",
    ]
    for service in SERVICES:
        info = images[service]
        lines.append(
            f"  {service:8s} {format_mib(info.size_bytes):>10s} "
            f"({info.size_bytes} bytes, {info.platform})"
        )
    lines.append("Idle memory:")
    for sample in memory:
        lines.append(f"  {sample.service:8s} {sample.usage} ({sample.percent})")
    return "\n".join(lines)


def print_failure_diagnostics(
    compose_cmd: list[str],
    env: Mapping[str, str],
    *,
    runner: CommandRunner = run_command,
    stream: TextIO = sys.stderr,
) -> None:
    """Print compose status and recent logs before teardown without hiding errors or secrets."""
    for label, args in (
        ("compose ps -a", ["ps", "-a"]),
        ("compose logs --no-color --tail 100", ["logs", "--no-color", "--tail", "100"]),
    ):
        print(f"=== failure diagnostics: {label} ===", file=stream, flush=True)
        try:
            output = runner([*compose_cmd, *args], env)
        except Exception as diag_error:
            print(
                f"(diagnostics command {label!r} failed: {diag_error})",
                file=stream,
                flush=True,
            )
            continue
        if output:
            print(output, file=stream, flush=True)


def execute_stack_smoke(
    *,
    compose_cmd: list[str],
    override_file: Path,
    work_root: Path,
    data_dir: Path,
    backup_dir: Path,
    image_tags: Mapping[str, str],
    owner: Owner,
    env: Mapping[str, str],
    db_password: str,
    owner_password: str,
    runner: CommandRunner = run_command,
    client_factory: Callable[[str, str], Client] = Client,
    diag_stream: TextIO = sys.stderr,
) -> list[MemorySample]:
    try:
        run_folder_helper(
            helper_image=image_tags["backend"],
            work_root=work_root,
            owner=owner,
            shell_command=FOLDER_SETUP,
            runner=runner,
        )
        override_file.write_text(
            render_compose_override(
                images=image_tags,
                data_dir=data_dir,
                backup_dir=backup_dir,
                db_password=db_password,
                origin=ORIGIN,
                labels=owner.labels(),
                owner_login=OWNER_LOGIN,
                owner_password=owner_password,
            ),
            encoding="utf-8",
        )
        override_file.chmod(0o600)

        try:
            print("Starting compose.yaml stack on empty data folder...", flush=True)
            runner([*compose_cmd, "up", "-d", "--wait", "--wait-timeout", "180"], env)
            base_url = parse_loopback_port(runner([*compose_cmd, "port", "frontend", "8080"], env))
            created = exercise_runtime(
                client_factory(base_url, ORIGIN),
                owner_login=OWNER_LOGIN,
                owner_password=owner_password,
            )

            # Remove one-time owner variables and recreate containers to verify persistence.
            override_file.write_text(
                render_compose_override(
                    images=image_tags,
                    data_dir=data_dir,
                    backup_dir=backup_dir,
                    db_password=db_password,
                    origin=ORIGIN,
                    labels=owner.labels(),
                ),
                encoding="utf-8",
            )
            print("Restarting stack to verify persistence...", flush=True)
            runner([*compose_cmd, "down", "--remove-orphans"], env)
            runner([*compose_cmd, "up", "-d", "--wait", "--wait-timeout", "180"], env)
            restarted_url = parse_loopback_port(
                runner([*compose_cmd, "port", "frontend", "8080"], env)
            )
            verify_persisted(
                client_factory(restarted_url, ORIGIN),
                owner_login=OWNER_LOGIN,
                owner_password=owner_password,
                expected=created,
            )
            return collect_idle_memory(compose_cmd, env, runner=runner)
        except BaseException:
            print_failure_diagnostics(compose_cmd, env, runner=runner, stream=diag_stream)
            raise
    finally:
        try:
            runner([*compose_cmd, "down", "--remove-orphans"], env)
        finally:
            # Remove UID 70 / 10001 files before TemporaryDirectory exits on the host.
            run_folder_helper(
                helper_image=image_tags["backend"],
                work_root=work_root,
                owner=owner,
                shell_command="rm -rf /bind/data /bind/backup",
                runner=runner,
            )


def run_check(
    repo_root: Path,
    *,
    expected_platform: str = DEFAULT_PLATFORM,
    runner: CommandRunner = run_command,
    client_factory: Callable[[str, str], Client] = Client,
) -> str:
    require_native_platform(expected_platform, runner=runner)
    compose_file = repo_root / "compose.yaml"
    if not compose_file.is_file():
        raise RuntimeError(f"missing {compose_file}")

    with tempfile.TemporaryDirectory(prefix="florabase-arm64-smoke-") as temporary:
        work_root = Path(temporary)
        data_dir = work_root / "data"
        backup_dir = work_root / "backup"
        data_dir.mkdir(mode=0o700)
        backup_dir.mkdir(mode=0o700)

        owner = Owner.disposable("workflow-smoke", work_root)
        env = clean_compose_env()
        override_file = work_root / "compose.override.yaml"
        compose_cmd = [
            "docker",
            "compose",
            "--env-file",
            "/dev/null",
            "--project-name",
            owner.project,
            "--file",
            str(compose_file),
            "--file",
            str(override_file),
        ]
        db_password = secrets.token_hex(24)
        owner_password = secrets.token_urlsafe(24)

        with Disposable(owner):
            built = build_production_images(repo_root, owner, expected_platform, runner=runner)
            image_tags = {service: info.tag for service, info in built.items()}
            memory = execute_stack_smoke(
                compose_cmd=compose_cmd,
                override_file=override_file,
                work_root=work_root,
                data_dir=data_dir,
                backup_dir=backup_dir,
                image_tags=image_tags,
                owner=owner,
                env=env,
                db_password=db_password,
                owner_password=owner_password,
                runner=runner,
                client_factory=client_factory,
            )

        return format_summary(expected_platform, built, memory)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--expected-platform",
        default=DEFAULT_PLATFORM,
        help="Native platform required for host, Docker daemon and built images (default: linux/arm64)",
    )
    parser.add_argument(
        "--repo-root",
        type=Path,
        default=Path.cwd().resolve(),
        help="Repository root containing compose.yaml and image directories",
    )
    args = parser.parse_args(argv)
    summary = run_check(args.repo_root.resolve(), expected_platform=args.expected_platform)
    print(summary, flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
