#!/usr/bin/env python3
"""Run a local release preflight with the exact workflow-pinned Docker Buildx client.

The protected publisher requires the Buildx version every release workflow installs. A developer
host usually carries a newer distribution plugin, so the local preflight provisions the official
`docker/buildx` release binary into a private per-user cache, verifies its pinned SHA-256 and size,
and exposes it to the wrapped command through a temporary `DOCKER_CONFIG` that holds only
`cli-plugins/docker-buildx`. The user's global Docker configuration, contexts and builders are not
read or changed; the default context and socket stay in force, so the publisher's own toolchain
check (exact version, no `DOCKER_CONTEXT`/`BUILDX_BUILDER`/`DOCKER_HOST`) still decides.

Usage: local-buildx.py -- <command> [args...]
"""

from __future__ import annotations

import hashlib
import os
import platform
import stat
import subprocess
import sys
import tempfile
import urllib.request
from collections.abc import Callable, Iterator, Mapping
from pathlib import Path
from typing import IO

from workflow_resources import FileLock

VERSION = "v0.38.1"
MACHINES = {"x86_64": "amd64", "amd64": "amd64", "aarch64": "arm64", "arm64": "arm64"}
# SHA-256 and size from the release's checksums.txt, cross-checked against the GitHub Release API.
PINS = {
    "amd64": ("e25d5cd675092bb5d1d03632fdc46cdf3fede7b514dc5f023a105e00d3ce5ad4", 68366498),
    "arm64": ("3b83b3731916ba433feccaaa689fe5bcdc81c641d92c8e6c2ea865dfa141c97a", 63766690),
}
CHUNK = 1 << 20

Fetch = Callable[[str], IO[bytes]]


def _open_url(url: str) -> IO[bytes]:
    response: IO[bytes] = urllib.request.urlopen(url, timeout=60)
    return response


def native_arch() -> str:
    arch = MACHINES.get(platform.machine())
    if sys.platform != "linux" or arch is None:
        raise ValueError("local release preflight requires native linux/amd64 or linux/arm64")
    return arch


def asset_url(arch: str) -> str:
    return f"https://github.com/docker/buildx/releases/download/{VERSION}/buildx-{VERSION}.linux-{arch}"


def cache_directory(env: Mapping[str, str]) -> Path:
    base = Path(env.get("XDG_CACHE_HOME") or Path.home() / ".cache")
    return base / "florabase" / "buildx" / VERSION


def private_directory(path: Path) -> None:
    """Create or accept only an owned, real directory no other account can write.

    Missing ancestors are created private too; existing ones are left as the account has them.
    """
    for directory in (*reversed(path.parents), path):
        if not directory.exists():
            directory.mkdir(mode=0o700)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
        raise ValueError(f"unsafe Buildx cache directory: {path}")


def digest(path: Path) -> str:
    sha = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(CHUNK), b""):
            sha.update(chunk)
    return sha.hexdigest()


def _chunks(source: IO[bytes]) -> Iterator[bytes]:
    while chunk := source.read(CHUNK):
        yield chunk


def provision(
    cache: Path, env: Mapping[str, str], fetch: Fetch = _open_url, arch: str = "amd64"
) -> Path:
    """Return the verified cached binary, downloading it once if absent.

    A cached file that no longer matches the pin is refused rather than replaced, because it can
    only mean local tampering or corruption that the operator should see.
    """
    expected_sha, expected_size = PINS[arch]
    private_directory(cache)
    binary = cache / "docker-buildx"
    with FileLock(cache / "lock", "Buildx preparation"):
        if binary.is_symlink() or (binary.exists() and not binary.is_file()):
            raise ValueError(f"unsafe cached Buildx entry: {binary}")
        if binary.exists():
            info = binary.stat()
            if info.st_uid != os.getuid() or info.st_mode & 0o022:
                raise ValueError(f"unsafe cached Buildx permissions: {binary}")
            if info.st_size != expected_size or digest(binary) != expected_sha:
                raise ValueError(
                    f"cached Buildx {VERSION} does not match the pinned SHA-256; "
                    f"inspect and delete {binary}, then retry"
                )
            return binary
        if env.get("FLORABASE_RELEASE_OFFLINE") == "1":
            raise ValueError(f"offline preflight: verified Buildx {VERSION} is not cached")
        handle, name = tempfile.mkstemp(prefix=".download-", dir=cache)
        partial = Path(name)
        try:
            sha = hashlib.sha256()
            size = 0
            with os.fdopen(handle, "wb") as target, fetch(asset_url(arch)) as source:
                for chunk in _chunks(source):
                    size += len(chunk)
                    if size > expected_size:
                        raise ValueError(f"Buildx {VERSION} download exceeds the pinned size")
                    sha.update(chunk)
                    target.write(chunk)
            if size != expected_size or sha.hexdigest() != expected_sha:
                raise ValueError(f"Buildx {VERSION} download does not match the pinned SHA-256")
            partial.chmod(0o700)
            os.replace(partial, binary)
        finally:
            partial.unlink(missing_ok=True)
        return binary


def plugin_config(config: Path, binary: Path) -> None:
    """Populate an empty private DOCKER_CONFIG whose only content is the pinned plugin."""
    plugins = config / "cli-plugins"
    plugins.mkdir(mode=0o700)
    (plugins / "docker-buildx").symlink_to(binary)


def main(argv: list[str]) -> int:
    if not argv or argv[0] != "--" or len(argv) < 2:
        raise SystemExit("usage: local-buildx.py -- <command> [args...]")
    arch = native_arch()
    os.umask(0o077)
    binary = provision(cache_directory(os.environ), os.environ, arch=arch)
    with tempfile.TemporaryDirectory(prefix="florabase-buildx-config-") as temporary:
        config = Path(temporary)
        plugin_config(config, binary)
        env = dict(os.environ, DOCKER_CONFIG=str(config))
        reported = subprocess.check_output(
            ["docker", "buildx", "version"], env=env, text=True
        ).split()
        if reported[1:2] != [VERSION]:
            raise ValueError(f"pinned Buildx {VERSION} was not selected: {' '.join(reported)}")
        print(f"Local preflight Buildx: {VERSION} ({binary})", flush=True)
        return subprocess.run(argv[1:], env=env, check=False).returncode


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
