#!/usr/bin/env python3
"""Build paired release candidates and validate immutable release evidence (no deployment)."""

from __future__ import annotations

import argparse
import base64
import hashlib
import importlib
import json
import os
import re
import subprocess
import sys
import tarfile
import tempfile
import tomllib
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import IO, Any

from disposable_workflow import migration_ancestors, migration_head
from workflow_resources import Disposable, Owner, ResourceError

DIGEST = re.compile(r"sha256:[a-f0-9]{64}")
SHA = re.compile(r"[a-f0-9]{40}")
RELEASE_VERSION = re.compile(
    r"0\.1\.0-beta\.[1-9][0-9]*|[1-9][0-9]*\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-rc\.[1-9][0-9]*)?"
)
RELEASE_TAG = re.compile(rf"v({RELEASE_VERSION.pattern})")
BETA_RELEASE_TAG = re.compile(r"v(0\.1\.0-beta\.([1-9][0-9]*))")
UPGRADE_FROM_FILE = "backend/alembic/release-upgrade-from.json"
RELEASE_TEXTS = "release/notes"
PUBLIC_API_SNAPSHOT = "backend/tests/fixtures/openapi-public-v1.json"
SOURCE = "https://github.com/alessandrorossato/florabase"
POSTGRES_REPOSITORY = "ghcr.io/alessandrorossato/florabase-postgres"
UPSTREAM_POSTGRES = "docker.io/library/postgres"
POSTGRES_ENTRYPOINT = "florabase-postgres-entrypoint"
# The only production Compose (ADR 0008/0009/0010): tracked directly on main with :latest tags
# and bound by SHA-256 in release-manifest.json; releases attest the images and manifest.
INSTALL_COMPOSE = "compose.yaml"
POSTGRES_LATEST_MAJOR = "19"
POSTGRES_CONVERTER_FROM_MAJOR = "18"
# Canonical order of every joined image index. linux/amd64 is always published; a release can leave
# linux/arm64 out through `platforms` in release/inputs.json, never by loosening a pin.
SUPPORTED_PLATFORMS = ("linux/amd64", "linux/arm64")
REGISTRY_IMAGE = (
    "registry:2.8.3@sha256:a3d8aaa63ed8681a604f1dea0aa03f100d5895b6a58ace528858a7b332415373"
)


def run(*args: str) -> str:
    return subprocess.check_output(args, text=True).strip()


def read(path: Path) -> dict[str, Any]:
    value = json.loads(path.read_text())
    if not isinstance(value, dict):
        raise ValueError(f"expected an object: {path}")
    return value


def require_release_scope(root: Path, version: str) -> None:
    """Require the DOC-02 checker for every protected v1+ release."""
    if _release_version_key(version)[0] < 1:
        return
    checker = [sys.executable, str(root / "scripts/check-features.py")]
    help_text = subprocess.check_output([*checker, "--help"], cwd=root, text=True)
    if "--release-candidate" not in help_text:
        raise ValueError("v1 release requires the DOC-02 checker with --release-candidate support")
    subprocess.run([*checker, "--release-candidate"], cwd=root, check=True)


def _release_version_key(version: str) -> tuple[int, int, int, int, int]:
    beta = re.fullmatch(r"0\.1\.0-beta\.([1-9][0-9]*)", version)
    if beta:
        return (0, 1, 0, 0, int(beta.group(1)))
    post = re.fullmatch(
        r"([1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-rc\.([1-9][0-9]*))?",
        version,
    )
    if post:
        major, minor, patch = int(post.group(1)), int(post.group(2)), int(post.group(3))
        if post.group(4) is not None:
            return (major, minor, patch, 1, int(post.group(4)))
        return (major, minor, patch, 2, 0)
    raise ValueError("invalid release version: " + version)


def _tag_alembic_head(root: Path, tag: str) -> str:
    ref = f"refs/tags/{tag}"
    try:
        listed = subprocess.check_output(
            [
                "git",
                "-C",
                str(root),
                "ls-tree",
                "-r",
                "--name-only",
                ref,
                "--",
                "backend/alembic/versions",
            ],
            stderr=subprocess.PIPE,
            text=True,
        ).splitlines()
        paths = sorted(p for p in listed if p.endswith(".py") and not Path(p).name.startswith("__"))
        if not paths:
            raise ValueError(f"no Alembic migrations found at tag {tag}")
        sources = [
            (
                path,
                subprocess.check_output(
                    ["git", "-C", str(root), "show", f"{ref}:{path}"],
                    stderr=subprocess.PIPE,
                    text=True,
                ),
            )
            for path in paths
        ]
    except subprocess.CalledProcessError as error:
        raise ValueError(f"failed to inspect Alembic migrations at tag {tag}: {error}") from None
    try:
        return migration_head(sources)
    except (ResourceError, SyntaxError, ValueError) as error:
        raise ValueError(f"failed to resolve Alembic head at tag {tag}: {error}") from None


def expected_upgrade_from(root: Path, version: str) -> dict[str, str]:
    """Derive the newest published release tag strictly below version and its Alembic head."""
    target_key = _release_version_key(version)
    try:
        raw_tags = subprocess.check_output(
            ["git", "-C", str(root), "tag", "--list", "v*"],
            stderr=subprocess.PIPE,
            text=True,
        ).splitlines()
    except subprocess.CalledProcessError as error:
        raise ValueError(
            "upgrade-from guard requires git tags; fetch tags explicitly first"
        ) from error
    candidates: list[tuple[tuple[int, int, int, int, int], str, str]] = []
    for tag in raw_tags:
        stripped = tag.strip()
        match = RELEASE_TAG.fullmatch(stripped)
        if not match:
            continue
        tag_version = match.group(1)
        tag_key = _release_version_key(tag_version)
        if tag_key < target_key:
            candidates.append((tag_key, stripped, tag_version))
    if not candidates:
        raise ValueError(
            f"upgrade-from guard requires published release tags below {version}; "
            "fetch git tags first"
        )
    _, previous_tag, previous_version = max(candidates)
    expected_head = _tag_alembic_head(root, previous_tag)
    return {
        "version": previous_version,
        "tag": previous_tag,
        "alembic_head": expected_head,
    }


def _checkout_alembic_ancestors(root: Path) -> tuple[str, set[str]]:
    versions_dir = root / "backend/alembic/versions"
    paths = sorted(
        p for p in versions_dir.glob("*.py") if p.is_file() and not p.name.startswith("__")
    )
    if not paths:
        raise ValueError("no Alembic migrations found in backend/alembic/versions")
    sources = [(str(p.relative_to(root)), p.read_text(encoding="utf-8")) for p in paths]
    try:
        return migration_ancestors(sources)
    except (ResourceError, SyntaxError, ValueError) as error:
        raise ValueError(f"failed to resolve Alembic history in checkout: {error}") from None


def require_upgrade_from(root: Path, version: str) -> dict[str, Any]:
    """Fail closed unless backend/alembic/release-upgrade-from.json matches previous tag and oldest_supported."""
    expected = expected_upgrade_from(root, version)
    previous_version = expected["version"]
    previous_tag = expected["tag"]
    expected_head = expected["alembic_head"]
    upgrade_from_path = root / UPGRADE_FROM_FILE
    if not upgrade_from_path.is_file():
        raise ValueError(f"missing upgrade-from declaration: {UPGRADE_FROM_FILE}")
    try:
        declared = read(upgrade_from_path)
    except (OSError, ValueError) as error:
        raise ValueError(f"invalid {UPGRADE_FROM_FILE}: {error}") from None
    declared_version = declared.get("version")
    declared_head = declared.get("alembic_head")
    if declared_version != previous_version:
        raise ValueError(
            f"{UPGRADE_FROM_FILE} version {declared_version!r} does not match "
            f"previous release tag {previous_version!r} ({previous_tag})"
        )
    if declared_head != expected_head:
        raise ValueError(
            f"{UPGRADE_FROM_FILE} alembic_head {declared_head!r} does not match "
            f"Alembic head {expected_head!r} at {previous_tag}"
        )
    oldest = declared.get("oldest_supported")
    if not isinstance(oldest, dict):
        raise ValueError(f"{UPGRADE_FROM_FILE} is missing oldest_supported object")
    oldest_version = oldest.get("version")
    oldest_head = oldest.get("alembic_head")
    if not isinstance(oldest_version, str) or not RELEASE_VERSION.fullmatch(oldest_version):
        raise ValueError(
            f"{UPGRADE_FROM_FILE} oldest_supported.version {oldest_version!r} is invalid"
        )
    if not isinstance(oldest_head, str) or not re.fullmatch(r"[A-Za-z0-9_]+", oldest_head):
        raise ValueError(
            f"{UPGRADE_FROM_FILE} oldest_supported.alembic_head {oldest_head!r} is invalid"
        )
    if _release_version_key(oldest_version) > _release_version_key(previous_version):
        raise ValueError(
            f"{UPGRADE_FROM_FILE} oldest_supported.version {oldest_version!r} is newer than "
            f"previous release tag {previous_version!r} ({previous_tag})"
        )
    oldest_tag = f"v{oldest_version}"
    tag_check = subprocess.run(
        ["git", "-C", str(root), "rev-parse", "--verify", "--quiet", f"refs/tags/{oldest_tag}"],
        capture_output=True,
        text=True,
        check=False,
    )
    if tag_check.returncode != 0:
        raise ValueError(f"{UPGRADE_FROM_FILE} oldest_supported tag {oldest_tag!r} does not exist")
    oldest_tag_head = _tag_alembic_head(root, oldest_tag)
    if oldest_head != oldest_tag_head:
        raise ValueError(
            f"{UPGRADE_FROM_FILE} oldest_supported.alembic_head {oldest_head!r} does not match "
            f"Alembic head {oldest_tag_head!r} at {oldest_tag}"
        )
    checkout_head, ancestors = _checkout_alembic_ancestors(root)
    if oldest_head not in ancestors:
        raise ValueError(
            f"{UPGRADE_FROM_FILE} oldest_supported.alembic_head {oldest_head!r} is not an "
            f"ancestor of current Alembic head {checkout_head!r}"
        )
    return {
        **expected,
        "oldest_supported": {
            "version": oldest_version,
            "tag": oldest_tag,
            "alembic_head": oldest_head,
        },
    }


