#!/usr/bin/env python3
"""Prove DEV upgrade image freshness/retry on UUID-scoped disposable Compose state."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

import compose_stacks
from smoke_lifecycle import SmokeLifecycle
from workflow_environment import (
    Environment,
    Repository,
    WorkflowError,
    code_heads,
    migration_graph,
    run,
)
from workflow_resources import Resources


def require(condition: bool, message: str) -> None:
    if not condition:
        raise WorkflowError(f"DEV upgrade smoke: {message}")


def operator_snapshot(repository: Repository) -> dict[str, object]:
    identifiers: list[str] = []
    volumes: list[str] = []
    for project in ("florabase", "florabase-feature-review", "florabase-preview", "florabase-prod"):
        identifiers.extend(
            run(
                ["docker", "ps", "-aq", "--filter", f"label=com.docker.compose.project={project}"],
                capture=True,
            ).splitlines()
        )
        volumes.extend(
            run(
                [
                    "docker",
                    "volume",
                    "ls",
                    "-q",
                    "--filter",
                    f"label=com.docker.compose.project={project}",
                ],
                capture=True,
            ).splitlines()
        )
    containers = (
        json.loads(run(["docker", "inspect", *identifiers], capture=True)) if identifiers else []
    )
    return {
        "primary": Repository(repository.primary).identity(),
        "containers": sorted(
            (item["Id"], item["State"]["StartedAt"], item["State"]["Running"], item["Mounts"])
            for item in containers
        ),
        "volumes": json.loads(run(["docker", "volume", "inspect", *sorted(volumes)], capture=True))
        if volumes
        else [],
    }


class FixtureEnvironment(Environment):
    def __init__(self, repository: Repository, project: str) -> None:
        super().__init__(repository, "dev")
        self.project = project
        self.commands: list[tuple[str, ...]] = []
        self.env_source = Path("/dev/null")

    def environment(self) -> dict[str, str]:
        environment = super().environment()
        environment.update(
            {
                "POSTGRES_DB": "upgrade_fixture",
                "POSTGRES_USER": "upgrade_fixture",
                "POSTGRES_PASSWORD": "local-fixture-only",
                "FLORABASE_DATABASE_URL": "postgresql+psycopg://upgrade_fixture:local-fixture-only@db:5432/upgrade_fixture",
                "POSTGRES_PORT": "0",
                "FRONTEND_PORT": "0",
                "BACKEND_PORT": "0",
            }
        )
        return environment

    def compose(self, *args: str, capture: bool = False) -> str:
        self.commands.append(args)
        return super().compose(*args, capture=capture)

    def prepare_initializer(self, *services: str) -> str:
        image = super().prepare_initializer(*services)
        self.commands.append(("initializer-preflight", image))
        return image

    def sql(self, query: str) -> str:
        return self.compose(
            "exec",
            "-T",
            "db",
            "sh",
            "-ec",
            'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "$1"',
            "fixture",
            query,
            capture=True,
        )

    def markers(self, *, seed: bool = False) -> None:
        if seed:
            command = "printf media > /state/attachments/.upgrade-marker; printf dependencies > /app/node_modules/.upgrade-marker; chown 0:0 /state/attachments/.upgrade-marker /app/node_modules/.upgrade-marker"
        else:
            command = 'test "$(cat /state/attachments/.upgrade-marker)" = media; test "$(cat /app/node_modules/.upgrade-marker)" = dependencies; test "$(stat -c %u:%g /state/attachments/.upgrade-marker)" = "$LOCAL_UID:$LOCAL_GID"; test "$(stat -c %u:%g /app/node_modules/.upgrade-marker)" = "$LOCAL_UID:$LOCAL_GID"; test "$(stat -c %a /state/attachments)" = 700'
        self.compose(
            "run", "--rm", "-T", "--no-deps", "--entrypoint", "sh", "dev-state-init", "-ec", command
        )


def main() -> None:
    repository = Repository(Path.cwd())
    before = operator_snapshot(repository)
    project = f"florabase-dev-upgrade-smoke-{uuid.uuid4().hex[:12]}"
    frontend_image = f"{project}-frontend-development"
    with tempfile.TemporaryDirectory(prefix="florabase upgrade spaces ") as temporary:
        source = Path(temporary)
        for name in ("backend", "frontend"):
            shutil.copytree(
                repository.source / name,
                source / name,
                ignore=shutil.ignore_patterns(
                    "node_modules",
                    "dist",
                    ".venv",
                    "__pycache__",
                    ".pytest_cache",
                    ".mypy_cache",
                    ".ruff_cache",
                    ".coverage",
                    "htmlcov",
                    "coverage",
                    "*.tsbuildinfo",
                ),
            )
        shutil.copy2(repository.source / "compose.dev.yaml", source / "compose.dev.yaml")
        # WF-09: without the generator the fixture reads as a pre-WF-09 tree.
        (source / "scripts").mkdir()
        shutil.copy2(
            repository.source / "scripts/compose_stacks.py", source / "scripts/compose_stacks.py"
        )
        # A disposable source repository, never a worktree/commit in the operator repository.
        for args in (
            ("init", "--initial-branch=main"),
            ("add", "."),
            (
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "commit",
                "-m",
                "fixture",
            ),
        ):
            run(["git", "-C", str(source), *args], capture=True)
        env = FixtureEnvironment(Repository(source), project)
        require(
            project.startswith("florabase-dev-upgrade-smoke-") and project != "florabase",
            "unsafe project",
        )
        volume_names = [
            f"{project}_{name}"
            for name in ("postgres_data", "attachment_data", "frontend_node_modules")
        ]
        require(not env.containers(), "project already exists")
        require(
            not run(
                ["docker", "volume", "ls", "-q", "--filter", f"name=^{project}_"], capture=True
            ),
            "volumes already exist",
        )
        require(
            not run(["docker", "image", "ls", "-q", frontend_image], capture=True),
            "image already exists",
        )
        with SmokeLifecycle(env) as lifetime:
            graph = migration_graph(source)
            head = code_heads(graph)[0]
            require(len(graph[head]) == 1, "fixture needs one previous revision")
            previous = graph[head][0]
            # The real dependency stage predates installation of the initializer executable.
            run(
                [
                    "docker",
                    "build",
                    "--target",
                    "dependencies",
                    *[
                        part
                        for key, value in lifetime.owner.labels().items()
                        for part in ("--label", f"{key}={value}")
                    ],
                    "--tag",
                    frontend_image,
                    str(source / "frontend"),
                ]
            )
            stale_id = run(
                ["docker", "image", "inspect", "--format", "{{.Id}}", frontend_image], capture=True
            )
            run(
                [
                    "docker",
                    "run",
                    "--rm",
                    "--entrypoint",
                    "sh",
                    frontend_image,
                    "-ec",
                    "! command -v florabase-dev-state-init",
                ]
            )
            env.compose("build", "backend")
            env.start_database()
            env.compose("run", "--rm", "-T", "--no-deps", "backend", "alembic", "upgrade", previous)
            require(env.current() == [previous], "fixture not one revision behind")
            env.sql(
                "CREATE TABLE upgrade_fixture_state (value text NOT NULL); INSERT INTO upgrade_fixture_state VALUES ('preserved');"
            )
            env.markers(seed=True)
            volume_before = run(["docker", "volume", "inspect", *volume_names], capture=True)
            db_id = env.compose("ps", "-q", "db", capture=True)
            dockerfile = source / "frontend/Dockerfile"
            original = dockerfile.read_text()
            dockerfile.write_text("FROM invalid fixture syntax\n")
            try:
                env.upgrade_state()
            except WorkflowError:
                require(env.current() == [previous], "build failure mutated DB")
                require(
                    env.sql("SELECT value FROM upgrade_fixture_state") == "preserved",
                    "build failure lost DB data",
                )
                print("BUILD_FAILURE_BEFORE_MIGRATION_PASSED")
            else:
                raise WorkflowError("invalid initializer Dockerfile unexpectedly built")
            finally:
                dockerfile.write_text(original)
            for image_state in ("stale", "retry-at-head", "absent"):
                if image_state == "absent":
                    image = json.loads(
                        run(["docker", "image", "inspect", frontend_image], capture=True)
                    )[0]
                    Resources(lifetime.owner).prove(image, "images")
                    require(
                        not Resources(lifetime.owner).users("ancestor", str(image["Id"])),
                        "fixture image has a container user",
                    )
                    run(["docker", "image", "rm", frontend_image])
                env.commands.clear()
                env.upgrade_state()  # Exactly the orchestration used by the supported CLI.
                commands = list(env.commands)
                build = commands.index(("build", "backend", "dev-state-init"))
                probe = next(
                    index
                    for index, command in enumerate(commands)
                    if command[:1] == ("initializer-preflight",)
                )
                migrate = next(
                    index for index, command in enumerate(commands) if "alembic" in command
                )
                initialize = commands.index(("run", "--rm", "-T", "--no-deps", "dev-state-init"))
                require(
                    build < probe < migrate < initialize, "runtime preparation/migration ordering"
                )
                require(env.current() == [head], "DB failed to reach head")
                require(
                    env.sql("SELECT value FROM upgrade_fixture_state") == "preserved",
                    "DB marker lost",
                )
                env.markers()
                require(
                    run(["docker", "volume", "inspect", *volume_names], capture=True)
                    == volume_before,
                    "persistent volumes replaced",
                )
                require(
                    env.compose("ps", "-q", "db", capture=True) == db_id, "DB container recreated"
                )
                current_id = run(
                    ["docker", "image", "inspect", "--format", "{{.Id}}", frontend_image],
                    capture=True,
                )
                require(current_id != stale_id, "stale image still in use")
                print(
                    f"UPGRADE_{image_state.upper()}_PASSED: {previous} -> {head}; DB/media/dependencies intact"
                )
                env.markers(seed=True)  # Retry must repair ownership idempotently again.
        smoke_dev_postgres_18_to_19(repository)
        require(
            operator_snapshot(repository) == before,
            "operator environments/volumes or primary Git changed",
        )
    print(
        "DEV_UPGRADE_SMOKE_PASSED: stale/absent images, pending migration, at-head retry, failed build, executable preflight, persistent state, PG 18->19 DEV upgrade; fixture cleaned; operator state unchanged"
    )


def smoke_dev_postgres_18_to_19(repository: Repository) -> None:
    """Exercise dev-up refusal on a PG 18 DEV volume and conversion via dev-postgres-upgrade.py."""
    project = f"florabase-dev-pg19-smoke-{uuid.uuid4().hex[:8]}"
    pg_volume = f"{project}_postgres_data"
    att_volume = f"{project}_attachment_data"
    pg18_container = f"{project}-pg18"
    pg19_container = f"{project}-pg19"
    pg18_image = json.loads(
        (repository.source / "release/inputs.json").read_text(encoding="utf-8")
    )["postgresql"]["converter"]["reference"]
    pg19_image = compose_stacks.dev_postgres_image(repository.source)
    head = code_heads(migration_graph(repository.source))[0]
    fixture_pw = f"fixture-{uuid.uuid4().hex[:12]}"
    with tempfile.TemporaryDirectory(prefix=f"{project}-") as tmp:
        tmp_path = Path(tmp)
        env_file = tmp_path / ".env"
        env_file.write_text(
            "POSTGRES_DB=dev_pg19_fixture\n"
            "POSTGRES_USER=dev_pg19_user\n"
            f"POSTGRES_PASSWORD={fixture_pw}\n",
            encoding="utf-8",
        )
        backup_dir = tmp_path / "backups"
        try:
            run(["docker", "volume", "create", pg_volume])
            run(["docker", "volume", "create", att_volume])
            run(
                [
                    "docker",
                    "run",
                    "--rm",
                    "--entrypoint",
                    "/bin/sh",
                    "-v",
                    f"{att_volume}:/att",
                    pg19_image,
                    "-ec",
                    "echo ok > /att/sample.txt",
                ]
            )
            # Seed a disposable PostgreSQL 18 DEV volume (no production marker).
            run(
                [
                    "docker",
                    "run",
                    "-d",
                    "--name",
                    pg18_container,
                    "-e",
                    "POSTGRES_DB=dev_pg19_fixture",
                    "-e",
                    "POSTGRES_USER=dev_pg19_user",
                    "-e",
                    f"POSTGRES_PASSWORD={fixture_pw}",
                    "-v",
                    f"{pg_volume}:/var/lib/postgresql",
                    pg18_image,
                ]
            )
            for _ in range(60):
                ready = subprocess.run(
                    [
                        "docker",
                        "exec",
                        pg18_container,
                        "psql",
                        "-U",
                        "dev_pg19_user",
                        "-d",
                        "dev_pg19_fixture",
                        "-Atc",
                        "SELECT 1",
                    ],
                    capture_output=True,
                    check=False,
                )
                if ready.returncode == 0:
                    break
                import time

                time.sleep(0.5)
            else:
                raise WorkflowError("disposable PG 18 container did not become ready")
            run(
                [
                    "docker",
                    "exec",
                    pg18_container,
                    "psql",
                    "-U",
                    "dev_pg19_user",
                    "-d",
                    "dev_pg19_fixture",
                    "-v",
                    "ON_ERROR_STOP=1",
                    "-c",
                    (
                        "CREATE TABLE public.alembic_version (version_num varchar(32) NOT NULL); "
                        f"INSERT INTO public.alembic_version VALUES ('{head}'); "
                        "CREATE TABLE public.dev_pg19_check (label text NOT NULL); "
                        "INSERT INTO public.dev_pg19_check VALUES ('preserved-dev-row');"
                    ),
                ]
            )
            run(["docker", "stop", pg18_container])
            run(["docker", "rm", pg18_container])

            # 1. dev-up's volume guard must refuse and name `make dev-postgres-upgrade`.
            fixture_env = FixtureEnvironment(repository, project)
            fixture_env.source = repository.source
            try:
                fixture_env.require_dev_postgres_major()
            except WorkflowError as exc:
                require(
                    "make dev-postgres-upgrade" in str(exc),
                    f"dev-up refusal did not name make dev-postgres-upgrade: {exc}",
                )
            else:
                raise WorkflowError("dev-up unexpectedly accepted a PG 18-only DEV volume")

            # 2. Run the guarded upgrade command in disposable mode.
            run(
                [
                    sys.executable,
                    str(repository.source / "scripts/dev-postgres-upgrade.py"),
                    "--disposable-project",
                    project,
                    "--env-file",
                    str(env_file),
                    "--backup-dir",
                    str(backup_dir),
                ]
            )
            dumps = list(backup_dir.glob("florabase-dev-pg18-*.dump"))
            atts = list(backup_dir.glob("florabase-dev-pg18-*.attachments.tar"))
            require(
                len(dumps) == 1 and dumps[0].stat().st_size > 0, f"missing DEV dump backup: {dumps}"
            )
            require(
                len(atts) == 1 and atts[0].stat().st_size > 0,
                f"missing DEV attachment backup: {atts}",
            )
            require(
                all(item.stat().st_mode & 0o077 == 0 for item in (*dumps, *atts)),
                "DEV backups must be readable by the operator only",
            )

            # 3. dev-up's volume guard must now pass, and official PG 19 must serve the converted row.
            fixture_env.require_dev_postgres_major()
            run(
                [
                    "docker",
                    "run",
                    "-d",
                    "--name",
                    pg19_container,
                    "-e",
                    "POSTGRES_DB=dev_pg19_fixture",
                    "-e",
                    "POSTGRES_USER=dev_pg19_user",
                    "-e",
                    f"POSTGRES_PASSWORD={fixture_pw}",
                    "-v",
                    f"{pg_volume}:/var/lib/postgresql",
                    pg19_image,
                ]
            )
            for _ in range(60):
                ready = subprocess.run(
                    [
                        "docker",
                        "exec",
                        pg19_container,
                        "pg_isready",
                        "-U",
                        "dev_pg19_user",
                        "-d",
                        "dev_pg19_fixture",
                    ],
                    capture_output=True,
                    check=False,
                )
                if ready.returncode == 0:
                    break
                import time

                time.sleep(0.5)
            else:
                raise WorkflowError("disposable PG 19 container did not become ready")
            major = run(
                [
                    "docker",
                    "exec",
                    pg19_container,
                    "psql",
                    "-U",
                    "dev_pg19_user",
                    "-d",
                    "dev_pg19_fixture",
                    "-Atc",
                    "SHOW server_version_num",
                ],
                capture=True,
            ).strip()
            require(int(major) // 10000 == 19, f"expected PG 19, got {major}")
            row = run(
                [
                    "docker",
                    "exec",
                    pg19_container,
                    "psql",
                    "-U",
                    "dev_pg19_user",
                    "-d",
                    "dev_pg19_fixture",
                    "-Atc",
                    "SELECT label FROM public.dev_pg19_check",
                ],
                capture=True,
            ).strip()
            require(row == "preserved-dev-row", f"DEV row lost after PG 18->19 upgrade: {row!r}")
            print("DEV_POSTGRES_18_TO_19_UPGRADE_PASSED")
        finally:
            for cname in (pg18_container, pg19_container):
                subprocess.run(["docker", "rm", "-f", cname], capture_output=True, check=False)
            for vname in (pg_volume, att_volume):
                subprocess.run(
                    ["docker", "volume", "rm", "-f", vname], capture_output=True, check=False
                )


if __name__ == "__main__":
    main()
