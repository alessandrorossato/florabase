#!/usr/bin/env python3
"""Protected CI publication only. Candidates are scanned and pulled before version promotion.

Each platform is built, scanned and smoked natively by `build_candidate`, which hands over its
registry store. `run_join` checks every handoff, joins the platforms in a loopback registry and
only then copies the finished indexes to the destination and promotes them.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import shutil
import socket
import subprocess
import tarfile
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections.abc import Callable, Iterator
from contextlib import ExitStack, contextmanager
from pathlib import Path
from typing import Any

from beta_release import (
    INSTALL_COMPOSE,
    POSTGRES_CONVERTER_FROM_MAJOR,
    POSTGRES_LATEST_MAJOR,
    POSTGRES_REPOSITORY,
    REGISTRY_IMAGE,
    SOURCE,
    SUPPORTED_PLATFORMS,
    architecture,
    build_application_image,
    check_postgres_record,
    inputs,
    local_postgres_identity,
    locate_draft_release,
    manifest,
    native_platform,
    postgres_sbom,
    prepare_release_assets,
    promote_image,
    read,
    registry_index,
    release_asset_inventory,
    release_attestation_inputs,
    release_finalization_inputs,
    require_postgres_latest_promotion_allowed,
    require_remote_release_tag,
    require_upgrade_from,
    run,
    run_artifact_smoke,
    run_smoke_process,
    scan_images,
    software_bill_of_materials,
    validate_release_assets,
)
from workflow_resources import Disposable, Owner

REGISTRY = "ghcr.io"
WORKFLOW = ".github/workflows/beta-images.yml"
BUILDX_VERSION = "v0.38.1"
REPOSITORY = SOURCE.removeprefix("https://github.com/")
RegistryLookup = Callable[[str, str], str | None]
MANIFEST_MEDIA_TYPES = (
    "application/vnd.oci.image.index.v1+json",
    "application/vnd.docker.distribution.manifest.list.v2+json",
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.docker.distribution.manifest.v2+json",
)
HANDOFF = "handoff.json"
REGISTRY_STORE = "registry-store.tar"
CANDIDATE_MANIFEST = "candidate-manifest.json"
SERVICES = ("postgresql", "backend", "frontend")
ABSENT_CODES = {"MANIFEST_UNKNOWN", "NAME_UNKNOWN"}


def registry_token(
    repository: str, actor: str = "", secret: str = "", actions: str = "pull,push"
) -> str:
    """Exchange credentials (or anonymous pull-only scope) for a registry token.

    The pull,push scope is the one a push itself requests, so a package that does not exist yet
    is still authorized; the token is only used for read requests here.
    """
    if bool(actor) != bool(secret):
        raise ValueError("registry credentials require both actor and secret")
    if not actor and actions != "pull":
        raise ValueError("anonymous registry token requests are restricted to pull scope")
    query = urllib.parse.urlencode(
        {"service": REGISTRY, "scope": "repository:" + repository + ":" + actions}
    )
    headers: dict[str, str] = {}
    if actor:
        basic = base64.b64encode((actor + ":" + secret).encode()).decode()
        headers["Authorization"] = "Basic " + basic
    request = urllib.request.Request(
        "https://" + REGISTRY + "/token?" + query,
        headers=headers,
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            token = json.loads(response.read()).get("token")
    except urllib.error.HTTPError as error:
        error.close()
        raise ValueError(
            f"registry refused credentials for {repository} (HTTP {error.code})"
        ) from error
    except (OSError, ValueError, AttributeError) as error:
        raise ValueError(
            f"registry token request for {repository} failed: {type(error).__name__}"
        ) from error
    if not isinstance(token, str) or not token:
        raise ValueError(f"registry token response for {repository} is malformed")
    return token


def published_digest(
    repository: str,
    tag: str,
    actor: str = "",
    secret: str = "",
    actions: str = "pull,push",
) -> str | None:
    """Return the published index/manifest digest, or None only for a definite absence.

    Every other outcome (authorization, availability, network, malformed or inconsistent
    responses) raises, so an ambiguous lookup can never be mistaken for an unpublished tag.
    """
    if not re.fullmatch(r"[a-z0-9_./-]+", repository) or not re.fullmatch(
        r"(?:[\w.-]+|sha256:[a-f0-9]{64})", tag
    ):
        raise ValueError("invalid registry reference")
    token = registry_token(repository, actor, secret, actions)
    return lookup_manifest("https://" + REGISTRY, repository, tag, token)


def lookup_manifest(origin: str, repository: str, tag: str, token: str = "") -> str | None:
    headers = {"Accept": ", ".join(MANIFEST_MEDIA_TYPES)}
    if token:
        headers["Authorization"] = "Bearer " + token
    reference = origin + "/v2/" + repository + "/manifests/" + tag
    request = urllib.request.Request(reference, headers=headers)
    open_manifest: Callable[..., Any] = urllib.request.urlopen
    if origin.startswith("http://127.0.0.1:"):
        open_manifest = urllib.request.build_opener(urllib.request.ProxyHandler({})).open
    try:
        with open_manifest(request, timeout=30) as response:
            body = response.read()
            header = response.headers.get("Docker-Content-Digest", "")
            media_type = response.headers.get("Content-Type", "").split(";")[0].strip()
    except urllib.error.HTTPError as error:
        with error:
            try:
                document = json.loads(error.read())
            except ValueError:
                document = None
        errors = document.get("errors") if isinstance(document, dict) else None
        if (
            error.code == 404
            and isinstance(errors, list)
            and errors
            and all(
                isinstance(item, dict)
                and isinstance(item.get("code"), str)
                and item["code"] in ABSENT_CODES
                for item in errors
            )
        ):
            return None
        raise ValueError(
            f"cannot determine whether {reference} exists (HTTP {error.code})"
        ) from error
    except (OSError, ValueError) as error:
        raise ValueError(
            f"cannot determine whether {reference} exists: {type(error).__name__}"
        ) from error
    digest = "sha256:" + hashlib.sha256(body).hexdigest()
    try:
        document = json.loads(body)
    except ValueError:
        document = None
    if (
        media_type not in MANIFEST_MEDIA_TYPES
        or not isinstance(document, dict)
        or document.get("schemaVersion") != 2
        or header != digest
    ):
        raise ValueError(f"registry returned a malformed manifest for {reference}")
    return digest


def require_publication_identity(sha: str) -> None:
    if (
        os.environ.get("GITHUB_ACTIONS") != "true"
        or os.environ.get("GITHUB_REF") != "refs/heads/main"
        or sha != os.environ.get("GITHUB_SHA")
        or os.environ.get("GITHUB_EVENT_NAME") != "workflow_dispatch"
        or os.environ.get("GITHUB_REPOSITORY") != SOURCE.removeprefix("https://github.com/")
        or os.environ.get("GITHUB_WORKFLOW_REF")
        != SOURCE.removeprefix("https://github.com/")
        + "/.github/workflows/beta-images.yml@refs/heads/main"
        or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
        or os.environ.get("APPROVED_SHA") != sha
        or run("git", "status", "--porcelain")
    ):
        raise ValueError("publication only runs in protected manual CI at the workflow commit")


class Publication:
    """Record a failed or interrupted stage before doing work that can mutate the registry."""

    def __init__(self, output: Path, *, create: bool = True) -> None:
        self.path = output / "diagnostics/publication-state.json"
        if create:
            output.mkdir(parents=True, exist_ok=False, mode=0o700)
            self.path.parent.mkdir()
            self.state: dict[str, Any] = {"stages": {}, "promoted": {}, "promoted_latest": {}}
        else:
            self.state = read(self.path)

    def save(self) -> None:
        temporary = self.path.with_suffix(".tmp")
        temporary.write_text(json.dumps(self.state, indent=2) + "\n")
        temporary.replace(self.path)

    @contextmanager
    def stage(self, name: str) -> Iterator[None]:
        stage = {"status": "running"}
        self.state["stages"][name] = stage
        self.save()
        print(f"{name}: START", flush=True)
        try:
            yield
        except BaseException as error:
            stage.update(status="failed", error=str(error))
            self.save()
            print(f"{name}: FAIL ({error})", flush=True)
            raise
        else:
            stage["status"] = "passed"
            self.save()
            print(f"{name}: PASS", flush=True)


@contextmanager
def disposable_registry(root: Path) -> Iterator[tuple[str, int, str]]:
    """Start a uniquely owned registry, published only on this daemon's loopback."""
    owner = Owner.disposable("workflow-smoke", root)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = int(listener.getsockname()[1])
    host = f"127.0.0.1:{port}"
    with Disposable(owner):
        command = ["docker", "run", "-d", "--name", owner.project + "-registry"]
        for key, value in owner.labels().items():
            command.extend(["--label", key + "=" + value])
        subprocess.run(
            [*command, "-p", host + ":5000", REGISTRY_IMAGE],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        deadline = time.monotonic() + 30
        # Never proxy the disposable registry through an operator's HTTP proxy.
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        while True:
            try:
                with opener.open(f"http://{host}/v2/", timeout=2):
                    break
            except OSError:
                if time.monotonic() >= deadline:
                    raise
                time.sleep(0.25)
        yield host, port, owner.project + "-registry"


@contextmanager
def pinned_builder(image: str, host: str) -> Iterator[str]:
    builder = "beta-" + uuid.uuid4().hex
    with tempfile.TemporaryDirectory(prefix="beta-builder-") as temporary:
        command = [
            "docker",
            "buildx",
            "create",
            "--name",
            builder,
            "--driver",
            "docker-container",
            "--driver-opt",
            "image=" + image,
        ]
        if host != REGISTRY:
            config = Path(temporary) / "buildkitd.toml"
            config.write_text(f'[registry."{host}"]\n  http = true\n  insecure = true\n')
            command.extend(["--driver-opt", "network=host", "--buildkitd-config", str(config)])
        subprocess.run(command, check=True)
        try:
            yield builder
        finally:
            subprocess.run(["docker", "buildx", "rm", builder], check=True)


def check_toolchain() -> None:
    if run("docker", "buildx", "version").split()[1:2] != [BUILDX_VERSION]:
        raise ValueError(f"release requires Docker Buildx {BUILDX_VERSION}")
    if (
        os.environ.get("DOCKER_HOST")
        or os.environ.get("DOCKER_CONTEXT", "default") != "default"
        or os.environ.get("BUILDX_BUILDER")
        or run("docker", "context", "show") != "default"
        or run(
            "docker",
            "context",
            "inspect",
            "default",
            "--format",
            "{{.Endpoints.docker.Host}}",
        )
        != "unix:///var/run/docker.sock"
    ):
        raise ValueError("release requires the default local Docker socket and no builder override")
    native_platform()


def inspect_versions(lookup: RegistryLookup, version: str, pg: dict[str, Any]) -> bool:
    for service in ("backend", "frontend"):
        if lookup(f"{REPOSITORY}-{service}", version) is not None:
            raise ValueError(f"{service} versioned image already exists; refuse to resume")
    published = lookup(POSTGRES_REPOSITORY.removeprefix(REGISTRY + "/"), pg["version"])
    if published is not None and published != pg["index_digest"]:
        raise ValueError("published PostgreSQL tag differs from the pinned identity")
    return published is not None


def published_postgres_status(lookup: RegistryLookup, pg: dict[str, Any]) -> bool:
    """Check whether the pinned PostgreSQL version is already published in GHCR.

    Returns False only on a definite absence of the version tag. Any registry/network
    error, digest mismatch, or missing pinned digest fails closed.
    """
    pg_repo = pg["repository"].removeprefix(REGISTRY + "/")
    tag_digest = lookup(pg_repo, pg["version"])
    if tag_digest is None:
        return False
    if tag_digest != pg["index_digest"]:
        raise ValueError(
            f"published PostgreSQL tag {pg['version']} digest {tag_digest} "
            f"differs from pinned {pg['index_digest']}"
        )
    by_digest = lookup(pg_repo, pg["index_digest"])
    if by_digest is None:
        raise ValueError(
            f"pinned PostgreSQL digest {pg['index_digest']} not found in {REGISTRY} "
            f"while {pg['version']} is published"
        )
    if by_digest != pg["index_digest"]:
        raise ValueError(
            f"published PostgreSQL digest {by_digest} differs from pinned {pg['index_digest']}"
        )
    return True


def copy_published_postgres(
    source: str, destination: str, pg: dict[str, Any], registry_host: str
) -> None:
    """Copy a published PostgreSQL index by digest into a disposable registry and verify pins."""
    subprocess.run(
        [
            "docker",
            "buildx",
            "imagetools",
            "create",
            "--prefer-index=false",
            "--tag",
            destination,
            source,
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
    if copied.get("digest") != pg["index_digest"]:
        raise ValueError(
            f"copied PostgreSQL index digest {copied.get('digest')} != pinned {pg['index_digest']}"
        )
    dest_repo = destination.rsplit(":", 1)[0]
    check_postgres_record(registry_index(f"{dest_repo}@{pg['index_digest']}", registry_host), pg)


def copy_smoke_artifact(root: Path, artifact: Path, manifest_path: Path) -> None:
    artifact.mkdir()
    for name in (
        "manifest.schema.json",
        "inputs.json",
        "requirements.txt",
        "bootstrap.json",
    ):
        shutil.copyfile(root / "release" / name, artifact / name)
    for name in (
        "release-tools.py",
        "smoke-beta-images.py",
        "beta_release.py",
        "disposable_workflow.py",
        "compose_stacks.py",
        "workflow_resources.py",
    ):
        shutil.copyfile(root / "scripts" / name, artifact / name)
    # The smoke command always reads this name, whatever the build calls its candidate.
    shutil.copyfile(manifest_path, artifact / "release-manifest.json")


def run_portable_smoke(
    root: Path, compose: Path, refs: dict[str, str], alembic_head: str, log_path: Path
) -> None:
    with log_path.open("w") as log:
        run_smoke_process(
            [
                "python3",
                str(root / "scripts/smoke-portable-compose.py"),
                str(compose),
                refs["backend"],
                "--frontend-image",
                refs["frontend"],
                "--postgres-image",
                refs["postgresql"],
                "--alembic-head",
                alembic_head,
            ],
            root,
            log,
        )


def run_postgres_conversion_smoke(
    root: Path, refs: dict[str, str], log_path: Path, platform: str
) -> None:
    """Prove PG 18 converts cleanly to the candidate PG 19 images.

    linux/amd64 starts from the published beta.17 images, which do not exist for linux/arm64.
    """
    with log_path.open("w") as log:
        run_smoke_process(
            [
                "python3",
                str(root / "scripts/smoke-postgres-18-to-19.py"),
                "--mode",
                "smoke",
                "--origin",
                "beta17" if platform == "linux/amd64" else "official",
                "--postgres-image",
                refs["postgresql"],
                "--backend-image",
                refs["backend"],
                "--frontend-image",
                refs["frontend"],
            ],
            root,
            log,
        )


def release_create_command(request: dict[str, Any], assets: Path) -> list[str]:
    return [
        "gh",
        "release",
        "create",
        request["tag"],
        *[str(assets / name) for name in request["assets"]],
        "--repo",
        REPOSITORY,
        "--verify-tag",
        "--target",
        request["target_commitish"],
        "--draft",
        *(["--prerelease"] if request["prerelease"] else []),
        "--title",
        request["title"],
        "--notes-file",
        str(assets / "RELEASE.md"),
    ]


def file_sha256(path: Path) -> str:
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def prepare(root: Path, publication: Publication, protected: bool) -> tuple[dict[str, Any], str]:
    """The checks both halves of the pipeline start with, on a clean and exact checkout."""
    locked = inputs(root, publication=True)
    require_upgrade_from(root, locked["version"])
    sha = run("git", "rev-parse", "HEAD")
    if run("git", "status", "--porcelain"):
        raise ValueError("release preparation requires a clean source tree")
    require_postgres_latest_promotion_allowed(
        locked["postgresql"],
        conversion_smoke_passed=False,
        latest_major=POSTGRES_LATEST_MAJOR,
        require_smoke=False,
    )
    publication.state.update(
        source_sha=sha,
        version=locked["version"],
        mode="protected" if protected else "local",
    )
    if protected:
        publication.state.update(
            run_id=os.environ["GITHUB_RUN_ID"], run_attempt=os.environ["GITHUB_RUN_ATTEMPT"]
        )
    check_toolchain()
    return locked, sha


def write_handoff(directory: Path, value: dict[str, Any]) -> str:
    """Describe every file beside it; the returned digest travels outside this directory."""
    files = {path.name: file_sha256(path) for path in sorted(directory.iterdir())}
    path = directory / HANDOFF
    path.write_text(json.dumps({**value, "files": files}, indent=2) + "\n")
    return file_sha256(path)


def read_handoff(
    directory: Path, digest: str, platform: str, expected: dict[str, Any]
) -> dict[str, Any]:
    """Accept only what the job for this platform produced from this commit and these inputs."""
    path = directory / HANDOFF
    if not re.fullmatch(r"[0-9a-f]{64}", digest) or file_sha256(path) != digest:
        raise ValueError(f"{platform} handoff differs from the one its build job reported")
    value = read(path)
    names = {REGISTRY_STORE, CANDIDATE_MANIFEST, postgres_sbom(platform)}
    if {entry.name for entry in directory.iterdir()} != names | {HANDOFF} or set(
        value["files"]
    ) != names:
        raise ValueError(f"{platform} handoff has missing or unexpected files")
    for name in sorted(names):
        if (directory / name).is_symlink() or file_sha256(directory / name) != value["files"][name]:
            raise ValueError(f"{platform} handoff file changed after the build: {name}")
    if value["platform"] != platform or any(
        value.get(key) != item for key, item in expected.items()
    ):
        raise ValueError(f"{platform} handoff belongs to another platform, commit or run")
    if set(value["images"]) != set(SERVICES):
        raise ValueError(f"{platform} handoff does not name every image")
    if not value["scanned"] or not value["smoked"]:
        raise ValueError(f"{platform} handoff was not scanned and smoked")
    return value


def handoff_identity(locked: dict[str, Any], sha: str) -> dict[str, Any]:
    """Equal in the build jobs and the join; a rerun keeps the run id and changes the attempt."""
    return {
        "schema": 1,
        "version": locked["version"],
        "source_sha": sha,
        "build_inputs": locked,
        "run_id": os.environ.get("GITHUB_RUN_ID"),
    }


def build_candidate(
    root: Path,
    output: Path,
    platform: str | None = None,
    upstream_lookup: RegistryLookup | None = None,
    require_new_version: bool = False,
) -> str:
    """Build, scan and smoke one native platform. Every write stays in a loopback registry.

    Returns the SHA-256 of the handoff, which the join must receive by another way than the files.
    """
    publication = Publication(output)
    diagnostics = publication.path.parent
    state = publication.state
    handoff = output / "handoff"
    with ExitStack() as resources:
        with publication.stage("PREPARE"):
            locked, sha = prepare(root, publication, protected=False)
            version, pg = locked["version"], locked["postgresql"]
            native = native_platform()
            if platform not in {None, native}:
                raise ValueError(f"{platform} must be built on a native runner, not on {native}")
            platform = native
            if platform not in locked["platforms"]:
                raise ValueError(f"{platform} is not a platform of this release")
            state["platform"] = platform
            handoff.mkdir()

        with publication.stage("VALIDATE"):
            pg_lookup = upstream_lookup or (
                lambda repository, ref: published_digest(repository, ref, actions="pull")
            )
            if require_new_version:
                # Fail before the long build; the join checks again with its own credentials.
                inspect_versions(pg_lookup, version, pg)
            published = published_postgres_status(pg_lookup, pg)
            state["postgres_published"] = published

        with publication.stage("CANDIDATES"):
            host, _, registry = resources.enter_context(disposable_registry(root))
            builder = resources.enter_context(pinned_builder(locked["buildkit"], host))
            pg_repository = host + "/" + pg["repository"].removeprefix(REGISTRY + "/")
            candidate = pg_repository + ":candidate-" + builder
            if published:
                # An already-published version is never rebuilt: copy the exact index by digest.
                copy_published_postgres(
                    f"{pg['repository']}@{pg['index_digest']}", candidate, pg, host
                )
                pg_digest = pg["index_digest"]
            else:
                # Build in a separate scratch registry, prove this platform's pin, then copy.
                with disposable_registry(root) as (_, port, _):
                    pg_digest = local_postgres_identity(
                        root,
                        port=port,
                        destination=candidate,
                        manage_registry=False,
                        evidence_dir=diagnostics / "postgres-reproducibility",
                        platform=platform,
                    )["index_digest"]
            refs = {"postgresql": pg_repository + "@" + pg_digest}
            state["images"] = refs
            publication.save()
            for service in ("backend", "frontend"):
                refs[service] = build_application_image(
                    root,
                    builder,
                    service,
                    f"{host}/{REPOSITORY}-{service}:candidate-{builder}",
                    version,
                    sha,
                    int(run("git", "show", "-s", "--format=%ct", "HEAD")),
                    locked["sbom_generator"],
                    diagnostics / (service + "-build.json"),
                    platform,
                )
                publication.save()
            value = manifest(
                root,
                {service: refs[service] for service in ("backend", "frontend")},
                local=False,
                registry_host=host,
                postgres_reference=refs["postgresql"],
                candidate_platform=platform,
            )
            candidate_path = handoff / CANDIDATE_MANIFEST
            candidate_path.write_text(json.dumps(value, indent=2) + "\n")

        with publication.stage("SCAN/SMOKE"):
            for ref in refs.values():
                subprocess.run(["docker", "pull", "--platform", platform, ref], check=True)
            scan_images(refs, diagnostics / "scans", locked["scanner"])
            software_bill_of_materials(
                refs["postgresql"], handoff / postgres_sbom(platform), locked["scanner"]
            )
            artifact = diagnostics / "smoke-artifact"
            copy_smoke_artifact(root, artifact, candidate_path)
            with (diagnostics / "image-smoke.log").open("w") as log:
                run_artifact_smoke(
                    artifact,
                    local=False,
                    log=log,
                    postgres_image=refs["postgresql"],
                    registry_host=host,
                )
            run_portable_smoke(
                root,
                root / INSTALL_COMPOSE,
                refs,
                value["alembic_head"],
                diagnostics / "portable-smoke.log",
            )
            if POSTGRES_LATEST_MAJOR != POSTGRES_CONVERTER_FROM_MAJOR:
                run_postgres_conversion_smoke(
                    root, refs, diagnostics / "pg18-to-19-smoke.log", platform
                )
                state["conversion_smoke_passed"] = True
                publication.save()

        with publication.stage("HANDOFF"):
            store = output / "registry"
            store.mkdir()
            subprocess.run(
                ["docker", "cp", f"{registry}:/var/lib/registry/.", str(store)], check=True
            )
            with tarfile.open(handoff / REGISTRY_STORE, "w") as archive:
                archive.add(store, arcname=".")
            shutil.rmtree(store)
            digest = write_handoff(
                handoff,
                {
                    **handoff_identity(locked, sha),
                    "platform": platform,
                    "images": {
                        service: {
                            key: item
                            for key, item in registry_index(refs[service], host).items()
                            if key != "reference"
                        }
                        for service in SERVICES
                    },
                    "postgres_published": published,
                    "scanned": True,
                    "smoked": True,
                    "conversion_smoke_passed": bool(state.get("conversion_smoke_passed")),
                },
            )
            state["handoff_sha256"] = digest
    print(f"HANDOFF {platform} sha256={digest}", flush=True)
    return digest


def raw_index(reference: str) -> dict[str, Any]:
    value: dict[str, Any] = json.loads(
        run(
            "docker", "buildx", "imagetools", "inspect", reference, "--format", "{{json .Manifest}}"
        )
    )
    return value


def copy_index(source: str, destination: str) -> str:
    """Copy one index byte for byte under a tag and return its immutable reference."""
    subprocess.run(
        [
            "docker",
            "buildx",
            "imagetools",
            "create",
            "--prefer-index=false",
            "--tag",
            destination,
            source,
        ],
        check=True,
    )
    digest = source.split("@")[1]
    if raw_index(destination).get("digest") != digest:
        raise ValueError("copying an image index changed its digest")
    return destination.rsplit(":", 1)[0] + "@" + digest


def join_images(
    staging: str,
    handoffs: dict[str, dict[str, Any]],
    pg: dict[str, Any],
    partial: bool = False,
) -> dict[str, str]:
    """Join the native images of each service into one index inside the staging registry.

    The joined index must keep each platform manifest, and each BuildKit attestation, unchanged.
    """
    refs = {}
    for service in SERVICES:
        suffix = "postgres" if service == "postgresql" else service
        repository = f"{staging}/{REPOSITORY}-{suffix}"
        parts = [handoff["images"][service] for handoff in handoffs.values()]
        sources = [f"{repository}@{part['index_digest']}" for part in parts]
        if len(set(sources)) == 1:
            # One platform, or a published PostgreSQL index that already holds all of them.
            refs[service] = sources[0]
            continue
        if service == "postgresql":
            # The pinned index holds only the platform manifests, in canonical order.
            sources = [
                f"{repository}@{handoff['images'][service]['platform_digests'][platform]}"
                for platform, handoff in handoffs.items()
            ]
        before = [item for part in sources for item in raw_index(part).get("manifests", [])]
        subprocess.run(
            [
                "docker",
                "buildx",
                "imagetools",
                "create",
                "--tag",
                repository + ":joined",
                *sources,
            ],
            check=True,
        )
        joined = raw_index(repository + ":joined")
        kept = {item["digest"] for item in joined.get("manifests", [])}
        if service != "postgresql" and kept != {item["digest"] for item in before}:
            raise ValueError(f"joining {service} lost or added a manifest")
        refs[service] = f"{repository}@{joined['digest']}"
    for service, reference in refs.items():
        record = registry_index(reference, staging)
        if service == "postgresql":
            check_postgres_record(record, pg, next(iter(handoffs)) if partial else None)
        elif record["platform_digests"] != {
            platform: handoff["images"][service]["platform_digests"][platform]
            for platform, handoff in handoffs.items()
        }:
            raise ValueError(f"joined {service} index differs from the tested platform images")
    return refs


def load_registry_stores(
    registry: str, candidates: dict[str, tuple[Path, str]], work: Path
) -> None:
    """Add every platform's content-addressed store to the staging registry."""
    for platform, (directory, _) in candidates.items():
        store = work / architecture(platform)
        store.mkdir()
        with tarfile.open(directory / REGISTRY_STORE) as archive:
            archive.extractall(store, filter="data")
        subprocess.run(["docker", "cp", f"{store}/.", f"{registry}:/var/lib/registry"], check=True)


def run_join(
    root: Path,
    output: Path,
    candidates: dict[str, tuple[Path, str]],
    remote_lookup: RegistryLookup | None = None,
    remote_gate: Callable[[], None] | None = None,
    partial: bool = False,
) -> Publication:
    """Join tested platforms, then validate and promote. Without callbacks, all writes are local.

    `candidates` maps each platform to its handoff directory and the digest its job reported.
    `partial` lets one computer rehearse with only its own platform; publication never may.
    """
    if partial and remote_lookup is not None:
        raise ValueError("a partial join is only a local rehearsal")
    publication = Publication(output)
    assets = output / "assets"
    state = publication.state
    with ExitStack() as resources:
        with publication.stage("PREPARE"):
            locked, sha = prepare(root, publication, protected=remote_lookup is not None)
            version, pg = locked["version"], locked["postgresql"]
            assets.mkdir()

        with publication.stage("HANDOFFS"):
            platforms = [p for p in locked["platforms"] if p in candidates]
            if set(candidates) != set(platforms) or (
                platforms != locked["platforms"] and not (partial and len(platforms) == 1)
            ):
                raise ValueError("the join needs one handoff for exactly every release platform")
            candidates = {platform: candidates[platform] for platform in platforms}
            handoffs = {
                platform: read_handoff(directory, digest, platform, handoff_identity(locked, sha))
                for platform, (directory, digest) in candidates.items()
            }
            partial = platforms != locked["platforms"]
            state["platforms"] = platforms
            state["conversion_smoke_passed"] = all(
                handoff["conversion_smoke_passed"] for handoff in handoffs.values()
            )
            if (
                POSTGRES_LATEST_MAJOR != POSTGRES_CONVERTER_FROM_MAJOR
                and not state["conversion_smoke_passed"]
            ):
                raise ValueError("a platform was built without the PostgreSQL conversion smoke")

        with publication.stage("VALIDATE"):
            if remote_lookup is None:
                host, _, _ = resources.enter_context(disposable_registry(root))

                def local_lookup(repository: str, tag: str) -> str | None:
                    return lookup_manifest("http://" + host, repository, tag)

                lookup: RegistryLookup = local_lookup
            else:
                host = REGISTRY
                lookup = remote_lookup
            if remote_gate is not None:
                remote_gate()
            postgres_published = inspect_versions(lookup, version, pg)
            if remote_lookup is None and postgres_published:
                raise ValueError("disposable registry must start without a PostgreSQL version tag")
            state.update(registry=host, postgres_preexisting=postgres_published)

        with publication.stage("JOIN"):
            staging, _, registry = resources.enter_context(disposable_registry(root))
            with tempfile.TemporaryDirectory(prefix="beta-join-") as work:
                load_registry_stores(registry, candidates, Path(work))
            joined = join_images(staging, handoffs, pg, partial)
            # Everything above is local: only finished and checked indexes reach the destination.
            candidate = "candidate-" + uuid.uuid4().hex
            refs: dict[str, str] = {}
            state["images"] = refs
            for service, source in joined.items():
                repository = host + source.split("@")[0].removeprefix(staging)
                if service == "postgresql" and postgres_published:
                    refs[service] = repository + "@" + pg["index_digest"]
                else:
                    refs[service] = copy_index(source, f"{repository}:{candidate}")
                publication.save()
            value = manifest(
                root,
                {service: refs[service] for service in ("backend", "frontend")},
                local=False,
                registry_host=host,
                postgres_reference=refs["postgresql"],
                candidate_platform=platforms[0] if partial else None,
            )
            manifest_path = assets / "release-manifest.json"
            manifest_path.write_text(json.dumps(value, indent=2) + "\n")
            for platform, (directory, _) in candidates.items():
                shutil.copyfile(
                    directory / postgres_sbom(platform), assets / postgres_sbom(platform)
                )

        with publication.stage("VALIDATE ASSETS"):
            inventory = prepare_release_assets(root, assets, version, sha)
            if read(manifest_path) != value:
                raise ValueError("release manifest changed after the join")
            request = release_finalization_inputs(value, sha, inventory)
            print(
                f"RELEASE IDENTITY: {version} -> {request['tag']} ({', '.join(platforms)})",
                flush=True,
            )
            attestation = release_attestation_inputs(
                value,
                refs,
                manifest_path,
                sha,
                WORKFLOW,
                {},
                host,
                refs["postgresql"].split("@")[1] if partial else None,
            )
            if attestation["release_manifest_sha256"] != inventory[manifest_path.name][1]:
                raise ValueError("attestation manifest bytes differ from the release inventory")
            state.update(release=request, attestation=attestation)
            # Exercise the real draft asset verifier against the exact upload contract.
            validate_release_assets(
                {
                    "draft": True,
                    "assets": [
                        {"name": name, "size": size, "digest": digest}
                        for name, (size, digest) in inventory.items()
                    ],
                },
                assets,
                inventory,
            )
            release_create_command(request, assets)
            if remote_gate is not None:
                remote_gate()
            if inspect_versions(lookup, version, pg) != postgres_published:
                raise ValueError(
                    "PostgreSQL version state changed during preparation; refuse promotion"
                )

        with publication.stage("PROMOTE"):
            promotion = [(name, version) for name in ("backend", "frontend")]
            if not postgres_published:
                promotion.append(("postgresql", pg["version"]))
            for service, tag in promotion:
                repository = refs[service].split("@", 1)[0].split("/", 1)[1]
                if lookup(repository, tag) is not None:
                    raise ValueError(
                        f"{service} version tag appeared before promotion; refuse to resume"
                    )
                state["promotion_in_progress"] = service
                publication.save()
                state["promoted"][service] = promote_image(refs[service], tag, host)
                del state["promotion_in_progress"]
                publication.save()
            pg_repo_path, pg_digest = refs["postgresql"].split("/", 1)[1].split("@")
            if lookup(pg_repo_path, pg["version"]) != pg_digest:
                raise ValueError("promoted PostgreSQL tag does not match the pinned index")
            for service in ("backend", "frontend"):
                state["promotion_in_progress"] = f"{service}:latest"
                publication.save()
                state["promoted_latest"][service] = promote_image(refs[service], "latest", host)
                del state["promotion_in_progress"]
                publication.save()
            require_postgres_latest_promotion_allowed(
                pg,
                conversion_smoke_passed=bool(state.get("conversion_smoke_passed")),
                latest_major=POSTGRES_LATEST_MAJOR,
                require_smoke=True,
            )
            if lookup(pg_repo_path, "latest") != pg_digest:
                state["promotion_in_progress"] = "postgresql:latest"
                publication.save()
                state["promoted_latest"]["postgresql"] = promote_image(
                    refs["postgresql"], "latest", host
                )
                del state["promotion_in_progress"]
                publication.save()
            else:
                state["promoted_latest"]["postgresql"] = pg_digest
                publication.save()
            if lookup(pg_repo_path, "latest") != pg_digest:
                raise ValueError("promoted PostgreSQL :latest tag does not match the pinned index")
    return publication


def protected_state(output: Path) -> Publication:
    sha = run("git", "rev-parse", "HEAD")
    require_publication_identity(sha)
    publication = Publication(output, create=False)
    state = publication.state
    if (
        state["mode"] != "protected"
        or state["source_sha"] != sha
        or state["run_id"] != os.environ["GITHUB_RUN_ID"]
        or state["run_attempt"] != os.environ["GITHUB_RUN_ATTEMPT"]
        or state["stages"].get("PROMOTE", {}).get("status") != "passed"
        or "RELEASE" in state["stages"]
    ):
        raise ValueError("refuse to finalize without a fresh successful protected promotion")
    return publication


def checked_release_request(
    publication: Publication, assets: Path
) -> tuple[dict[str, Any], dict[str, tuple[int, str]]]:
    manifest_value = read(assets / "release-manifest.json")
    inventory = release_asset_inventory(assets)
    request = release_finalization_inputs(
        manifest_value, publication.state["source_sha"], inventory
    )
    if request != publication.state["release"]:
        raise ValueError("release inventory changed after promotion")
    return request, inventory


def record_attestation(output: Path, outcome: str) -> None:
    publication = protected_state(output)
    stages = publication.state["stages"]
    if outcome == "prepare":
        if "ATTEST" in stages:
            raise ValueError("refuse to prepare attestation twice")
        with publication.stage("VALIDATE ATTESTATION ASSETS"):
            checked_release_request(publication, output / "assets")
        stages["ATTEST"] = {"status": "running"}
        publication.save()
        print("ATTEST: START", flush=True)
        return
    if stages.get("ATTEST", {}).get("status") != "running":
        raise ValueError("refuse to record attestation without a prepared run")
    with publication.stage("ATTEST"):
        if outcome != "passed":
            raise ValueError("one or more protected attestation steps failed")


def finalize_release(output: Path) -> None:
    publication = protected_state(output)
    assets = output / "assets"
    state = publication.state
    sha = state["source_sha"]
    if state["stages"].get("ATTEST", {}).get("status") != "passed":
        raise ValueError("refuse to finalize without successful protected attestation")
    with publication.stage("RELEASE"):
        request, inventory = checked_release_request(publication, assets)
        require_remote_release_tag(REPOSITORY, request["tag"], sha)
        subprocess.run(release_create_command(request, assets), check=True)
        draft = locate_draft_release(REPOSITORY, request["tag"], sha)
        if draft.get("prerelease") is not request["prerelease"]:
            raise ValueError("draft release channel differs from the validated request")
        validate_release_assets(draft, assets, inventory)
        subprocess.run(
            [
                "gh",
                "api",
                "--method",
                "PATCH",
                f"repos/{REPOSITORY}/releases/{draft['id']}",
                "-F",
                "draft=false",
                "-F",
                "prerelease=" + json.dumps(request["prerelease"]),
            ],
            check=True,
        )


def parse_candidates(values: list[str]) -> dict[str, tuple[Path, str]]:
    result = {}
    for value in values:
        platform, directory, digest = value.split("=")
        if platform not in SUPPORTED_PLATFORMS or platform in result:
            raise ValueError(f"unexpected or repeated candidate platform: {platform}")
        result[platform] = (Path(directory).resolve(), digest)
    return result


def report_handoff(platform: str, digest: str) -> None:
    """Matrix jobs share one set of outputs, so each architecture has its own name."""
    if "GITHUB_OUTPUT" in os.environ:
        with Path(os.environ["GITHUB_OUTPUT"]).open("a") as outputs:
            outputs.write(f"handoff_{architecture(platform)}={digest}\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--platform", choices=SUPPORTED_PLATFORMS, help="build one candidate")
    action.add_argument("--finalize", action="store_true")
    action.add_argument("--attestation-outcome", choices=("prepare", "passed", "failed"))
    parser.add_argument(
        "--candidate",
        action="append",
        default=[],
        help="platform=directory=handoff-sha256, once per release platform",
    )
    args = parser.parse_args()
    root = Path.cwd()
    output = args.output.resolve()
    if output.is_relative_to(root):
        raise ValueError("release output must be outside the source checkout")
    if args.platform:
        # Native build job: no approval, secret or write permission, so it can publish nothing.
        report_handoff(
            args.platform, build_candidate(root, output, args.platform, require_new_version=True)
        )
        return
    if args.finalize:
        finalize_release(output)
        return
    if args.attestation_outcome:
        record_attestation(output, args.attestation_outcome)
        return
    sha = run("git", "rev-parse", "HEAD")
    require_publication_identity(sha)
    actor, secret = os.environ["GITHUB_ACTOR"], os.environ["REGISTRY_TOKEN"]

    def lookup(repository: str, tag: str) -> str | None:
        return published_digest(repository, tag, actor, secret)

    def gate() -> None:
        subprocess.run(["python3", "scripts/beta-release-checks.py", "--identity-only"], check=True)

    subprocess.run(
        ["docker", "login", REGISTRY, "--username", actor, "--password-stdin"],
        input=secret,
        text=True,
        check=True,
    )
    try:
        publication = run_join(root, output, parse_candidates(args.candidate), lookup, gate)
        with Path(os.environ["GITHUB_OUTPUT"]).open("a") as outputs:
            for service, subject in publication.state["attestation"]["subjects"].items():
                outputs.write(
                    f"{service}_name={subject['name']}\n{service}_digest={subject['digest']}\n"
                )
    finally:
        subprocess.run(["docker", "logout", REGISTRY], check=True)


if __name__ == "__main__":
    main()