def _replace_pyproject_version(text: str, version: str) -> str:
    """Replace only [project].version in pyproject.toml without altering any other line."""
    lines = text.splitlines(keepends=True)
    in_project = False
    replaced = 0
    for idx, line in enumerate(lines):
        stripped = line.strip()
        if stripped.startswith("[") and not stripped.startswith("[["):
            in_project = stripped == "[project]"
            continue
        if in_project and re.match(r'^version\s*=\s*"[^"]*"\s*$', stripped):
            lines[idx] = re.sub(
                r'^(version\s*=\s*)"[^"]*"',
                rf'\1"{version}"',
                line,
                count=1,
            )
            replaced += 1
    if replaced != 1:
        raise ValueError(
            f"expected exactly 1 [project] version line in backend/pyproject.toml, found {replaced}"
        )
    updated = "".join(lines)
    if tomllib.loads(updated)["project"]["version"] != version:
        raise ValueError("backend/pyproject.toml version update verification failed")
    return updated


def _replace_snapshot_version(text: str, version: str) -> str:
    """Replace only info.version in the stable API snapshot, keeping every other byte."""
    matches = list(
        re.finditer(r'^  "info": \{\n(?:    .*\n)*?    "version": "([^"\n]+)"', text, re.M)
    )
    if len(matches) != 1:
        raise ValueError(f"expected exactly 1 info.version in {PUBLIC_API_SNAPSHOT}")
    start, end = matches[0].span(1)
    return text[:start] + version + text[end:]


def set_version(
    root: Path,
    version: str,
    *,
    allow_downgrade: bool = False,
    write_upgrade_from: bool = False,
) -> dict[str, Any]:
    """Synchronize the release version across the 8 version-bearing files (idempotent).

    The stable API snapshot gets only its ``info.version`` string replaced, byte for byte.

    Never touches backend/openapi.json (regenerated via `make api-generate`) or any unrelated file.
    Prints/returns the expected backend/alembic/release-upgrade-from.json content and writes it
    only when ``write_upgrade_from`` is True.
    """
    target_key = _release_version_key(version)
    inputs_path = root / "release/inputs.json"
    inputs_data = read(inputs_path)
    current_version = inputs_data.get("version")
    if not isinstance(current_version, str):
        raise ValueError("release/inputs.json is missing string version")
    current_key = _release_version_key(current_version)
    if target_key < current_key and not allow_downgrade:
        raise ValueError(
            f"refusing to downgrade version from {current_version} to {version} "
            "(pass --allow-downgrade to override)"
        )

    planned: list[tuple[str, str]] = []

    for rel in ("release/inputs.json", "frontend/package.json", "mobile/package.json"):
        data = read(root / rel)
        if not isinstance(data.get("version"), str):
            raise ValueError(f"{rel} is missing string version")
        data["version"] = version
        planned.append((rel, json.dumps(data, indent=2) + "\n"))

    pyproject_rel = "backend/pyproject.toml"
    planned.append(
        (pyproject_rel, _replace_pyproject_version((root / pyproject_rel).read_text(), version))
    )

    init_rel = "backend/src/florabase/__init__.py"
    init_text = (root / init_rel).read_text()
    init_matches = re.findall(r'^__version__ = "([^"]+)"$', init_text, re.M)
    if len(init_matches) != 1:
        raise ValueError(f"expected exactly 1 __version__ assignment in {init_rel}")
    planned.append(
        (
            init_rel,
            re.sub(
                r'^__version__ = "[^"]+"$',
                f'__version__ = "{version}"',
                init_text,
                count=1,
                flags=re.M,
            ),
        )
    )

    for area, expected_count in (("backend", 1), ("frontend", 2)):
        df_rel = f"{area}/Dockerfile"
        df_text = (root / df_rel).read_text()
        matches = re.findall(r"^ARG VERSION=.*$", df_text, re.M)
        if len(matches) != expected_count:
            raise ValueError(
                f"expected {expected_count} ARG VERSION line(s) in {df_rel}, found {len(matches)}"
            )
        planned.append(
            (df_rel, re.sub(r"^ARG VERSION=.*$", f"ARG VERSION={version}", df_text, flags=re.M))
        )

    planned.append(
        (
            PUBLIC_API_SNAPSHOT,
            _replace_snapshot_version((root / PUBLIC_API_SNAPSHOT).read_text(), version),
        )
    )

    upgrade_from_info: dict[str, str] | None = None
    upgrade_from_note: str | None = None
    try:
        upgrade_from_info = expected_upgrade_from(root, version)
    except ValueError as error:
        if write_upgrade_from:
            raise
        upgrade_from_note = str(error)

    written: list[str] = []
    for rel, content in planned:
        path = root / rel
        if path.read_text() != content:
            path.write_text(content)
            written.append(rel)

    upgrade_path = root / UPGRADE_FROM_FILE
    existing_oldest: dict[str, str] | None = None
    if upgrade_path.is_file():
        existing_upgrade = read(upgrade_path)
        raw_oldest = existing_upgrade.get("oldest_supported")
        if isinstance(raw_oldest, dict):
            o_ver = raw_oldest.get("version")
            o_head = raw_oldest.get("alembic_head")
            if isinstance(o_ver, str) and isinstance(o_head, str):
                existing_oldest = {"version": o_ver, "alembic_head": o_head}

    upgrade_from_payload: dict[str, Any] | None = (
        {
            "version": upgrade_from_info["version"],
            "alembic_head": upgrade_from_info["alembic_head"],
            **({"oldest_supported": existing_oldest} if existing_oldest is not None else {}),
        }
        if upgrade_from_info is not None
        else None
    )
    upgrade_from_written = False
    if write_upgrade_from:
        assert upgrade_from_payload is not None
        if existing_oldest is None:
            raise ValueError(
                f"{UPGRADE_FROM_FILE} is missing oldest_supported; cannot write upgrade-from"
            )
        upgrade_content = json.dumps(upgrade_from_payload, indent=2) + "\n"
        if not upgrade_path.is_file() or upgrade_path.read_text() != upgrade_content:
            upgrade_path.parent.mkdir(parents=True, exist_ok=True)
            upgrade_path.write_text(upgrade_content)
        upgrade_from_written = True

    return {
        "previous_version": current_version,
        "version": version,
        "files": [rel for rel, _ in planned],
        "changed_files": written,
        "upgrade_from": upgrade_from_payload,
        "upgrade_from_written": upgrade_from_written,
        "upgrade_from_note": upgrade_from_note,
    }


def _structured_evidence(deployment: dict[str, Any]) -> bool:
    evidence = deployment.get("evidence")
    return (
        isinstance(evidence, list)
        and bool(evidence)
        and all(
            isinstance(item, dict)
            and all(isinstance(item.get(k), str) and item[k].strip() for k in ("host", "reference"))
            for item in evidence
        )
    )


def architecture(platform: str) -> str:
    return platform.split("/")[1]


def postgres_sbom(platform: str) -> str:
    return f"postgresql-sbom-{architecture(platform)}.cdx.json"


def valid_platforms(value: Any) -> bool:
    """linux/amd64 alone, or followed by linux/arm64: one spelling for each release shape."""
    return value in ([SUPPORTED_PLATFORMS[0]], list(SUPPORTED_PLATFORMS))


def native_platform() -> str:
    """The platform of the local Docker server; emulation is never acceptance."""
    platform = run("docker", "version", "--format", "{{.Server.Os}}/{{.Server.Arch}}")
    if platform not in SUPPORTED_PLATFORMS:
        raise ValueError(f"unsupported native Docker platform: {platform}")
    return platform


def valid_platform_digests(value: Any, platforms: list[str]) -> bool:
    return (
        isinstance(value, dict)
        and list(value) == platforms
        and all(isinstance(d, str) and DIGEST.fullmatch(d) for d in value.values())
        and len(set(value.values())) == len(value)
    )


def check_platform(policy: dict[str, Any]) -> None:
    """Publication needs the supported native platforms, not approval of any particular host.

    Host resource, Docker/Compose, HTTPS, persistence and recovery acceptance are separate
    deployment gates (BETA-RUNTIME-001) recorded under ``deployment_acceptance``; ``pending`` is
    sufficient for publication and ``accepted`` requires structured evidence.
    """
    publication = policy.get("publication")
    deployment = policy.get("deployment_acceptance")
    if (
        policy.get("schema") != 2
        or policy.get("candidate_platforms") != list(SUPPORTED_PLATFORMS)
        or not isinstance(publication, dict)
        or publication.get("host_approval_required") is not False
        or not isinstance(deployment, dict)
        or deployment.get("status") not in {"pending", "accepted"}
        or (deployment["status"] == "accepted" and not _structured_evidence(deployment))
    ):
        raise ValueError(
            "PUBLICATION BLOCKED: release/platform.json must name the supported platforms "
            "and keep deployment acceptance separate from publication"
        )


