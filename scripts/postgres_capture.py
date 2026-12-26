#!/usr/bin/env python3
"""Capture the digests a new PostgreSQL image pin needs, for both architectures (no publication).

`build` runs on each native platform and keeps its loopback registry; `join` puts both platform
manifests under one index in another loopback registry and prints the `postgresql` block for
`release/inputs.json`. Nothing is published. Two separate runs must print the same block.
"""

from __future__ import annotations

import argparse
import json
import platform as machine
import re
import subprocess
from pathlib import Path
from typing import Any

from beta_release import (
    DIGEST,
    REGISTRY_IMAGE,
    check_postgres_dockerfile,
    inputs,
    local_postgres_identity,
    read,
    run,
    same_platform,
)
from workflow_resources import Disposable, Owner

# Canonical order of the joined index, and the runners allowed to build each platform.
PLATFORMS = {"linux/amd64": ("x86_64", "amd64"), "linux/arm64": ("aarch64", "arm64")}
VERSION = re.compile(
    r'org\.opencontainers\.image\.version="(19\.0-alpine3\.25-florabase\.[1-9][0-9]*)"'
)
PORT = 5055


def capture_inputs(root: Path) -> dict[str, Any]:
    """The locked inputs, with the version the Dockerfile names.

    The version is part of the image, so a new packaging revision is captured before its digests
    can be written in `release/inputs.json`.
    """
    dockerfile = (root / "postgres/Dockerfile").read_text()
    versions = VERSION.findall(dockerfile)
    if len(versions) != 1:
        raise ValueError("postgres/Dockerfile must name exactly one image version")
    locked = read(root / "release/inputs.json")
    pg = locked["postgresql"]
    if versions[0] == pg["version"]:
        return inputs(root)
    pg = {**pg, "version": versions[0]}
    check_postgres_dockerfile(root, pg)
    return {**locked, "postgresql": pg}


def recipe(locked: dict[str, Any], tree: str) -> dict[str, Any]:
    """Everything that decides the digests: equal for both platforms, and at the join."""
    pg = locked["postgresql"]
    return {
        "version": pg["version"],
        "source_date_epoch": pg["source_date_epoch"],
        "buildkit": locked["buildkit"],
        "context_tree": tree,
    }


def context_tree(root: Path) -> str:
    """The committed build context: captured digests are only valid for exactly this content."""
    if run("git", "-C", str(root), "status", "--porcelain", "--", "postgres"):
        raise ValueError("commit postgres/ before capturing its digests")
    return run("git", "-C", str(root), "rev-parse", "HEAD:postgres")


def build(root: Path, platform: str, output: Path) -> dict[str, Any]:
    if machine.system() != "Linux" or machine.machine() not in PLATFORMS[platform]:
        raise ValueError(f"{platform} must be built on a native runner, without emulation")
    locked = capture_inputs(root)
    tree = context_tree(root)
    store = output / "registry"
    store.mkdir(parents=True)
    built = local_postgres_identity(
        root,
        port=PORT,
        evidence_dir=output,
        locked=locked,
        platform=platform,
        registry_store=store,
    )
    identity = {
        "platform": platform,
        "recipe": recipe(locked, tree),
        "platform_digest": built["platform_digest"],
    }
    (output / "capture.json").write_text(json.dumps(identity, indent=2) + "\n")
    return identity