def check_postgres_dockerfile(root: Path, pg: dict[str, Any]) -> None:
    postgres_dockerfile = (root / "postgres/Dockerfile").read_text()
    upstream = pg["upstream"]
    converter = pg["converter"]
    if (
        postgres_dockerfile.count("\nFROM ") != 2
        or f"\nFROM {converter['reference']} AS pg18\n" not in postgres_dockerfile
        or f"\nFROM {upstream['reference']}\n" not in postgres_dockerfile
        or f'org.opencontainers.image.base.digest="{upstream["index_digest"]}"'
        not in postgres_dockerfile
        or f'org.opencontainers.image.version="{pg["version"]}"' not in postgres_dockerfile
        or f'io.florabase.postgres.converter.name="{converter["repository"]}:{converter["version"]}"'
        not in postgres_dockerfile
        or f'io.florabase.postgres.converter.digest="{converter["index_digest"]}"'
        not in postgres_dockerfile
        or "ARG " in postgres_dockerfile
        # Users added by package scripts get the SOURCE_DATE_EPOCH day, not the build day.
        or f"-v fixed={pg['source_date_epoch'] // 86400} " not in postgres_dockerfile
    ):
        raise ValueError("PostgreSQL Dockerfile differs from the pinned derived identity")


def inputs(root: Path, publication: bool = False) -> dict[str, Any]:
    value = read(root / "release/inputs.json")
    version = value["version"]
    if not isinstance(version, str) or not RELEASE_VERSION.fullmatch(version):
        raise ValueError("invalid release version")
    if not valid_platforms(value["platforms"]):
        raise ValueError("platforms must be linux/amd64, optionally followed by linux/arm64")
    if read(root / "frontend/package.json")["version"] != version:
        raise ValueError("frontend version mismatch")
    if read(root / "mobile/package.json")["version"] != version:
        raise ValueError("mobile version mismatch")
    if re.findall(
        r'^__version__ = "([^"]+)"$', (root / "backend/src/florabase/__init__.py").read_text(), re.M
    ) != [version]:
        raise ValueError("API version mismatch")
    if (
        tomllib.loads((root / "backend/pyproject.toml").read_text())["project"]["version"]
        != version
    ):
        raise ValueError("backend package version mismatch")
    for area, stages in (("backend", 1), ("frontend", 2)):
        defaults = re.findall(r"^ARG VERSION=(.*)$", (root / area / "Dockerfile").read_text(), re.M)
        if defaults != [version] * stages:
            raise ValueError(f"{area} Dockerfile version mismatch")
    for area in ("backend", "frontend", "postgres"):
        if (root / area / "LICENSE").read_bytes() != (root / "LICENSE").read_bytes():
            raise ValueError("image license must match repository license")
    for name, ref in value["base_images"].items():
        dockerfile = root / ("backend" if name == "python" else "frontend") / "Dockerfile"
        if (
            "@" not in ref
            or not DIGEST.fullmatch(ref.split("@")[-1])
            or ref not in dockerfile.read_text()
        ):
            raise ValueError("base image identity drift")
    for tool in ("scanner", "buildkit", "sbom_generator", "dockerfile_frontend"):
        ref = value[tool]
        if "@" not in ref or not DIGEST.fullmatch(ref.split("@")[-1]):
            raise ValueError("mutable release tool input: " + tool)
    for area in ("backend", "frontend", "postgres"):
        if (
            not (root / area / "Dockerfile")
            .read_text()
            .startswith("# syntax=" + value["dockerfile_frontend"] + "\n")
        ):
            raise ValueError("Dockerfile compiler identity drift")
    pg = value["postgresql"]
    if not DIGEST.fullmatch(value["scanner"].split("@")[-1]):
        raise ValueError("invalid pinned release input")
    validate_postgres_identity(pg)
    if not set(value["platforms"]) <= set(pg["platform_digests"]):
        raise ValueError("the pinned PostgreSQL image does not cover every release platform")
    check_postgres_dockerfile(root, pg)
    if publication:
        check_platform(read(root / "release/platform.json"))
        reviewed_release_text(root, version)
    return value


def validate_postgres_identity(pg: dict[str, Any], repository: str = POSTGRES_REPOSITORY) -> None:
    """The derived image is pinned by content; its upstream base and converter are pinned too.

    All three name the same platforms. They may cover more than one release publishes, because a
    PostgreSQL version keeps its index while `platforms` changes.
    """
    upstream = pg.get("upstream") or {}
    converter = pg.get("converter") or {}
    pinned = {"repository", "version", "reference", "index_digest", "platform_digests"}
    digests = pg.get("platform_digests")
    platforms = list(digests) if isinstance(digests, dict) else []
    if (
        set(pg) != pinned | {"source_date_epoch", "upstream", "converter"}
        or set(upstream) != pinned
        or set(converter) != pinned
        or not valid_platforms(platforms)
        or pg["repository"] != repository
        or not re.fullmatch(r"19\.0-alpine3\.25-florabase\.[1-9][0-9]*", pg["version"])
        or type(pg["source_date_epoch"]) is not int
        or pg["source_date_epoch"] <= 0
        or upstream["repository"] != UPSTREAM_POSTGRES
        or not pg["version"].startswith(upstream["version"] + "-florabase.")
        or converter["repository"] != UPSTREAM_POSTGRES
        or not re.fullmatch(r"18\.7-alpine3\.25", converter["version"])
        or any(
            not DIGEST.fullmatch(image["index_digest"])
            or not valid_platform_digests(image["platform_digests"], platforms)
            or image["index_digest"] in image["platform_digests"].values()
            or image["reference"]
            != f"{image['repository']}:{image['version']}@{image['index_digest']}"
            for image in (pg, upstream, converter)
        )
    ):
        raise ValueError("invalid PostgreSQL identity")


def require_postgres_latest_promotion_allowed(
    pg: dict[str, Any],
    *,
    conversion_smoke_passed: bool,
    latest_major: str = POSTGRES_LATEST_MAJOR,
    require_smoke: bool = True,
) -> None:
    """Allow :latest to cross a PostgreSQL major only with the previous major's converter and passing smoke."""
    if not pg["version"].startswith(latest_major + "."):
        raise ValueError(
            "refuse to move florabase-postgres:latest across PostgreSQL major versions"
        )
    if latest_major != POSTGRES_CONVERTER_FROM_MAJOR:
        converter = pg.get("converter") or {}
        if not str(converter.get("version", "")).startswith(POSTGRES_CONVERTER_FROM_MAJOR + "."):
            raise ValueError(
                "refuse to move florabase-postgres:latest across PostgreSQL major versions "
                "without previous-major converter programs"
            )
        if require_smoke and not conversion_smoke_passed:
            raise ValueError(
                "refuse to move florabase-postgres:latest across PostgreSQL major versions "
                "without a passing conversion smoke"
            )


@contextmanager
def normalized_postgres_context(root: Path) -> Iterator[None]:
    """Use the pinned LICENSE mode while building, then restore the checkout mode."""
    license_path = root / "postgres/LICENSE"
    if license_path.is_symlink() or not license_path.is_file():
        raise ValueError("PostgreSQL LICENSE must be a regular context file")
    original_mode = license_path.stat().st_mode & 0o777
    license_path.chmod(0o664)
    try:
        yield
    finally:
        license_path.chmod(original_mode)


def same_platform(described: Any, platform: str) -> bool:
    """Compare os and architecture; official images also name the arm64 variant, `v8`."""
    if not isinstance(described, dict):
        return False
    os_name, architecture = platform.split("/")
    variants = {None, "v8"} if architecture == "arm64" else {None}
    return (
        set(described) <= {"os", "architecture", "variant"}
        and described.get("os") == os_name
        and described.get("architecture") == architecture
        and described.get("variant") in variants
    )


def build_postgres_image(
    root: Path,
    builder: str,
    repository: str,
    tag: str,
    epoch: int,
    insecure: bool = False,
    platform: str = "linux/amd64",
) -> dict[str, str]:
    """Deterministic derived PostgreSQL build: one platform manifest wrapped in a bare index.

    In-index provenance/SBOM attestations embed build times, so they are disabled here; the
    protected workflow attests the index with GitHub artifact attestations instead.
    """
    with normalized_postgres_context(root):
        with tempfile.TemporaryDirectory(prefix="florabase-postgres-build-") as temporary:
            metadata = Path(temporary) / "metadata.json"
            output = (
                f"type=image,name={repository}:{tag}-platform,push=true,"
                "rewrite-timestamp=true,oci-mediatypes=true"
            )
            if insecure:
                output += ",registry.insecure=true"
            subprocess.run(
                [
                    "docker",
                    "buildx",
                    "build",
                    "--builder",
                    builder,
                    "--platform",
                    platform,
                    "--provenance=false",
                    "--sbom=false",
                    "--no-cache",
                    "--build-arg",
                    f"SOURCE_DATE_EPOCH={epoch}",
                    "--metadata-file",
                    str(metadata),
                    "--output",
                    output,
                    str(root / "postgres"),
                ],
                check=True,
            )
            platform_digest = json.loads(metadata.read_text())["containerimage.digest"]
    if not DIGEST.fullmatch(platform_digest):
        raise ValueError("PostgreSQL build reported no platform digest")
    subprocess.run(
        [
            "docker",
            "buildx",
            "imagetools",
            "create",
            "--tag",
            f"{repository}:{tag}",
            f"{repository}@{platform_digest}",
        ],
        check=True,
    )
    index = json.loads(
        run(
            "docker",
            "buildx",
            "imagetools",
            "inspect",
            f"{repository}:{tag}",
            "--format",
            "{{json .Manifest}}",
        )
    )
    platforms = [m.get("platform") for m in index.get("manifests", [])]
    if (
        len(platforms) != 1
        or not same_platform(platforms[0], platform)
        or index["manifests"][0]["digest"] != platform_digest
    ):
        raise ValueError("PostgreSQL index must hold exactly the built native manifest")
    return {"index_digest": index["digest"], "platform_digest": platform_digest}


def build_application_image(
    root: Path,
    builder: str,
    service: str,
    candidate: str,
    version: str,
    revision: str,
    epoch: int,
    sbom_generator: str,
    metadata: Path,
    platform: str,
) -> str:
    """Run the exact protected production build arguments and return its immutable index ref."""
    if service not in {"backend", "frontend"}:
        raise ValueError("unsupported production image target")
    subprocess.run(
        [
            "docker",
            "buildx",
            "build",
            "--builder",
            builder,
            "--platform",
            platform,
            "--target",
            "runtime",
            "--push",
            "--provenance=mode=max",
            "--attest=type=sbom,generator=" + sbom_generator,
            "--metadata-file",
            str(metadata),
            "--tag",
            candidate,
            "--build-arg",
            "VERSION=" + version,
            "--build-arg",
            "REVISION=" + revision,
            "--build-arg",
            "SOURCE=" + SOURCE,
            "--build-arg",
            f"SOURCE_DATE_EPOCH={epoch}",
            str(root / service),
        ],
        check=True,
    )
    digest = json.loads(metadata.read_text())["containerimage.digest"]
    if not isinstance(digest, str) or not DIGEST.fullmatch(digest):
        raise ValueError(f"{service} build reported no immutable index digest")
    return candidate.rsplit(":", 1)[0] + "@" + digest


def promote_image(reference: str, tag: str, registry_host: str = "ghcr.io") -> str:
    """Promote a tested immutable image to a tag and prove that the digest is unchanged."""
    image_repository = reference.split("@")[0]
    if not re.fullmatch(re.escape(registry_host) + r"/[a-z0-9_./-]+", image_repository):
        raise ValueError("promotion reference is outside the selected registry")
    subprocess.run(
        [
            "docker",
            "buildx",
            "imagetools",
            "create",
            "--prefer-index=false",
            "--tag",
            image_repository + ":" + tag,
            reference,
        ],
        check=True,
    )
    promoted = json.loads(
        run(
            "docker",
            "buildx",
            "imagetools",
            "inspect",
            image_repository + ":" + tag,
            "--format",
            "{{json .Manifest}}",
        )
    )
    digest = reference.split("@")[1]
    if promoted["digest"] != digest:
        raise ValueError("promotion changed immutable image identity")
    return digest


def require_pinned_postgres(built: dict[str, str], pg: dict[str, Any], platform: str) -> None:
    """One native build proves its own platform; only the join can prove the index."""
    pinned = pg["platform_digests"][platform]
    if built["platform_digest"] != pinned:
        raise ValueError(
            f"PostgreSQL {platform} digest {built['platform_digest']} differs from pinned {pinned}"
        )


def save_postgres_oci_evidence(
    repository_tag: str, port: int, destination: Path, platform_name: str = "linux/amd64"
) -> None:
    """Retain hash-checked raw OCI index, platform manifest and config descriptors."""
    index_bytes = subprocess.check_output(
        ["docker", "buildx", "imagetools", "inspect", repository_tag, "--raw"]
    )
    index_descriptor = json.loads(
        run(
            "docker",
            "buildx",
            "imagetools",
            "inspect",
            repository_tag,
            "--format",
            "{{json .Manifest}}",
        )
    )
    index_digest = index_descriptor.get("digest")
    index_candidates = (index_bytes, index_bytes.removesuffix(b"\n"))
    index_raw = next(
        (
            value
            for value in index_candidates
            if "sha256:" + hashlib.sha256(value).hexdigest() == index_digest
        ),
        None,
    )
    if not isinstance(index_digest, str) or index_raw is None:
        raise ValueError("could not capture the raw PostgreSQL OCI index")
    index = json.loads(index_raw)
    native = [
        item
        for item in index.get("manifests", [])
        if same_platform(item.get("platform"), platform_name)
    ]
    if len(native) != 1:
        raise ValueError(f"PostgreSQL index must contain exactly one {platform_name} manifest")
    platform_digest = native[0]["digest"]
    repository = repository_tag.rsplit(":", 1)[0]
    platform_bytes = subprocess.check_output(
        [
            "docker",
            "buildx",
            "imagetools",
            "inspect",
            repository + "@" + platform_digest,
            "--raw",
        ]
    )
    platform_raw = next(
        (
            value
            for value in (platform_bytes, platform_bytes.removesuffix(b"\n"))
            if "sha256:" + hashlib.sha256(value).hexdigest() == platform_digest
        ),
        None,
    )
    if platform_raw is None:
        raise ValueError("PostgreSQL platform manifest bytes do not match their digest")
    platform = json.loads(platform_raw)
    config_digest = platform["config"]["digest"]
    with urllib.request.urlopen(
        f"http://127.0.0.1:{port}/v2/{repository.split('/', 1)[1]}/blobs/{config_digest}",
        timeout=30,
    ) as response:
        config_raw = response.read()
    if "sha256:" + hashlib.sha256(config_raw).hexdigest() != config_digest:
        raise ValueError("PostgreSQL config bytes do not match their digest")
    evidence = {
        "index_digest": index_digest,
        "platform_digest": platform_digest,
        "configuration_digest": config_digest,
        "index": index,
        "platform_manifest": platform,
        "configuration": json.loads(config_raw),
        "layer_descriptors": platform["layers"],
        "raw_documents_base64": {
            "index": base64.b64encode(index_raw).decode("ascii"),
            "platform_manifest": base64.b64encode(platform_raw).decode("ascii"),
            "configuration": base64.b64encode(config_raw).decode("ascii"),
        },
    }
    (destination / "postgres-oci-evidence.json").write_text(json.dumps(evidence, indent=2) + "\n")


def report_postgres_apk_checksums(image_ref: str, dockerfile: Path) -> None:
    """Print P:/V:/C: checksums from /lib/apk/db/installed for packages pinned in Dockerfile."""
    pinned = sorted(set(re.findall(r"\b([a-z0-9_+-]+)=[0-9][^\s\\]+", dockerfile.read_text())))
    if not pinned:
        return
    try:
        installed = run(
            "docker",
            "run",
            "--rm",
            "--entrypoint",
            "/bin/sh",
            image_ref,
            "-c",
            "cat /lib/apk/db/installed",
        )
    except subprocess.CalledProcessError as error:
        print(f"POSTGRES_DRIFT_APK_INSPECT_FAILED: {error}", flush=True)
        return
    entries: dict[str, tuple[str, str]] = {}
    for block in installed.split("\n\n"):
        pkg = ver = cksum = ""
        for line in block.splitlines():
            if line.startswith("P:"):
                pkg = line[2:]
            elif line.startswith("V:"):
                ver = line[2:]
            elif line.startswith("C:"):
                cksum = line[2:]
        if pkg:
            entries[pkg] = (ver, cksum)
    print("POSTGRES_DRIFT_APK_CHECKSUMS:", flush=True)
    for name in pinned:
        ver, cksum = entries.get(name, ("<missing>", "<missing>"))
        print(f"  {name}={ver} C:{cksum}", flush=True)