def checked_captures(captures: list[Path], expected: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Exactly one capture per platform, all built from the same recipe."""
    found: dict[str, dict[str, Any]] = {}
    for directory in captures:
        identity = read(directory / "capture.json")
        platform = identity.get("platform")
        if platform not in PLATFORMS or platform in found:
            raise ValueError(f"unexpected or repeated platform capture: {platform}")
        if identity.get("recipe") != expected:
            raise ValueError(f"{platform} was captured from another version or build context")
        if not DIGEST.fullmatch(str(identity.get("platform_digest"))):
            raise ValueError(f"{platform} capture has no valid digest")
        found[platform] = identity
    if set(found) != set(PLATFORMS):
        raise ValueError("a capture of every platform is needed")
    return {platform: found[platform] for platform in PLATFORMS}


def index_platforms(index: dict[str, Any]) -> dict[str, str]:
    """Digest of each supported platform in an index, refusing a missing or repeated one."""
    result = {}
    for platform in PLATFORMS:
        digests = [
            item["digest"]
            for item in index.get("manifests", [])
            if same_platform(item.get("platform"), platform)
        ]
        if len(digests) != 1:
            raise ValueError(f"image index must hold exactly one {platform} manifest")
        result[platform] = digests[0]
    return result


def inspect(reference: str) -> dict[str, Any]:
    command = ("docker", "buildx", "imagetools", "inspect", reference)
    value: dict[str, Any] = json.loads(run(*command, "--format", "{{json .Manifest}}"))
    return value


def with_platforms(source: dict[str, Any], digests: dict[str, str]) -> dict[str, Any]:
    """The same block with one digest per platform in place of the single amd64 digest."""
    kept = {k: v for k, v in source.items() if k not in {"platform", "platform_digest"}}
    return {**kept, "platform_digests": digests}


def base_platforms(source: dict[str, Any]) -> dict[str, Any]:
    digests = index_platforms(inspect(source["reference"]))
    if digests["linux/amd64"] != source["platform_digest"]:
        raise ValueError(f"{source['reference']} does not hold its pinned amd64 manifest")
    return with_platforms(source, digests)


def join(root: Path, captures: list[Path]) -> dict[str, Any]:
    locked = capture_inputs(root)
    pg = locked["postgresql"]
    found = checked_captures(captures, recipe(locked, context_tree(root)))
    digests = {platform: identity["platform_digest"] for platform, identity in found.items()}
    owner = Owner.disposable("verification-build", root)
    registry = owner.project + "-registry"
    repository = f"127.0.0.1:{PORT}/{pg['repository'].removeprefix('ghcr.io/')}"
    tag = f"{repository}:{pg['version']}"
    with Disposable(owner):
        command = ["docker", "run", "-d", "--name", registry]
        for key, value in owner.labels().items():
            command.extend(["--label", key + "=" + value])
        command.extend(["-p", f"127.0.0.1:{PORT}:5000", REGISTRY_IMAGE])
        subprocess.run(command, check=True, stdout=subprocess.DEVNULL)
        for directory in captures:
            subprocess.run(
                ["docker", "cp", f"{directory}/registry/.", f"{registry}:/var/lib/registry"],
                check=True,
            )
        sources = [f"{repository}@{digest}" for digest in digests.values()]
        subprocess.run(
            ["docker", "buildx", "imagetools", "create", "--tag", tag, *sources], check=True
        )
        index = inspect(tag)
    if [item.get("digest") for item in index.get("manifests", [])] != list(digests.values()):
        raise ValueError("the joined index must hold the captured manifests in canonical order")
    if index_platforms(index) != digests:
        raise ValueError("the joined index names another platform for a captured manifest")
    if not DIGEST.fullmatch(str(index.get("digest"))):
        raise ValueError("the joined index has no valid digest")
    fragment = with_platforms(pg, digests)
    fragment["index_digest"] = index["digest"]
    fragment["reference"] = f"{pg['repository']}:{pg['version']}@{index['digest']}"
    fragment["upstream"] = base_platforms(pg["upstream"])
    fragment["converter"] = base_platforms(pg["converter"])
    return fragment


def report(root: Path, identity: dict[str, Any]) -> None:
    pg = read(root / "release/inputs.json")["postgresql"]
    if identity["recipe"]["version"] != pg["version"] or identity["platform"] != pg["platform"]:
        print("POSTGRES_CAPTURED: no pin to compare with yet")
    elif identity["platform_digest"] == pg["platform_digest"]:
        print("POSTGRES_IDENTITY_REPRODUCED")
    else:
        print("POSTGRES_IDENTITY_DRIFT (informational; published image is unchanged)")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    commands = parser.add_subparsers(dest="command", required=True)
    build_parser = commands.add_parser("build")
    build_parser.add_argument("--platform", choices=tuple(PLATFORMS), required=True)
    build_parser.add_argument("--output", type=Path, required=True)
    join_parser = commands.add_parser("join")
    join_parser.add_argument("captures", type=Path, nargs="+")
    args = parser.parse_args()
    if args.command == "build":
        identity = build(args.root, args.platform, args.output)
        print(json.dumps(identity, indent=2))
        report(args.root, identity)
        return
    fragment = join(args.root, args.captures)
    if fragment["version"] == read(args.root / "release/inputs.json")["postgresql"]["version"]:
        print("TRIAL ONLY: a pinned version is never pinned again; move postgres/ to the next .N.")
    print("POSTGRES_PIN_FRAGMENT (postgresql in release/inputs.json):")
    print(json.dumps(fragment, indent=2))


if __name__ == "__main__":
    main()