def local_postgres_identity(
    root: Path,
    port: int = 5055,
    destination: str | None = None,
    manage_registry: bool = True,
    evidence_dir: Path | None = None,
    buildkit_image: str | None = None,
    report_drift: bool = False,
    locked: dict[str, Any] | None = None,
    platform: str = "linux/amd64",
    registry_store: Path | None = None,
) -> dict[str, str]:
    """Rebuild the derived image with the pinned BuildKit into a disposable loopback registry.

    With a destination tag, the loopback index is copied byte-for-byte (`--prefer-index=false`)
    only after it reproduced the pins, so nothing unverified ever reaches the destination.
    `locked`, `platform` and `registry_store` serve the capture of new pins (postgres_capture.py).
    """
    locked = locked or inputs(root)
    pg = locked["postgresql"]
    owner = Owner.disposable("verification-build", root)
    registry = owner.project + "-registry"
    builder = owner.project + "-builder"
    repository_path = pg["repository"].removeprefix("ghcr.io/")
    repository = f"127.0.0.1:{port}/{repository_path}"
    with Disposable(owner):
        if manage_registry:
            # Owned and labelled: the Disposable owner retires it, as for every workflow resource.
            command = ["docker", "run", "-d", "--name", registry]
            for key, value in owner.labels().items():
                command.extend(["--label", key + "=" + value])
            subprocess.run(
                [*command, "-p", f"127.0.0.1:{port}:5000", REGISTRY_IMAGE],
                check=True,
                stdout=subprocess.DEVNULL,
            )
        subprocess.run(
            [
                "docker",
                "buildx",
                "create",
                "--name",
                builder,
                "--driver",
                "docker-container",
                "--driver-opt",
                "image=" + (buildkit_image or locked["buildkit"]),
                "--driver-opt",
                "network=host",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        try:
            built = build_postgres_image(
                root,
                builder,
                repository,
                pg["version"],
                pg["source_date_epoch"],
                insecure=True,
                platform=platform,
            )
        finally:
            subprocess.run(["docker", "buildx", "rm", builder], check=False)
        if evidence_dir is not None:
            evidence_dir.mkdir(parents=True, exist_ok=True)
            (evidence_dir / "postgres-build-identity.json").write_text(
                json.dumps(built, indent=2) + "\n"
            )
            save_postgres_oci_evidence(
                repository + ":" + pg["version"], port, evidence_dir, platform
            )
        if registry_store is not None:
            subprocess.run(
                ["docker", "cp", f"{registry}:/var/lib/registry/.", str(registry_store)], check=True
            )
        if destination is not None:
            require_pinned_postgres(built, pg, platform)
            subprocess.run(
                [
                    "docker",
                    "buildx",
                    "imagetools",
                    "create",
                    "--prefer-index=false",
                    "--tag",
                    destination,
                    f"{repository}@{built['index_digest']}",
                ],
                check=True,
            )
            copied = json.loads(
                run(
                    "docker",
                    "buildx",
                    "imagetools",
                    "inspect",
                    destination,
                    "--format",
                    "{{json .Manifest}}",
                )
            )
            if copied["digest"] != built["index_digest"]:
                raise ValueError("copying the verified PostgreSQL index changed its identity")
        if report_drift and built["platform_digest"] != pg["platform_digests"][platform]:
            print(
                "POSTGRES_IDENTITY_DRIFT (informational; published image is unchanged)",
                flush=True,
            )
            print(f"  pinned {platform}={pg['platform_digests'][platform]}", flush=True)
            print(f"  rebuilt {platform}={built['platform_digest']}", flush=True)
            report_postgres_apk_checksums(
                f"{repository}@{built['index_digest']}", root / "postgres/Dockerfile"
            )
        return built


def compose_template(root: Path) -> dict[str, str]:
    """SHA-256 of the tracked deployable compose.yaml at this source revision."""
    digest = hashlib.sha256((root / INSTALL_COMPOSE).read_bytes()).hexdigest()
    return {INSTALL_COMPOSE: "sha256:" + digest}


def index_platform_digests(index: dict[str, Any]) -> dict[str, str]:
    """Image manifest of each platform in an index, refusing foreign or repeated platforms.

    BuildKit attestation manifests (`unknown/unknown`) must describe an image of the same index.
    """
    found: dict[str, str] = {}
    described = []
    for item in index.get("manifests", []):
        platform = next(
            (p for p in SUPPORTED_PLATFORMS if same_platform(item.get("platform"), p)), None
        )
        if platform is None:
            if item.get("platform") != {"os": "unknown", "architecture": "unknown"}:
                raise ValueError("image index holds an unsupported platform")
            described.append((item.get("annotations") or {}).get("vnd.docker.reference.digest"))
        elif platform in found or not DIGEST.fullmatch(str(item.get("digest"))):
            raise ValueError(f"image index must hold one valid {platform} manifest")
        else:
            found[platform] = item["digest"]
    if not found or not set(described) <= set(found.values()):
        raise ValueError("image index attestations do not describe its own images")
    return {p: found[p] for p in SUPPORTED_PLATFORMS if p in found}


def registry_index(reference: str, registry_host: str = "ghcr.io") -> dict[str, Any]:
    """Digest and platform manifests of one immutable index in the selected registry."""
    if not re.fullmatch(
        re.escape(registry_host) + r"/[a-z0-9_./-]+@sha256:[a-f0-9]{64}", reference
    ):
        raise ValueError("application registry references must use an immutable registry digest")
    descriptor = json.loads(
        run(
            "docker", "buildx", "imagetools", "inspect", reference, "--format", "{{json .Manifest}}"
        )
    )
    digest = reference.split("@")[1]
    if descriptor["digest"] != digest:
        raise ValueError("registry digest mismatch")
    platforms = index_platform_digests(descriptor)
    if digest in platforms.values():
        raise ValueError("expected an image index, not a platform manifest")
    return {"reference": reference, "index_digest": digest, "platform_digests": platforms}


def registry_record(
    reference: str, platforms: list[str], registry_host: str = "ghcr.io"
) -> dict[str, Any]:
    record = registry_index(reference, registry_host)
    if list(record["platform_digests"]) != platforms:
        raise ValueError("registry index does not hold exactly the expected platforms")
    return record


def validate_manifest(
    value: dict[str, Any], local: bool = False, registry_host: str = "ghcr.io"
) -> None:
    if not local:
        schema_path = Path(__file__).with_name("manifest.schema.json")
        if not schema_path.exists():
            schema_path = Path(__file__).resolve().parents[1] / "release/manifest.schema.json"
        validator = importlib.import_module("jsonschema")
        try:
            schema = read(schema_path)
            if registry_host != "ghcr.io":

                def replace_registry(value: Any) -> Any:
                    if isinstance(value, dict):
                        return {key: replace_registry(item) for key, item in value.items()}
                    if isinstance(value, list):
                        return [replace_registry(item) for item in value]
                    if isinstance(value, str):
                        return value.replace(r"ghcr\.io", re.escape(registry_host)).replace(
                            "ghcr.io", registry_host
                        )
                    return value

                schema["properties"]["images"] = replace_registry(schema["properties"]["images"])
                if value.get("workflow") == {"run_id": None, "run_attempt": None}:
                    schema["properties"]["workflow"] = {
                        "const": {"run_id": None, "run_attempt": None}
                    }
            if value.get("distribution") == "platform-candidate":
                schema["properties"]["distribution"] = {"const": "platform-candidate"}
                schema["properties"]["platforms"] = {
                    "enum": [[platform] for platform in SUPPORTED_PLATFORMS]
                }
            validator.Draft202012Validator(schema).validate(value)
        except validator.ValidationError as error:
            raise ValueError(
                "release manifest violates published schema: " + error.message
            ) from error
        if value["images"]["backend"]["reference"] == value["images"]["frontend"]["reference"]:
            raise ValueError("release pair must have distinct references")
    if not local:
        digests = [
            digest
            for image in value["images"].values()
            for digest in (image["index_digest"], *image["platform_digests"].values())
        ]
        if len(set(digests)) != len(digests):
            raise ValueError("release images must have distinct digests")
        trusted_path = Path(__file__).with_name("inputs.json")
        if not trusted_path.exists():
            trusted_path = Path(__file__).resolve().parents[1] / "release/inputs.json"
        if value["build_inputs"] != read(trusted_path):
            raise ValueError("manifest build inputs differ from trusted release inputs")
    # A platform candidate is what one native runner hands to the join; it is never published.
    single = value["distribution"] in {"local-candidate", "platform-candidate"}
    if (
        value["schema_version"] != 4
        or (
            value["platforms"] not in [[platform] for platform in SUPPORTED_PLATFORMS]
            if single
            else value["platforms"] != value["build_inputs"]["platforms"]
        )
        or not valid_platforms(value["build_inputs"]["platforms"])
        or not RELEASE_VERSION.fullmatch(value["version"])
        or not SHA.fullmatch(value["source"]["revision"])
        or value["source"]["url"] != SOURCE
        or not re.fullmatch(r"[A-Za-z0-9_]+", value["alembic_head"])
        or (value["distribution"] == "local-candidate") is not local
        or value["distribution"]
        not in {"local-candidate", "platform-candidate", "registry-candidate"}
        or set(value["images"]) != {"backend", "frontend"}
        or (not local and value["source"].get("dirty") is not False)
        or value["build_inputs"]["postgresql"] != value["postgresql"]
        or value["build_inputs"]["version"] != value["version"]
    ):
        raise ValueError("invalid release manifest identity")
    for image in value["images"].values():
        if local:
            if set(image) != {"reference"} or not DIGEST.fullmatch(image["reference"]):
                raise ValueError("local candidates must select exact image IDs")
        elif (
            not re.fullmatch(
                re.escape(registry_host) + r"/[a-z0-9_./-]+@sha256:[a-f0-9]{64}",
                image["reference"],
            )
            or image["reference"].split("@")[1] != image["index_digest"]
            or not valid_platform_digests(image["platform_digests"], value["platforms"])
        ):
            raise ValueError("invalid immutable image identity")
    validate_postgres_identity(value["postgresql"])
    template = value.get("compose_template")
    if (
        not isinstance(template, dict)
        or set(template) != {INSTALL_COMPOSE}
        or not all(isinstance(d, str) and DIGEST.fullmatch(d) for d in template.values())
    ):
        raise ValueError("release manifest must bind the compose.yaml template by SHA-256")


def check_postgres_record(
    record: dict[str, Any], pg: dict[str, Any], candidate_platform: str | None = None
) -> None:
    """The pinned index, or before the join an index with just the pinned native image."""
    if record["index_digest"] == pg["index_digest"]:
        expected = pg["platform_digests"]
    elif candidate_platform:
        expected = {candidate_platform: pg["platform_digests"][candidate_platform]}
    else:
        raise ValueError("PostgreSQL index differs from the pinned identity")
    if record["platform_digests"] != expected:
        raise ValueError("PostgreSQL index does not hold the pinned platform images")


def manifest(
    root: Path,
    refs: dict[str, str],
    local: bool,
    registry_host: str = "ghcr.io",
    postgres_reference: str | None = None,
    candidate_platform: str | None = None,
) -> dict[str, Any]:
    """`candidate_platform` describes one native build, before the platforms are joined."""
    locked = inputs(root, publication=not local)
    platforms = [candidate_platform] if candidate_platform else locked["platforms"]
    revision = run("git", "-C", str(root), "rev-parse", "HEAD")
    if not SHA.fullmatch(revision):
        raise ValueError("invalid source revision")
    images: dict[str, Any] = {}
    if not local:
        pg = locked["postgresql"]
        record = registry_index(
            postgres_reference or f"{pg['repository']}@{pg['index_digest']}", registry_host
        )
        check_postgres_record(record, pg, candidate_platform)
    for service, reference in refs.items():
        if local:
            image = json.loads(run("docker", "image", "inspect", reference))[0]
            images[service] = {"reference": image["Id"]}
        else:
            images[service] = registry_record(reference, platforms, registry_host)
    distribution = "platform-candidate" if candidate_platform else "registry-candidate"
    result = {
        "schema_version": 4,
        "distribution": "local-candidate" if local else distribution,
        "version": locked["version"],
        "source": {
            "url": SOURCE,
            "revision": revision,
            "dirty": bool(run("git", "-C", str(root), "status", "--porcelain")),
        },
        "platforms": [native_platform()] if local else platforms,
        "alembic_head": source_migration_head(root),
        "postgresql": locked["postgresql"],
        "images": images,
        "compose_template": compose_template(root),
        "build_inputs": locked,
        "workflow": {
            "run_id": os.environ.get("GITHUB_RUN_ID"),
            "run_attempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
        },
    }
    if not local and result["source"]["dirty"]:
        raise ValueError("publication requires a clean accepted commit")
    validate_manifest(result, local, registry_host)
    return result


def run_artifact_smoke(
    artifact: Path,
    local: bool,
    log: IO[str] | None = None,
    postgres_image: str | None = None,
    registry_host: str = "ghcr.io",
) -> None:
    """Let the artifact child unwind its resource owner when the parent is interrupted."""
    command = [
        "python3",
        "smoke-beta-images.py",
        "--manifest",
        "candidate.json" if local else "release-manifest.json",
    ]
    if local:
        if not postgres_image:
            raise ValueError("local artifact smoke needs the locally built PostgreSQL image")
        command.extend(["--local", "--postgres-image", postgres_image])
    elif registry_host != "ghcr.io":
        command.extend(["--registry-host", registry_host])
        if postgres_image:
            command.extend(["--postgres-image", postgres_image])
    run_smoke_process(command, artifact, log)


def run_smoke_process(command: list[str], cwd: Path, log: IO[str] | None) -> None:
    """Let the smoke child unwind its owned resources on interruption."""
    process = subprocess.Popen(
        command, cwd=cwd, stdout=log, stderr=subprocess.STDOUT if log else None
    )
    try:
        status = process.wait()
    except BaseException:
        process.terminate()
        try:
            process.wait(timeout=60)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        raise
    if status:
        raise subprocess.CalledProcessError(status, command)


def saved_descriptors(
    saved: tarfile.TarFile,
    configuration_digest: str,
    reference: str | None = None,
    platform_name: str = SUPPORTED_PLATFORMS[0],
) -> dict[str, Any]:
    """Retain hash-checked OCI descriptors binding the exported bytes to native/config IDs."""

    def document(name: str) -> dict[str, Any]:
        member = saved.extractfile(name)
        if member is None:
            raise ValueError("missing saved-image descriptor: " + name)
        data = member.read()
        if (
            name.startswith("blobs/sha256/")
            and hashlib.sha256(data).hexdigest() != name.split("/")[-1]
        ):
            raise ValueError("saved-image descriptor digest mismatch")
        result = json.loads(data)
        if not isinstance(result, dict):
            raise ValueError("invalid saved-image descriptor")
        return result

    def blob(digest: str) -> dict[str, Any]:
        if not DIGEST.fullmatch(digest):
            raise ValueError("invalid descriptor digest")
        return document("blobs/sha256/" + digest.removeprefix("sha256:"))

    def registry_blob(repository: str, digest: str) -> dict[str, Any]:
        if not DIGEST.fullmatch(digest):
            raise ValueError("invalid registry descriptor digest")
        data = subprocess.check_output(
            ["docker", "buildx", "imagetools", "inspect", repository + "@" + digest, "--raw"]
        )
        # The CLI terminates its raw JSON output with a display newline.
        candidates = (data, data.removesuffix(b"\n"))
        payload = next(
            (
                value
                for value in candidates
                if "sha256:" + hashlib.sha256(value).hexdigest() == digest
            ),
            None,
        )
        if payload is None:
            raise ValueError("registry descriptor digest mismatch")
        result = json.loads(payload)
        if not isinstance(result, dict):
            raise ValueError("invalid registry descriptor")
        return result

    registry_repository = None
    raw_index: dict[str, Any] | None = None
    if "index.json" not in saved.getnames():
        # Classic Docker saves config/layers without OCI descriptors. Registry release
        # inputs still have an authoritative index/native manifest to bind those bytes.
        if not reference or "@" not in reference:
            raise ValueError("OCI image store required for local descriptor retention")
        repository, index_digest = reference.split("@")

        index = registry_blob(repository, index_digest)
        raw_index = index
        if "manifests" not in index:
            # A raw registry response may be a manifest document, not an index. Resolve the
            # root through the same descriptor view used by manifest construction, while
            # retaining the raw response for diagnosis. registry_record enforces the exact
            # index/native pair.
            record = registry_index(reference, registry_host=reference.split("/", maxsplit=1)[0])
            if record["index_digest"] != index_digest:
                raise ValueError("registry root descriptor differs from selected image digest")
            index = json.loads(
                run(
                    "docker",
                    "buildx",
                    "imagetools",
                    "inspect",
                    reference,
                    "--format",
                    "{{json .Manifest}}",
                )
            )
            if index.get("digest") != index_digest or "manifests" not in index:
                raise ValueError("registry did not return the immutable OCI image index")
        registry_repository = repository
    else:
        roots = document("index.json")["manifests"]
        if len(roots) != 1:
            raise ValueError("expected one exported image index")
        index_digest = roots[0]["digest"]
        index = blob(index_digest)
        raw_index = index
        if "manifests" not in index:
            # Docker save can re-encode the registry layers as uncompressed tar blobs.
            # The configuration binds their uncompressed digests, while the registry
            # descriptors retain the separate distribution identity.
            if not reference or "@" not in reference:
                raise ValueError("OCI export root is not an image index")
            repository, selected_digest = reference.rsplit("@", 1)
            if index["config"]["digest"] != configuration_digest:
                raise ValueError("saved OCI configuration identity mismatch")
            config = blob(configuration_digest)
            if [layer["digest"] for layer in index["layers"]] != config["rootfs"]["diff_ids"]:
                raise ValueError("saved OCI layers differ from configuration")
            index_digest = selected_digest
            index = registry_blob(repository, index_digest)

            registry_repository = repository

    native = [m for m in index["manifests"] if same_platform(m.get("platform"), platform_name)]
    if len(native) != 1:
        raise ValueError("expected one exported native platform")
    platform_digest = native[0]["digest"]
    platform = (
        registry_blob(registry_repository, platform_digest)
        if registry_repository
        else blob(platform_digest)
    )
    if platform["config"]["digest"] != configuration_digest:
        raise ValueError("native manifest/config identity mismatch")
    return {
        "index_digest": index_digest,
        "platform_digest": platform_digest,
        "configuration_digest": configuration_digest,
        "index": index,
        "raw_index_document": raw_index,
        "native_manifest": platform,
    }


def validate_scan(
    report: dict[str, Any], configuration_digest: str, service: str | None = None
) -> None:
    """A successful process alone cannot authorize an empty, stale or suppressed scan."""
    results = report.get("Results")
    if (
        report.get("SchemaVersion") != 2
        or report.get("ArtifactType") != "container_image"
        or report.get("Metadata", {}).get("ImageID") != configuration_digest
        or not isinstance(results, list)
        or not any(r.get("Class") == "os-pkgs" and r.get("Packages") for r in results)
        or report.get("ExperimentalModifiedFindings")
    ):
        raise ValueError("incomplete or mismatched security report")
    expected = {
        "backend": (
            "python-pkg",
            {"fastapi", "florabase-backend", "pillow", "psycopg-binary", "sqlalchemy"},
        ),
        "frontend": ("alpine", {"nginx"}),
        # The derived image must still show its Alpine runtime; the gosu binary must be gone.
        "postgresql": ("alpine", {"musl", "busybox", "libssl3"}),
    }
    if service == "postgresql" and any(
        "gosu" in str(result.get("Target", "")) for result in results
    ):
        raise ValueError("PostgreSQL image still contains gosu")
    if service in expected:
        kind, packages = expected[service]
        observed = {
            package["Name"].lower()
            for result in results
            if result.get("Type") == kind
            for package in result.get("Packages", [])
        }
        if not packages <= observed:
            raise ValueError("incomplete security package inventory: " + str(service))
    for result in results:
        if (
            result.get("ExperimentalModifiedFindings")
            or result.get("Misconfigurations")
            or result.get("Secrets")
            or result.get("Vulnerabilities")
        ):
            raise ValueError("security report contains blocking findings")


def software_bill_of_materials(reference: str, destination: Path, scanner: str) -> None:
    """CycloneDX SBOM of the exact pulled bytes, generated by the pinned scanner."""
    destination = destination.resolve()
    if destination.exists():
        raise ValueError("refuse to overwrite SBOM: " + str(destination))
    with tempfile.TemporaryDirectory(prefix="florabase-sbom-") as temporary:
        work = Path(temporary)
        os.chmod(work, 0o755)
        archive = work / "image.tar"
        image_id = run("docker", "image", "inspect", "--format", "{{.Id}}", reference)
        subprocess.run(["docker", "save", "--output", str(archive), image_id], check=True)
        archive.chmod(0o644)
        subprocess.run(
            [
                "docker",
                "run",
                "--rm",
                "--network",
                "none",
                "--user",
                f"{os.getuid()}:{os.getgid()}",
                "--mount",
                f"type=bind,src={work},dst=/artifacts",
                scanner,
                "image",
                "--quiet",
                "--offline-scan",
                "--skip-db-update",
                "--skip-java-db-update",
                "--cache-dir",
                "/tmp",
                "--input",
                "/artifacts/image.tar",
                "--format",
                "cyclonedx",
                "--output",
                "/artifacts/sbom.json",
            ],
            check=True,
        )
        sbom = read(work / "sbom.json")
        if sbom.get("bomFormat") != "CycloneDX" or not sbom.get("components"):
            raise ValueError("incomplete SBOM for " + reference)
        destination.write_text(json.dumps(sbom, indent=2) + "\n")


def require_remote_release_tag(repo: str, tag: str, sha: str) -> None:
    """Resolve the live protected tag. Release target_commitish is unused for existing tags."""
    if (
        repo != SOURCE.removeprefix("https://github.com/")
        or not tag.startswith("v")
        or not RELEASE_VERSION.fullmatch(tag[1:])
        or not SHA.fullmatch(sha)
    ):
        raise ValueError("invalid protected release tag identity")
    endpoint = f"repos/{repo}/git"
    ref = json.loads(run("gh", "api", f"{endpoint}/ref/tags/{tag}"))
    if ref["ref"] != f"refs/tags/{tag}":
        raise ValueError("GitHub returned a different release tag")
    target = ref["object"]
    for _ in range(8):
        kind, oid = target["type"], target["sha"]
        if not isinstance(oid, str) or not SHA.fullmatch(oid):
            break
        if kind == "commit" and oid == sha:
            return
        if kind != "tag":
            break
        annotated = json.loads(run("gh", "api", f"{endpoint}/tags/{oid}"))
        if annotated["sha"] != oid:
            break
        target = annotated["object"]
    raise ValueError("protected GitHub version tag does not select the approved source SHA")


def locate_draft_release(repo: str, tag: str, sha: str) -> dict[str, Any]:
    """Authenticated listing includes drafts; the published-tag endpoint does not."""
    if (
        not os.environ.get("GH_TOKEN")
        or repo != SOURCE.removeprefix("https://github.com/")
        or not SHA.fullmatch(sha)
    ):
        raise ValueError("authenticated approved release identity required")
    pages = json.loads(
        run(
            "gh",
            "api",
            "--method",
            "GET",
            "--paginate",
            "--slurp",
            f"repos/{repo}/releases?per_page=100",
        )
    )
    matches = [release for page in pages for release in page if release.get("tag_name") == tag]
    if len(matches) != 1 or matches[0].get("draft") is not True:
        raise ValueError("expected exactly one matching unpublished draft")
    selected = matches[0]
    identity = selected.get("id")
    if type(identity) is not int or identity <= 0:
        raise ValueError("invalid numeric draft identity")
    release = json.loads(run("gh", "api", "--method", "GET", f"repos/{repo}/releases/{identity}"))
    if not isinstance(release, dict):
        raise ValueError("invalid release API response")
    for value in (selected, release):
        if (
            type(value.get("id")) is not int
            or value.get("id") != identity
            or value.get("tag_name") != tag
            or value.get("draft") is not True
            or value.get("url") != f"https://api.github.com/repos/{repo}/releases/{identity}"
        ):
            raise ValueError("stale or inconsistent draft release identity")
    assets = release.get("assets", [])
    ids = [asset.get("id") for asset in assets]
    if (
        any(type(i) is not int or i <= 0 for i in ids)
        or len(set(ids)) != len(ids)
        or any(asset.get("state") != "uploaded" for asset in assets)
    ):
        raise ValueError("invalid or incomplete draft asset identities")
    require_remote_release_tag(repo, tag, sha)
    return release


def release_asset_inventory(output: Path) -> dict[str, tuple[int, str]]:
    """Check predictable local asset failures before registry version promotion."""
    files = sorted(output.iterdir())
    if not files:
        raise ValueError("invalid local release asset inventory")
    result = {}
    for path in files:
        if (
            path.is_symlink()
            or not path.is_file()
            or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", path.name)
        ):
            raise ValueError(f"invalid local release asset inventory entry: {path.name!r}")
        with path.open("rb") as asset:
            size = os.fstat(asset.fileno()).st_size
            if not 0 < size < 2**31:
                raise ValueError(f"invalid GitHub release asset size: {path.name} ({size} bytes)")
            digest = hashlib.file_digest(asset, "sha256").hexdigest()
        result[path.name] = (size, "sha256:" + digest)
    return result


def source_migration_head(root: Path) -> str:
    return migration_head(
        [(str(p), p.read_text()) for p in sorted((root / "backend/alembic/versions").glob("*.py"))]
    )


def reviewed_release_text(root: Path, version: str) -> str:
    """The text people read on the release page, reviewed in the release preparation."""
    path = root / RELEASE_TEXTS / f"{version}.md"
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"PUBLICATION BLOCKED: write and review {RELEASE_TEXTS}/{version}.md")
    text = path.read_text().strip()
    if len(text) < 200 or re.search(r"\b(?:TODO|TBD|FIXME)\b", text):
        raise ValueError(f"PUBLICATION BLOCKED: {RELEASE_TEXTS}/{version}.md is not finished")
    # A link to another version, or to main, would show other instructions than this release's.
    linked = set(re.findall(re.escape(SOURCE) + r"/(?:blob|tree|raw)/([^/#)\s]+)", text))
    if linked - {"v" + version}:
        raise ValueError(
            f"PUBLICATION BLOCKED: {RELEASE_TEXTS}/{version}.md links to {sorted(linked)}"
        )
    return text


def release_notes(root: Path, locked: dict[str, Any], sha: str) -> str:
    """The reviewed text, then the technical facts of exactly this build."""
    version = locked["version"]
    pg = locked["postgresql"]
    docs = f"{SOURCE}/blob/v{version}/docs"
    images = "ghcr.io/alessandrorossato/florabase-"
    conversion = (
        f"a conversion test from PostgreSQL {POSTGRES_CONVERTER_FROM_MAJOR} to {POSTGRES_LATEST_MAJOR}, "
        if POSTGRES_LATEST_MAJOR != POSTGRES_CONVERTER_FROM_MAJOR
        else ""
    )
    return f"""{reviewed_release_text(root, version)}

<details>
<summary>Technical details and verification</summary>

| | |
| --- | --- |
| Source | [`{sha[:7]}`]({SOURCE}/commit/{sha}) |
| Platforms | {", ".join(f"`{platform}`" for platform in locked["platforms"])} |
| Backend | `{images}backend:{version}` |
| Frontend | `{images}frontend:{version}` |
| PostgreSQL | `{pg["repository"]}:{pg["version"]}` |
| Database revision | `{source_migration_head(root)}` |

`release-manifest.json` lists the exact image digests. On each platform the images passed a \
start-up test after being pulled from a registry, {conversion}and a Trivy scan for high and critical vulnerabilities and for secrets. One \
scanner does not find everything: known findings are in the [PostgreSQL image notes]\
({docs}/security/beta-distribution-001/postgresql-image.md). To check where the files come from, see \
[Verify the release provenance]\
({docs}/operate/installation.md#verify-the-release-provenance-optional-digest-pinning).

</details>
"""


def prepare_release_assets(
    root: Path, output: Path, version: str, sha: str
) -> dict[str, tuple[int, str]]:
    """Create the same source, install bundle and release notes used by protected publication."""
    locked = inputs(root, publication=True)
    if version != locked["version"] or not SHA.fullmatch(sha):
        raise ValueError(
            "release asset preparation requires the locked version and exact source SHA"
        )
    archive = "florabase-" + version + "-source.tar.gz"
    for name in ("RELEASE.md", archive):
        path = output / name
        if path.exists() or path.is_symlink():
            raise ValueError(f"refuse to overwrite release asset: {name}")
    subprocess.run(
        [
            "git",
            "-C",
            str(root),
            "archive",
            "--format=tar.gz",
            "--prefix=florabase-" + version + "/",
            "--output",
            str(output / archive),
            sha,
        ],
        check=True,
    )
    (output / "RELEASE.md").write_text(release_notes(root, locked, sha))
    return release_asset_inventory(output)


def release_attestation_inputs(
    manifest: dict[str, Any],
    refs: dict[str, str],
    manifest_path: Path,
    source_sha: str,
    workflow: str,
    asset_digests: dict[str, str],
    registry_host: str = "ghcr.io",
    postgres_index: str | None = None,
) -> dict[str, Any]:
    """Validate the exact provenance subjects and file assets without creating attestations.

    `postgres_index` is the one-platform index of a local rehearsal, before that version is
    published; a release always names the pinned index.
    """
    if postgres_index and manifest.get("distribution") != "platform-candidate":
        raise ValueError("a release attests only the pinned PostgreSQL index")
    if workflow != ".github/workflows/beta-images.yml":
        raise ValueError("attestation workflow differs from protected publication")
    if set(refs) != {
        "backend",
        "frontend",
        "postgresql",
    } or bool(asset_digests):
        raise ValueError("attestation subject set differs from the release contract")
    if manifest.get("source", {}).get("dirty") is not False:
        raise ValueError("attestation source must be a clean accepted revision")
    revision = manifest.get("source", {}).get("revision")
    if not isinstance(revision, str) or not SHA.fullmatch(revision) or revision != source_sha:
        raise ValueError("attestation source revision is invalid")
    subjects: dict[str, dict[str, str]] = {}
    for service, reference in refs.items():
        name, separator, digest = reference.partition("@")
        suffix = "postgres" if service == "postgresql" else service
        expected = (
            f"{registry_host}/alessandrorossato/florabase-postgres"
            f"@{postgres_index or manifest['postgresql']['index_digest']}"
            if service == "postgresql"
            else manifest["images"][service]["reference"]
        )
        if (
            not separator
            or not DIGEST.fullmatch(digest)
            or name != f"{registry_host}/alessandrorossato/florabase-{suffix}"
            or reference != expected
        ):
            raise ValueError("attestation image subject is not an immutable Florabase image")
        subjects[service] = {"name": name, "digest": digest}
    if not all(DIGEST.fullmatch(value) for value in asset_digests.values()):
        raise ValueError("attestation file asset hash is invalid")
    manifest_digest = "sha256:" + hashlib.sha256(manifest_path.read_bytes()).hexdigest()
    return {
        "workflow": workflow,
        "source_sha": revision,
        "subjects": subjects,
        "file_subjects": asset_digests,
        "release_manifest_sha256": manifest_digest,
        "attestations_created": False,
    }


def release_finalization_inputs(
    manifest: dict[str, Any],
    source_sha: str,
    assets: dict[str, tuple[int, str]],
) -> dict[str, Any]:
    """Validate the protected Release API request shape without contacting GitHub."""
    version = manifest.get("version")
    if (
        not isinstance(version, str)
        or not RELEASE_VERSION.fullmatch(version)
        or manifest.get("source", {}).get("revision") != source_sha
        or not SHA.fullmatch(source_sha)
        or manifest.get("source", {}).get("dirty") is not False
    ):
        raise ValueError("Release API source, version or cleanliness input is invalid")
    if set(assets) != {
        "RELEASE.md",
        "release-manifest.json",
        *(postgres_sbom(platform) for platform in manifest["platforms"]),
        f"florabase-{version}-source.tar.gz",
    } or any(
        not re.fullmatch(r"[A-Za-z0-9._-]+", name)
        or not 0 < size < 2**31
        or not DIGEST.fullmatch(digest)
        for name, (size, digest) in assets.items()
    ):
        raise ValueError("Release API asset inventory is incomplete or malformed")
    return {
        "tag": "v" + version,
        "target_commitish": source_sha,
        "title": "Florabase v" + version,
        "draft": True,
        "prerelease": "-" in version,
        "verify_tag": True,
        "release_notes_sha256": assets["RELEASE.md"][1],
        "assets": {
            name: {"size": size, "sha256": digest} for name, (size, digest) in assets.items()
        },
        "release_api_called": False,
    }


def validate_release_assets(
    release: dict[str, Any],
    output: Path,
    expected: dict[str, tuple[int, str]] | None = None,
) -> None:
    """Require a complete private draft, including byte-bound evidence, before publication."""
    files = release_asset_inventory(output)
    if expected is not None and files != expected:
        raise ValueError("local release asset bytes changed after validation")
    assets = release.get("assets", [])
    if release.get("draft") is not True or len(assets) != len(files):
        raise ValueError("incomplete draft release")
    if {a["name"] for a in assets} != set(files):
        raise ValueError("draft release asset names differ")
    for asset in assets:
        size, digest = files[asset["name"]]
        if asset.get("size") != size or asset.get("digest") != digest:
            raise ValueError("draft release asset digest/size mismatch")


def scan_images(refs: dict[str, str], output: Path, scanner: str) -> None:
    """Scan exact local bytes, retain every verdict, and retire owned scanner containers."""
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    owner = Owner.disposable("workflow-smoke", output)
    failures: list[str] = []
    with Disposable(owner), tempfile.TemporaryDirectory(prefix="florabase-scan-cache-") as cache:
        for service, ref in refs.items():
            inspected = json.loads(run("docker", "image", "inspect", ref))[0]
            identity = {
                "reference": ref,
                "image_inspect_id": inspected["Id"],
                "descriptor": inspected.get("Descriptor"),
                "repo_digests": inspected.get("RepoDigests"),
                "os": inspected["Os"],
                "architecture": inspected["Architecture"],
            }
            (output / (service + "-identity.json")).write_text(
                json.dumps(identity, indent=2) + "\n"
            )
            archive = output / (service + ".tar")
            subprocess.run(
                [
                    "docker",
                    "save",
                    "--output",
                    str(archive),
                    run("docker", "image", "inspect", "--format", "{{.Id}}", ref),
                ],
                check=True,
            )
            command = ["docker", "run", "--rm", "--user", f"{os.getuid()}:{os.getgid()}"]
            for key, value in owner.labels().items():
                command.extend(["--label", key + "=" + value])
            command.extend(
                [
                    "--mount",
                    f"type=bind,src={output},dst=/artifacts",
                    "--mount",
                    f"type=bind,src={cache},dst=/cache",
                    scanner,
                    "image",
                    "--quiet",
                    "--ignorefile",
                    "/dev/null",
                    "--show-suppressed",
                    "--cache-dir",
                    "/cache",
                    "--input",
                    "/artifacts/" + archive.name,
                    "--scanners",
                    "vuln,secret",
                    "--severity",
                    "HIGH,CRITICAL",
                    "--exit-code",
                    "1",
                    "--format",
                    "json",
                    "--output",
                    "/artifacts/" + service + "-security.json",
                ]
            )
            with tarfile.open(archive) as saved:
                manifest_member = saved.extractfile("manifest.json")
                if manifest_member is None:
                    raise ValueError("Docker save manifest missing")
                saved_manifest = json.load(manifest_member)
                config_member = saved.extractfile(saved_manifest[0]["Config"])
                if config_member is None:
                    raise ValueError("Docker save configuration missing")
                identity["configuration_digest"] = (
                    "sha256:" + hashlib.sha256(config_member.read()).hexdigest()
                )
                descriptors = saved_descriptors(
                    saved,
                    identity["configuration_digest"],
                    ref,
                    f"{inspected['Os']}/{inspected['Architecture']}",
                )
                inspected_digest = (inspected.get("Descriptor") or {}).get("digest")
                if inspected_digest and inspected_digest != descriptors["index_digest"]:
                    raise ValueError("exported image index differs from inspected identity")
                if "@" in ref and ref.split("@")[-1] != descriptors["index_digest"]:
                    raise ValueError(
                        "exported image index differs from selected registry reference"
                    )
                (output / (service + "-descriptors.json")).write_text(
                    json.dumps(descriptors, indent=2) + "\n"
                )
            (output / (service + "-identity.json")).write_text(
                json.dumps(identity, indent=2) + "\n"
            )
            report_path = output / (service + "-security.json")
            if report_path.exists():
                raise ValueError(
                    "refuse to overwrite original security report: " + str(report_path)
                )
            try:
                result = subprocess.run(command, check=False)
                try:
                    validate_scan(read(report_path), identity["configuration_digest"], service)
                except (ValueError, OSError, TypeError, KeyError, AttributeError) as error:
                    failures.append(service + ": " + str(error))
                if result.returncode:
                    failures.append(service + ": scanner exit " + str(result.returncode))
            finally:
                archive.unlink(missing_ok=True)
        # The vulnerability DB floats by decision (2026-11-21): record which one judged these bytes.
        command = ["docker", "run", "--rm", "--network", "none"]
        command.extend(["--user", f"{os.getuid()}:{os.getgid()}"])
        for key, value in owner.labels().items():
            command.extend(["--label", key + "=" + value])
        command.extend(["--mount", f"type=bind,src={cache},dst=/cache", scanner])
        command.extend(["version", "--cache-dir", "/cache", "--format", "json"])
        version = subprocess.run(command, check=False, capture_output=True, text=True)
        try:
            recorded = json.loads(version.stdout)
            database = recorded["VulnerabilityDB"]
            if not database.get("Version") or not database.get("UpdatedAt"):
                raise KeyError("VulnerabilityDB Version/UpdatedAt")
            (output / "scanner-version.json").write_text(json.dumps(recorded, indent=2) + "\n")
        except (ValueError, KeyError, TypeError, AttributeError) as error:
            failures.append("scanner database version unrecorded: " + str(error))
    if failures:
        raise ValueError(
            "SECURITY GATE BLOCKED: "
            + ", ".join(failures)
            + "; inspect retained reports, never promote"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "command", choices=("check", "manifest", "postgres-identity", "upgrade-from", "set-version")
    )
    parser.add_argument(
        "version", nargs="?", help="set-version: target release version (no leading v)"
    )
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--publication", action="store_true")
    parser.add_argument("--local", action="store_true")
    parser.add_argument("--backend")
    parser.add_argument("--frontend")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--check", action="store_true", help="postgres-identity: compare pins")
    parser.add_argument(
        "--report-drift",
        action="store_true",
        help="postgres-identity: report drift and apk checksums without failing",
    )
    parser.add_argument(
        "--allow-downgrade",
        action="store_true",
        help="set-version: allow lowering the version below the current inputs.json version",
    )
    parser.add_argument(
        "--write-upgrade-from",
        action="store_true",
        help="set-version: also write backend/alembic/release-upgrade-from.json",
    )
    args = parser.parse_args()
    if args.command == "set-version":
        if not args.version:
            parser.error("set-version requires a target <version>")
        result = set_version(
            args.root,
            args.version,
            allow_downgrade=args.allow_downgrade,
            write_upgrade_from=args.write_upgrade_from,
        )
        print(f"Release version set: {result['previous_version']} -> {result['version']}")
        for path in result["files"]:
            marker = "updated" if path in result["changed_files"] else "unchanged"
            print(f"  {marker}: {path}")
        if result["upgrade_from"] is not None:
            action = (
                "written"
                if result["upgrade_from_written"]
                else "expected (not written; pass --write-upgrade-from to write)"
            )
            print(f"\n{UPGRADE_FROM_FILE} [{action}]:")
            print(json.dumps(result["upgrade_from"], indent=2))
        elif result["upgrade_from_note"]:
            print(f"\n{UPGRADE_FROM_FILE} [not derived]: {result['upgrade_from_note']}")
        print(
            "\nNext step: run 'make api-generate' to update backend/openapi.json and frontend/src/api/schema.d.ts."
        )
        print(f"Then write {RELEASE_TEXTS}/{result['version']}.md, the text of the release page.")
        return
    if args.version:
        parser.error(f"unexpected positional argument for {args.command}: {args.version}")
    locked = inputs(args.root, args.publication)
    if args.command == "upgrade-from":
        result = require_upgrade_from(args.root, locked["version"])
        print(json.dumps(result, indent=2))
        print("UPGRADE_FROM_GUARD_PASSED")
        return
    if args.command == "check" and args.publication:
        require_upgrade_from(args.root, locked["version"])
    if args.command == "postgres-identity":
        platform = native_platform()
        built = local_postgres_identity(
            args.root, report_drift=args.report_drift, platform=platform
        )
        print(json.dumps(built, indent=2))
        if args.check:
            require_pinned_postgres(built, inputs(args.root)["postgresql"], platform)
            print("POSTGRES_IDENTITY_REPRODUCED")
        elif args.report_drift:
            pg = inputs(args.root)["postgresql"]
            if built["platform_digest"] == pg["platform_digests"][platform]:
                print("POSTGRES_IDENTITY_REPRODUCED")
        return
    if args.command == "manifest":
        if not args.backend or not args.frontend or not args.output:
            parser.error("manifest requires --backend, --frontend and --output")
        result = manifest(
            args.root, {"backend": args.backend, "frontend": args.frontend}, args.local
        )
        args.output.write_text(json.dumps(result, indent=2) + "\n")
    print("BETA_RELEASE_INPUTS_PASSED")


if __name__ == "__main__":
    main()
