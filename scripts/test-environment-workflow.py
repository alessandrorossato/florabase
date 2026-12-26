#!/usr/bin/env python3
"""Source, worktree, migration and destructive-scope regression tests; no Docker required."""

from __future__ import annotations

import argparse
import contextlib
import copy
import io
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import call, patch

import compose_stacks
from workflow_environment import (
    Environment,
    Repository,
    WorkflowError,
    code_heads,
    dispatch,
    main,
    migration_graph,
    preserve_media,
    require_upgradeable,
)
from workflow_environment import run as execute

ROOT = Path(__file__).resolve().parents[1]
REQUIRE_DEV_POSTGRES_MAJOR = Environment.require_dev_postgres_major


def git(path: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-C", str(path), *args],
        check=True,
        text=True,
        capture_output=True,
    ).stdout.strip()


class EnvironmentTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory(prefix="florabase workflow spaces ")
        self.addCleanup(self.temporary.cleanup)
        # Lifecycle tests must not contend with a real operator Review on this machine.
        locks = patch.dict(os.environ, {"FLORABASE_LOCK_DIR": f"{self.temporary.name}/locks"})
        locks.start()
        self.addCleanup(locks.stop)
        # The guard asks Docker about the operator's real DEV volume; it has its own test below.
        guard = patch.object(Environment, "require_dev_postgres_major")
        guard.start()
        self.addCleanup(guard.stop)
        self.primary = Path(self.temporary.name) / "primary"
        self.primary.mkdir()
        git(self.primary, "init", "--initial-branch=main")
        git(self.primary, "config", "user.name", "Workflow Test")
        git(self.primary, "config", "user.email", "workflow@example.invalid")
        git(
            self.primary,
            "remote",
            "add",
            "origin",
            "https://github.com/alessandrorossato/florabase.git",
        )
        (self.primary / ".gitignore").write_text(".env\n")
        (self.primary / ".env").write_text("POSTGRES_PASSWORD=fixture-only-never-print\n")
        versions = self.primary / "backend/alembic/versions"
        versions.mkdir(parents=True)
        (versions / "0029.py").write_text(
            "revision: str = '0029'\ndown_revision: str | None = None\n"
        )
        # The stack definitions mark a tree from WF-09 onward.
        (self.primary / "scripts").mkdir()
        (self.primary / "scripts/compose_stacks.py").write_bytes(
            (ROOT / "scripts/compose_stacks.py").read_bytes()
        )
        git(self.primary, "add", ".")
        git(self.primary, "commit", "-m", "fixture stable main")
        git(self.primary, "update-ref", "refs/remotes/origin/main", "HEAD")
        self.feature = Path(self.temporary.name) / "linked feature"
        git(self.primary, "worktree", "add", "--detach", str(self.feature))
        self.repo = Repository(self.feature)

    def review_seed_resources(self, review: Environment) -> tuple[list[dict], list[dict]]:
        targets = {
            "db": {"/var/lib/postgresql": "postgres_data"},
            "backend": {"/var/lib/florabase/attachments": "attachment_data"},
            "frontend": {"/app/node_modules": "frontend_node_modules"},
        }
        containers = []
        for service, mounts in targets.items():
            settings = (
                {key: review.environment()[key] for key in ("POSTGRES_DB", "POSTGRES_USER")}
                if service == "db"
                else {
                    "FLORABASE_DATABASE_URL": review.environment()["FLORABASE_DATABASE_URL"],
                    "FLORABASE_ATTACHMENT_STORAGE_ROOT": "/var/lib/florabase/attachments",
                    "FLORABASE_CANONICAL_ORIGIN": review.url,
                    "FLORABASE_ENVIRONMENT": "development",
                    "FLORABASE_COOKIE_MODE": "loopback-development",
                }
            )
            containers.append(
                {
                    "Config": {
                        "Labels": {
                            "com.docker.compose.project": review.project,
                            "com.docker.compose.service": service,
                            "com.docker.compose.project.working_dir": str(review.source),
                            "com.docker.compose.oneoff": "False",
                            "io.florabase.source": str(review.source),
                            "io.florabase.role": "review",
                        },
                        "Env": [f"{key}={value}" for key, value in settings.items()],
                    },
                    "State": {"Running": True, "Health": {"Status": "healthy"}},
                    "NetworkSettings": {"Networks": {f"{review.project}_internal": {}}},
                    "Mounts": [
                        {"Destination": target, "Type": "volume", "Name": f"{review.project}_{key}"}
                        for target, key in mounts.items()
                    ],
                }
            )
        volumes = [
            {
                "Name": f"{review.project}_{key}",
                "Labels": {
                    "com.docker.compose.project": review.project,
                    "com.docker.compose.volume": key,
                    "io.florabase.source": str(review.source),
                },
            }
            for key in ("postgres_data", "attachment_data", "frontend_node_modules")
        ]
        return containers, volumes

    def test_review_seed_refuses_other_roles_and_projects_before_docker(self) -> None:
        for role in ("dev", "uat", "quality", "prod", "review"):
            env = Environment(self.repo, role)
            if role == "review":
                env.project = "florabase-preview"
            with patch("workflow_environment.run") as run, patch.object(env, "compose") as compose:
                with self.assertRaisesRegex(
                    WorkflowError, "restricted to florabase-feature-review"
                ):
                    env.seed()
                run.assert_not_called()
                compose.assert_not_called()

    def test_extended_review_is_guarded_and_does_not_broaden_baseline(self) -> None:
        for role in ("dev", "uat", "quality", "prod", "sourcing"):
            env = Environment(self.repo, role)
            with patch.object(env, "compose") as compose:
                with self.assertRaisesRegex(WorkflowError, "restricted to Review"):
                    env.extended_review("seed")
                compose.assert_not_called()
        review = Environment(self.repo, "review")
        with (
            patch.object(review, "require_review_seed", side_effect=WorkflowError("foreign")),
            patch.object(review, "compose") as compose,
        ):
            with self.assertRaisesRegex(WorkflowError, "foreign"):
                review.extended_review("seed")
            compose.assert_not_called()
        for action in ("seed", "status"):
            with (
                patch.object(review, "require_review_seed") as guard,
                patch.object(review, "compose") as compose,
            ):
                review.extended_review(action)
                guard.assert_called_once()
                command = compose.call_args.args
                self.assertIn(f"{self.feature}/scripts:/review:ro", command)
                self.assertIn("/review/review_dataset_v5.py", command)
                self.assertEqual(command[-1], action)
                self.assertNotIn("uat_fixture.py", command)

    def test_sourcing_preview_role_is_isolated_and_requires_its_own_removal_token(self) -> None:
        sourcing = Environment(self.repo, "sourcing")
        self.assertEqual(sourcing.project, "florabase-sourcing-preview")
        self.assertEqual(sourcing.url, "http://localhost:15175")
        settings = sourcing.environment()
        self.assertEqual(settings["POSTGRES_DB"], "florabase_sourcing")
        self.assertEqual(settings["POSTGRES_USER"], "florabase_sourcing")
        self.assertEqual(settings["FRONTEND_PORT"], "15175")
        command = " ".join(sourcing.command("config"))
        self.assertIn("compose.review.yaml", command)
        self.assertIn("compose.sourcing.yaml", command)
        self.assertNotIn("compose.uat.yaml", command)
        with self.assertRaisesRegex(WorkflowError, "CONFIRM_REMOVE_SOURCING"):
            sourcing.stop(remove=True, confirm="florabase-feature-review")

    def test_review_seed_accepts_owned_resources_and_never_targets_uat(self) -> None:
        review = Environment(self.repo, "review")
        settings = review.environment()
        containers, volumes = self.review_seed_resources(review)
        network = [{"Labels": {"com.docker.compose.project": review.project}}]
        with (
            patch.object(review, "validate"),
            patch.object(review, "require_owner"),
            patch.object(review, "environment", return_value=settings),
            patch.object(review, "current", return_value=["0029"]),
            patch(
                "workflow_environment.run",
                side_effect=[
                    json.dumps(volumes),
                    json.dumps(network),
                    "one",
                    json.dumps(containers),
                ],
            ),
            patch.object(review, "compose") as compose,
        ):
            review.seed()
        commands = [review.command(*call.args) for call in compose.call_args_list]
        self.assertEqual(len(commands), 2)
        self.assertTrue(all("florabase-feature-review" in command for command in commands))
        self.assertNotIn("florabase_uat", " ".join(map(str, commands)))
        self.assertNotIn(".uat-identity.json", " ".join(map(str, commands)))
        self.assertIn("FLORABASE_WORKFLOW_MODE=review", commands[1])
        self.assertIn(
            f"{self.feature}/scripts/uat_fixture.py:/review/uat_fixture.py:ro", commands[1]
        )
        self.assertIn(".review-identity.json", " ".join(commands[0]))

    def test_review_seed_refuses_foreign_owner_and_shared_or_wrong_media_database(self) -> None:
        review = Environment(self.repo, "review")
        settings = review.environment()
        for defect in (
            "owner",
            "volume_owner",
            "uat_media",
            "uat_db",
            "foreign_user",
            "network",
            "stopped",
            "missing",
        ):
            containers, volumes = self.review_seed_resources(review)
            network = [{"Labels": {"com.docker.compose.project": review.project}}]
            if defect == "owner":
                containers[1]["Config"]["Labels"]["io.florabase.source"] = "/other/worktree"
            elif defect == "volume_owner":
                volumes[0]["Labels"]["io.florabase.source"] = "/other/worktree"
            elif defect == "uat_media":
                containers[1]["Mounts"][0]["Name"] = "florabase-uat-preview_attachment_data"
            elif defect == "uat_db":
                containers[0]["Config"]["Env"] = [
                    "POSTGRES_DB=florabase_uat",
                    "POSTGRES_USER=florabase_uat",
                ]
            elif defect == "foreign_user":
                foreign = copy.deepcopy(containers[1])
                foreign["Config"]["Labels"]["com.docker.compose.project"] = "florabase-uat-preview"
                containers.append(foreign)
            elif defect == "network":
                network[0]["Labels"]["com.docker.compose.project"] = "florabase"
            elif defect == "stopped":
                containers[1]["State"]["Running"] = False
            elif defect == "missing":
                containers.pop()
            with (
                self.subTest(defect=defect),
                patch.object(review, "validate"),
                patch.object(review, "require_owner"),
                patch.object(review, "environment", return_value=settings),
                patch.object(review, "compose") as compose,
                patch(
                    "workflow_environment.run",
                    side_effect=[
                        json.dumps(volumes),
                        json.dumps(network),
                        "one",
                        json.dumps(containers),
                    ],
                ),
            ):
                with self.assertRaises(WorkflowError):
                    review.seed()
                compose.assert_not_called()

    def test_review_seed_uses_existing_owner_guard_and_refuses_database_drift(self) -> None:
        review = Environment(self.repo, "review")
        settings = review.environment()
        with (
            patch.object(review, "validate"),
            patch.object(review, "require_owner", side_effect=WorkflowError("foreign owner")),
            patch.object(review, "compose") as compose,
        ):
            with self.assertRaisesRegex(WorkflowError, "foreign owner"):
                review.seed()
            compose.assert_not_called()
        containers, volumes = self.review_seed_resources(review)
        network = [{"Labels": {"com.docker.compose.project": review.project}}]
        with (
            patch.object(review, "validate"),
            patch.object(review, "require_owner"),
            patch.object(review, "current", return_value=["foreign_revision"]),
            patch.object(review, "environment", return_value=settings),
            patch(
                "workflow_environment.run",
                side_effect=[
                    json.dumps(volumes),
                    json.dumps(network),
                    "one",
                    json.dumps(containers),
                ],
            ),
            patch.object(review, "compose") as compose,
        ):
            with self.assertRaisesRegex(WorkflowError, "DB at code head"):
                review.seed()
            compose.assert_not_called()

    def test_pointer_file_env_fallback_and_explicit_env_path(self) -> None:
        self.assertTrue((self.feature / ".git").is_file())
        self.assertEqual(self.repo.primary, self.primary)
        self.assertEqual(self.repo.env_file(), self.primary / ".env")
        self.assertFalse((self.feature / ".env").exists())
        with patch.dict(os.environ, {"FLORABASE_ENV_FILE": str(self.primary / "missing")}):
            with self.assertRaisesRegex(WorkflowError, "does not exist"):
                self.repo.env_file()
        with patch.dict(os.environ, {"FLORABASE_ENV_FILE": str(self.primary / ".env")}):
            self.assertEqual(self.repo.env_file(), self.primary / ".env")

    def test_bind_mount_roles_propagate_invoking_uid_gid_over_stale_settings(self) -> None:
        for uid, gid in ((1000, 1000), (20023, 20024)):
            for role in ("dev", "review", "quality"):
                with (
                    self.subTest(role=role, uid=uid, gid=gid),
                    patch("workflow_environment.os.getuid", return_value=uid),
                    patch("workflow_environment.os.getgid", return_value=gid),
                    patch.dict(os.environ, {"LOCAL_UID": "1000", "LOCAL_GID": "1000"}),
                ):
                    env = Environment(self.repo, role).environment()
                    self.assertEqual(env["LOCAL_UID"], str(uid))
                    self.assertEqual(env["LOCAL_GID"], str(gid))

    def test_root_invocation_refuses_development_roles_without_affecting_production(self) -> None:
        with (
            patch("workflow_environment.os.getuid", return_value=0) as get_uid,
            patch("workflow_environment.os.getgid", return_value=0) as get_gid,
            patch.dict(os.environ, {"LOCAL_UID": "1000", "LOCAL_GID": "1000"}),
        ):
            for role in ("dev", "review", "quality"):
                with self.assertRaisesRegex(WorkflowError, "non-root invoking user.*without sudo"):
                    Environment(self.repo, role).environment()
            get_uid.reset_mock()
            get_gid.reset_mock()
            production = Environment(self.repo, "prod").environment()
            self.assertEqual(production["LOCAL_UID"], "1000")
            get_uid.assert_not_called()
            get_gid.assert_not_called()
            production_files = Environment(self.repo, "prod").command()
            self.assertIn(str(self.feature / "compose.dev.yaml"), production_files)
            self.assertTrue(
                any(item.endswith("/compose.production.yaml") for item in production_files)
            )

    def test_runtime_baseline_follows_the_source_layout(self) -> None:
        dev = Environment(self.repo, "dev")
        command = dev.command()
        files = [v for f, v in zip(command, command[1:], strict=False) if f == "--file"]
        self.assertEqual(files, [str(self.primary / "compose.dev.yaml")])
        # A tree from before WF-09 keeps its tracked overlays and source-build baseline.
        (self.primary / "scripts/compose_stacks.py").unlink()
        (self.primary / "compose.review.yaml").touch()
        (self.primary / "compose.yaml").touch()
        self.assertIn(str(self.primary / "compose.yaml"), dev.command())
        (self.primary / "compose.runtime.yaml").touch()
        command = dev.command()
        self.assertIn(str(self.primary / "compose.runtime.yaml"), command)
        self.assertNotIn(str(self.primary / "compose.yaml"), command)

    def test_only_dev_workflow_enforces_wcvp_v16_seal(self) -> None:
        setting = "FLORABASE_WCVP_V16_REQUIRE_SEAL"
        with patch.dict(os.environ, {setting: "false"}):
            self.assertEqual(Environment(self.repo, "dev").environment()[setting], "true")
            for role in ("review", "uat", "sourcing", "quality", "prod"):
                with self.subTest(role=role):
                    self.assertEqual(Environment(self.repo, role).environment()[setting], "false")

    def test_only_dev_workflow_manages_reference_cache(self) -> None:
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("FLORABASE_REFERENCES_SETUP", None)
            os.environ.pop("FLORABASE_REFERENCES_STATE_DIR", None)
            dev = Environment(self.repo, "dev").environment()
            self.assertEqual(dev["FLORABASE_REFERENCES_STATE_DIR"], "/app/src/.source-cache")
            self.assertEqual(dev["FLORABASE_REFERENCES_SETUP"], "auto")
            for role in ("review", "uat", "sourcing", "quality", "prod"):
                with self.subTest(role=role):
                    env = Environment(self.repo, role).environment()
                    self.assertNotIn("FLORABASE_REFERENCES_STATE_DIR", env)
                    self.assertNotIn("FLORABASE_REFERENCES_SETUP", env)
        with patch.dict(os.environ, {"FLORABASE_REFERENCES_SETUP": "off"}):
            dev = Environment(self.repo, "dev").environment()
            self.assertEqual(dev["FLORABASE_REFERENCES_SETUP"], "off")
        # The managed layout (reference_setup/state.py) must match the DEV default paths.
        compose = (Path(__file__).resolve().parents[1] / "compose.dev.yaml").read_text()
        self.assertIn(":-/app/src/.source-cache/wfo-2026-06.sqlite}", compose)
        self.assertIn(":-/app/src/.source-cache/wcvp-v16/index.sqlite}", compose)

    def test_missing_host_identity_apis_require_explicit_non_root_identity(self) -> None:
        with (
            patch("workflow_environment.os.getuid", None),
            patch("workflow_environment.os.getgid", None),
            patch.dict(os.environ, {}, clear=True),
        ):
            for settings in (
                {},
                {"LOCAL_UID": "20023"},
                {"LOCAL_UID": "invalid", "LOCAL_GID": "20024"},
            ):
                with patch.dict(os.environ, settings):
                    with self.assertRaisesRegex(
                        WorkflowError, "APIs are unavailable.*explicitly set"
                    ):
                        Environment(self.repo, "quality").environment()
            with patch.dict(os.environ, {"LOCAL_UID": "0", "LOCAL_GID": "20024"}):
                with self.assertRaisesRegex(WorkflowError, "non-root invoking user"):
                    Environment(self.repo, "quality").environment()
            with patch.dict(os.environ, {"LOCAL_UID": "20023", "LOCAL_GID": "20024"}):
                env = Environment(self.repo, "quality").environment()
                self.assertEqual((env["LOCAL_UID"], env["LOCAL_GID"]), ("20023", "20024"))

    def test_init_creates_only_linked_branch_and_is_idempotent_with_dirty_source(self) -> None:
        with contextlib.redirect_stdout(io.StringIO()):
            self.repo.initialize("ci/environment-workflow")
            (self.feature / "dirty.txt").write_text("untracked feature change")
            self.repo.initialize()
        self.assertEqual(git(self.primary, "branch", "--show-current"), "main")
        self.assertEqual(git(self.primary, "status", "--porcelain"), "")
        self.assertEqual(git(self.feature, "branch", "--show-current"), "ci/environment-workflow")
        self.assertEqual(git(self.primary, "worktree", "list", "--porcelain").count("worktree "), 2)

    def test_init_rejects_dirty_detached_wrong_origin_and_invalid_branch(self) -> None:
        with self.assertRaisesRegex(WorkflowError, "provide BRANCH"):
            self.repo.initialize("main")
        (self.feature / "dirty").touch()
        with self.assertRaisesRegex(WorkflowError, "must be clean"):
            self.repo.initialize("ci/example")
        git(self.feature, "remote", "set-url", "origin", "https://github.com/example/wrong")
        with self.assertRaisesRegex(WorkflowError, "expected Florabase"):
            self.repo.initialize("ci/example")

    def test_0029_primary_0030_dirty_linked_review_uses_only_own_database(self) -> None:
        git(self.feature, "switch", "-c", "fix/incident")
        (self.feature / "backend/alembic/versions/0030.py").write_text(
            "revision = '0030'\ndown_revision = '0029'\n"
        )
        dev, review = Environment(self.repo, "dev"), Environment(self.repo, "review")
        self.assertEqual(code_heads(migration_graph(dev.source)), ["0029"])
        self.assertEqual(code_heads(migration_graph(review.source)), ["0030"])
        self.assertEqual(review.source, self.feature)
        self.assertEqual(review.repo.identity()["dirty"], "yes")
        self.assertEqual(dev.source, self.primary)
        self.assertNotEqual(dev.project, review.project)
        self.assertNotEqual(
            f"{dev.project}_frontend_node_modules", f"{review.project}_frontend_node_modules"
        )
        self.assertEqual(review.env_source, self.primary / ".env")
        with (
            patch.object(review, "current", side_effect=[["0029"], ["0030"]]),
            patch.object(review, "compose") as compose,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            review.upgrade()
        self.assertEqual(compose.call_count, 1)
        command = review.command(*compose.call_args.args)
        self.assertIn("florabase-feature-review", command)
        self.assertIn(str(self.feature), command)
        self.assertNotIn(str(self.primary / "compose.runtime.yaml"), command)
        self.assertNotIn("downgrade", command)
        self.assertEqual(code_heads(migration_graph(dev.source)), ["0029"])

    def test_db_ahead_detection_refuses_before_any_migration(self) -> None:
        dev = Environment(self.repo, "dev")
        with (
            patch.object(dev, "current", return_value=["0030"]),
            patch.object(dev, "compose") as compose,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            with self.assertRaisesRegex(WorkflowError, "AHEAD OF OR INCOMPATIBLE.*0030.*0029"):
                dev.upgrade()
        compose.assert_not_called()
        require_upgradeable(["0029"], migration_graph(self.primary))

    def test_upgrade_rebuilds_stale_or_absent_initializer_before_migration_and_retry(self) -> None:
        versions = self.primary / "backend/alembic/versions"
        (versions / "0030.py").write_text("revision = '0030'\ndown_revision = '0029'\n")
        for image in ("stale", "absent"):
            for revision in ("0029", "0030"):
                with self.subTest(image=image, revision=revision):
                    dev = Environment(self.repo, "dev")
                    current = [revision]
                    ready = {"value": False}
                    commands: list[tuple[str, ...]] = []
                    events: list[tuple[str, ...]] = []

                    def compose(
                        *args: str,
                        capture: bool = False,
                        image_state: str = image,
                        revision_state: list[str] = current,
                        command_log: list[tuple[str, ...]] = commands,
                        ready_state: dict[str, bool] = ready,
                        event_log: list[tuple[str, ...]] = events,
                    ) -> str:
                        command_log.append(args)
                        event_log.append(("compose", *args))
                        if args[0] == "build" and "dev-state-init" in args:
                            ready_state["value"] = True
                        if args == ("config", "--format", "json"):
                            return json.dumps(
                                {"services": {"dev-state-init": {"image": "fixture-frontend"}}}
                            )
                        if "alembic" in args:
                            self.assertTrue(
                                ready_state["value"], "initializer must precede DB mutation"
                            )
                            self.assertIn(
                                (
                                    "docker",
                                    "docker",
                                    "run",
                                    "--rm",
                                    "--network",
                                    "none",
                                    "--read-only",
                                    "--entrypoint",
                                    "sh",
                                    "fixture-frontend",
                                    "-ec",
                                    'test -x "$(command -v florabase-dev-state-init)"',
                                ),
                                event_log,
                            )
                            self.assertEqual(args[-2:], ("upgrade", "head"))
                            revision_state[:] = ["0030"]
                        return ""

                    def docker_run(
                        command: list[str],
                        *,
                        capture: bool = False,
                        env: dict[str, str] | None = None,
                        ready_state: dict[str, bool] = ready,
                        image_state: str = image,
                        event_log: list[tuple[str, ...]] = events,
                    ) -> str:
                        if command[:2] != ["docker", "run"]:
                            return execute(command, capture=capture, env=env)
                        self.assertTrue(
                            ready_state["value"], f"{image_state} image was not freshly built"
                        )
                        self.assertNotIn("-v", command)
                        event_log.append(("docker", *command))
                        return ""

                    with (
                        patch("workflow_environment.Repository", return_value=self.repo),
                        patch("workflow_environment.Environment", return_value=dev),
                        patch("sys.argv", ["workflow", "dev", "upgrade"]),
                        patch.object(dev, "validate") as validate,
                        patch.object(dev, "require_owner") as owner,
                        patch.object(dev, "require_durable_legacy_media"),
                        patch.object(dev, "containers", return_value=[]),
                        patch.object(
                            dev, "current", side_effect=lambda current=current: list(current)
                        ),
                        patch.object(dev, "compose", side_effect=compose),
                        patch("workflow_environment.run", side_effect=docker_run),
                        contextlib.redirect_stdout(io.StringIO()),
                        contextlib.redirect_stderr(io.StringIO()),
                    ):
                        self.assertEqual(main(), 0)
                        # Retry after the migration completed, with a stale image again.
                        ready["value"] = False
                        self.assertEqual(main(), 0)
                    validate.assert_called_with(require_durable_dev=True)
                    owner.assert_called_with(allow_stopped_dev=True)
                    expected = [
                        ("compose", "build", "backend", "dev-state-init"),
                        ("compose", "config", "--format", "json"),
                        (
                            "docker",
                            "docker",
                            "run",
                            "--rm",
                            "--network",
                            "none",
                            "--read-only",
                            "--entrypoint",
                            "sh",
                            "fixture-frontend",
                            "-ec",
                            'test -x "$(command -v florabase-dev-state-init)"',
                        ),
                        ("compose", "up", "-d", "--wait", "--wait-timeout", "120", "db"),
                        (
                            "compose",
                            "run",
                            "--rm",
                            "-T",
                            "--no-deps",
                            "backend",
                            "alembic",
                            "upgrade",
                            "head",
                        ),
                        ("compose", "run", "--rm", "-T", "--no-deps", "dev-state-init"),
                    ]
                    actual = events
                    self.assertEqual(actual, expected * 2)
                    expected_commands = [
                        ("build", "backend", "dev-state-init"),
                        ("config", "--format", "json"),
                        ("up", "-d", "--wait", "--wait-timeout", "120", "db"),
                        ("run", "--rm", "-T", "--no-deps", "backend", "alembic", "upgrade", "head"),
                        ("run", "--rm", "-T", "--no-deps", "dev-state-init"),
                    ]
                    self.assertEqual(commands, expected_commands * 2)
                    self.assertEqual(current, ["0030"])
                    # Exact commands exclude downgrade, DB recreation/removal and volume deletion.

    def test_upgrade_build_or_executable_failure_precedes_any_database_operation(self) -> None:
        (self.primary / "backend/alembic/versions/0030.py").write_text(
            "revision = '0030'\ndown_revision = '0029'\n"
        )
        for failure in ("build", "executable"):
            with self.subTest(failure=failure):
                dev = Environment(self.repo, "dev")
                commands: list[tuple[str, ...]] = []

                def compose(
                    *args: str,
                    capture: bool = False,
                    failure_state: str = failure,
                    command_log: list[tuple[str, ...]] = commands,
                ) -> str:
                    command_log.append(args)
                    if args[0] == "build" and failure_state == "build":
                        raise WorkflowError("initializer image build failed")
                    if args == ("config", "--format", "json"):
                        return json.dumps(
                            {"services": {"dev-state-init": {"image": "fixture-frontend"}}}
                        )
                    return ""

                def docker_run(
                    command: list[str],
                    *,
                    capture: bool = False,
                    env: dict[str, str] | None = None,
                    failure_state: str = failure,
                ) -> str:
                    if command[:2] != ["docker", "run"]:
                        return execute(command, capture=capture, env=env)
                    if failure_state == "executable":
                        raise WorkflowError("initializer executable missing")
                    return ""

                with (
                    patch("workflow_environment.Repository", return_value=self.repo),
                    patch("workflow_environment.Environment", return_value=dev),
                    patch("sys.argv", ["workflow", "dev", "upgrade"]),
                    patch.object(dev, "validate"),
                    patch.object(dev, "require_owner"),
                    patch.object(dev, "require_durable_legacy_media"),
                    patch.object(dev, "start_database") as start,
                    patch.object(dev, "current", return_value=["0029"]) as current,
                    patch.object(dev, "upgrade") as upgrade,
                    patch.object(dev, "compose", side_effect=compose),
                    patch("workflow_environment.run", side_effect=docker_run),
                    contextlib.redirect_stderr(io.StringIO()),
                ):
                    self.assertEqual(main(), 1)
                start.assert_not_called()
                current.assert_not_called()
                upgrade.assert_not_called()
                self.assertEqual(commands[0], ("build", "backend", "dev-state-init"))

    def test_quality_frontend_prepares_shared_initializer_image_before_use(self) -> None:
        quality = Environment(self.repo, "quality")
        with (
            patch("workflow_environment.Repository", return_value=self.repo),
            patch("workflow_environment.Environment", return_value=quality),
            patch(
                "sys.argv",
                [
                    "workflow",
                    "quality",
                    "compose",
                    "--",
                    "run",
                    "--rm",
                    "--no-deps",
                    "frontend",
                    "pnpm",
                    "lint",
                ],
            ),
            patch.object(
                quality,
                "compose",
                side_effect=lambda *args, **kwargs: (
                    json.dumps({"services": {"dev-state-init": {"image": "quality-frontend"}}})
                    if args == ("config", "--format", "json")
                    else ""
                ),
            ) as compose,
            patch(
                "workflow_environment.run",
                side_effect=lambda command, **kwargs: (
                    execute(
                        command,
                        capture=kwargs.get("capture", False),
                        env=kwargs.get("env"),
                    )
                    if command[:2] != ["docker", "run"]
                    else None
                ),
            ) as docker_run,
        ):
            self.assertEqual(main(), 0)
        commands = [call.args for call in compose.call_args_list]
        self.assertEqual(commands[0], ("build", "dev-state-init"))
        self.assertEqual(commands[1], ("config", "--format", "json"))
        docker_calls = [
            call.args for call in docker_run.call_args_list if call.args[0][:2] == ["docker", "run"]
        ]
        self.assertEqual(len(docker_calls), 1)
        self.assertEqual(
            docker_calls[0][0],
            [
                "docker",
                "run",
                "--rm",
                "--network",
                "none",
                "--read-only",
                "--entrypoint",
                "sh",
                "quality-frontend",
                "-ec",
                'test -x "$(command -v florabase-dev-state-init)"',
            ],
        )
        quality_call = next(
            call for call in docker_run.call_args_list if call.args[0][:2] == ["docker", "run"]
        )
        self.assertEqual(quality_call.kwargs, {"env": quality.environment()})
        self.assertEqual(commands[2], ("run", "--rm", "-T", "--no-deps", "dev-state-init"))
        self.assertEqual(commands[3], ("run", "--rm", "--no-deps", "frontend", "pnpm", "lint"))

    def test_quality_network_mode_defaults_none_and_opt_in_bridge(self) -> None:
        quality = Environment(self.repo, "quality")
        default_command = " ".join(quality.command("config"))
        self.assertIn("/compose.quality.yaml", default_command)
        self.assertNotIn("/compose.quality-network.yaml", default_command)

        networked = Environment(self.repo, "quality", quality_network=True)
        net_command = " ".join(networked.command("config"))
        self.assertIn("/compose.quality.yaml", net_command)
        self.assertIn("/compose.quality-network.yaml", net_command)

        with self.assertRaisesRegex(WorkflowError, "--quality-network"):
            Environment(self.repo, "dev", quality_network=True)

        for argv in (
            ["workflow", "--quality-network", "review", "compose", "--", "config"],
            ["workflow", "--quality-network", "quality", "status"],
        ):
            with (
                patch("workflow_environment.Repository", return_value=self.repo),
                patch("sys.argv", argv),
                contextlib.redirect_stderr(io.StringIO()),
            ):
                self.assertEqual(main(), 1)

        quality_overlay = compose_stacks.OVERRIDES["quality"]
        for service in ("db:", "backend:", "frontend:", "dev-state-init:"):
            self.assertIn(service, quality_overlay)
        self.assertEqual(quality_overlay.count("network_mode: none"), 4)
        self.assertEqual(quality_overlay.count("networks: !reset []"), 4)
        self.assertEqual(quality_overlay.count("ports: !reset []"), 3)
        self.assertIn("networks: !reset {}", quality_overlay)

        network_overlay = compose_stacks.OVERRIDES["quality-network"]
        self.assertIn("frontend-lockfile:", network_overlay)
        self.assertIn("target: toolchain", network_overlay)
        self.assertEqual(network_overlay.count("network_mode: bridge"), 3)
        self.assertEqual(network_overlay.count("networks: !reset []"), 3)
        self.assertEqual(network_overlay.count("ports: !reset []"), 3)

        makefile = (ROOT / "Makefile").read_text(encoding="utf-8")
        self.assertIn(
            "DEV_NET_COMPOSE := python3 ./scripts/workflow_environment.py --quality-network quality compose --",
            makefile,
        )
        self.assertIn(
            "$(DEV_NET_COMPOSE) run --rm --no-deps frontend-lockfile pnpm install --lockfile-only --store-dir=/tmp/florabase-pnpm-store",
            makefile,
        )
        net_targets = [
            line.split()[0]
            for line in makefile.splitlines()
            if "$(DEV_NET_COMPOSE)" in line and not line.startswith("DEV_NET_COMPOSE")
        ]
        # DEV references, the three lockfile updates and the read-only dependency report.
        self.assertEqual(len(net_targets), 5)
        self.assertIn('-v "$(CURDIR)/backend:/work:ro" -w /work backend python3 -c', makefile)

    def test_quality_frontend_lockfile_dispatch_skips_dev_state_init(self) -> None:
        quality = Environment(self.repo, "quality", quality_network=True)
        with (
            patch.object(quality, "prepare_initializer") as prepare_init,
            patch.object(quality, "compose") as compose_call,
        ):
            dispatch(
                quality,
                argparse.Namespace(
                    action="compose",
                    args=[
                        "--",
                        "run",
                        "--rm",
                        "--no-deps",
                        "frontend-lockfile",
                        "pnpm",
                        "install",
                        "--lockfile-only",
                        "--store-dir=/tmp/florabase-pnpm-store",
                    ],
                ),
            )
            prepare_init.assert_not_called()
            self.assertEqual(
                compose_call.call_args_list,
                [
                    call("build", "frontend-lockfile"),
                    call(
                        "run",
                        "--rm",
                        "--no-deps",
                        "frontend-lockfile",
                        "pnpm",
                        "install",
                        "--lockfile-only",
                        "--store-dir=/tmp/florabase-pnpm-store",
                    ),
                ],
            )

        offline = Environment(self.repo, "quality")
        with (
            patch.object(offline, "prepare_initializer") as prepare_init,
            patch.object(offline, "compose") as compose_call,
        ):
            dispatch(
                offline,
                argparse.Namespace(
                    action="compose",
                    args=["--", "run", "--rm", "--no-deps", "frontend", "pnpm", "lint"],
                ),
            )
            prepare_init.assert_called_once_with()
            self.assertEqual(
                compose_call.call_args_list,
                [
                    call("run", "--rm", "-T", "--no-deps", "dev-state-init"),
                    call("run", "--rm", "--no-deps", "frontend", "pnpm", "lint"),
                ],
            )

    def test_quality_offline_frontend_overlay_and_entrypoint_scoping(self) -> None:
        quality_overlay = compose_stacks.OVERRIDES["quality"]
        network_overlay = compose_stacks.OVERRIDES["quality-network"]
        self.assertIn('FLORABASE_QUALITY_OFFLINE: "1"', quality_overlay)
        self.assertIn('FLORABASE_QUALITY_OFFLINE: "0"', network_overlay)

        others = {
            "compose.dev.yaml": (ROOT / "compose.dev.yaml").read_text(encoding="utf-8"),
            **{
                name: text
                for name, text in compose_stacks.OVERRIDES.items()
                if not name.startswith("quality")
            },
        }
        for name, content in others.items():
            self.assertNotIn("FLORABASE_QUALITY_OFFLINE", content, msg=name)
            self.assertNotIn("compose.quality", content, msg=name)

        for role in ("prod", "dev", "review", "uat", "sourcing"):
            with self.assertRaisesRegex(WorkflowError, "--quality-network", msg=role):
                Environment(self.repo, role, quality_network=True)

        entrypoint = (ROOT / "frontend" / "dev-entrypoint.sh").read_text(encoding="utf-8")
        dockerfile = (ROOT / "frontend" / "Dockerfile").read_text(encoding="utf-8")
        self.assertIn(".florabase-pnpm-lock.sha256", dockerfile)
        self.assertIn('if [ "${FLORABASE_QUALITY_OFFLINE:-0}" = "1" ]; then', entrypoint)
        self.assertIn("lock_marker=/app/node_modules/.florabase-pnpm-lock.sha256", entrypoint)
        self.assertIn("sha256sum /app/pnpm-lock.yaml", entrypoint)
        self.assertIn("make quality-clean", entrypoint)
        self.assertIn(
            "Quality frontend dependency marker is missing or out of sync with pnpm-lock.yaml",
            entrypoint,
        )
        self.assertNotIn(".pnpm/lock.yaml", entrypoint)
        self.assertNotIn("JSON.parse", entrypoint)
        self.assertNotIn(".package-map.json", entrypoint)
        self.assertNotIn(".modules.yaml", entrypoint)
        self.assertIn("exit 1", entrypoint)
        self.assertIn("export npm_config_verify_deps_before_run=false", entrypoint)
        self.assertIn("export pnpm_config_verify_deps_before_run=false", entrypoint)
        self.assertIn(
            "rm -f /app/node_modules/.florabase-pnpm-lock.sha256\nexport CI=true\npnpm install --frozen-lockfile --prefer-offline",
            entrypoint,
        )

    def test_review_remove_requires_exact_scope_confirmation_before_commands(self) -> None:
        review = Environment(self.repo, "review")
        with patch.object(review, "compose") as compose:
            with self.assertRaisesRegex(WorkflowError, "CONFIRM_REMOVE_REVIEW"):
                review.stop(remove=True)
            compose.assert_not_called()
        with (
            patch.object(review, "validate"),
            patch.object(review, "require_owner"),
            patch.object(review, "compose") as compose,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            review.stop()
            self.assertNotIn("--volumes", compose.call_args.args)
            review.stop(remove=True, confirm=review.project)
            self.assertIn("--volumes", compose.call_args.args)
        with self.assertRaisesRegex(WorkflowError, "ONLY review"):
            Environment(self.repo, "dev").stop(remove=True, confirm=review.project)

    def test_legacy_dev_temporary_media_still_refuses_unsafe_recreation(self) -> None:
        dev = Environment(self.repo, "dev")
        legacy = {
            "Config": {"Env": ["FLORABASE_ATTACHMENT_STORAGE_ROOT=/tmp/florabase-attachments"]},
            "State": {"Running": True},
            "Id": "legacy-backend-id",
            "Name": "legacy-dev-backend",
        }
        with (
            patch.object(dev, "containers", return_value=[legacy]),
            patch("workflow_environment.run", return_value="True"),
        ):
            with self.assertRaisesRegex(WorkflowError, "legacy DEV media.*make dev-stop"):
                dev.require_durable_legacy_media()
        with (
            patch.object(dev, "containers", return_value=[legacy]),
            patch("workflow_environment.run", return_value="False"),
        ):
            dev.require_durable_legacy_media()

    def test_other_worktree_review_refuses_takeover_even_when_stopped(self) -> None:
        review = Environment(self.repo, "review")
        with patch.object(
            review,
            "containers",
            return_value=[{"Config": {"Labels": {"io.florabase.source": str(self.primary)}}}],
        ):
            with self.assertRaisesRegex(WorkflowError, "belongs to"):
                review.require_owner()
        with (
            patch.object(review, "containers", return_value=[]),
            patch(
                "workflow_environment.run",
                side_effect=[
                    f"{review.project}_postgres_data",
                    json.dumps([{"Labels": {"io.florabase.source": str(self.primary)}}]),
                ],
            ),
        ):
            with self.assertRaisesRegex(WorkflowError, "belongs to"):
                review.require_owner()

    def test_isolated_credentials_ports_and_quality_source_cannot_be_overridden(self) -> None:
        with patch.dict(
            os.environ,
            {
                "COMPOSE_PROJECT_NAME": "florabase-prod",
                "COMPOSE_FILE": "wrong.yaml",
                "POSTGRES_DB": "operator",
                "FLORABASE_DATABASE_URL": "operator",
                "FRONTEND_PORT": "5173",
            },
        ):
            review = Environment(self.repo, "review")
            env = review.environment()
            self.assertEqual(env["COMPOSE_PROJECT_NAME"], review.project)
            self.assertNotIn("COMPOSE_FILE", env)
            self.assertEqual(env["POSTGRES_DB"], "florabase_review")
            self.assertEqual(env["FRONTEND_PORT"], "15174")
            self.assertIn("@db:5432/florabase_review", env["FLORABASE_DATABASE_URL"])
            self.assertEqual(Environment(self.repo, "quality").source, self.feature)
            self.assertEqual(Environment(self.repo, "prod").project, "florabase-prod")

    def test_status_reports_code_db_health_source_without_secrets(self) -> None:
        review = Environment(self.repo, "review")
        containers = [
            {
                "Config": {
                    "Labels": {
                        "com.docker.compose.service": service,
                        "io.florabase.source": str(self.feature),
                        "io.florabase.sha": "launch-sha",
                    }
                },
                "State": {"Running": True, "Health": {"Status": "healthy"}},
            }
            for service in ("db", "backend", "frontend")
        ]
        output = io.StringIO()
        with (
            patch.object(review, "validate"),
            patch.object(review, "containers", return_value=containers),
            patch.object(review, "require_owner"),
            patch.object(review, "current", return_value=["0029"]),
            patch.object(
                review, "compose", return_value="Review fixture: version 4; state ready; records 66"
            ),
            contextlib.redirect_stdout(output),
        ):
            review.status()
        text = output.getvalue()
        for value in (
            str(self.feature),
            "Database current: 0029",
            "Code head: 0029",
            "frontend: healthy",
            "launch-sha",
            "15174",
            "frontend_node_modules",
            "attachment_data",
            "Review fixture: version 4; state ready; records 66",
        ):
            self.assertIn(value, text)
        self.assertNotIn("fixture-only-never-print", text)

    def test_source_mismatch_status_still_reports_running_health_and_revision(self) -> None:
        dev = Environment(self.repo, "dev")
        output = io.StringIO()
        legacy = {
            "Config": {
                "Labels": {
                    "com.docker.compose.service": "db",
                    "com.docker.compose.project.working_dir": str(self.feature),
                }
            },
            "State": {"Running": True, "Health": {"Status": "healthy"}},
        }
        with (
            patch.object(dev, "validate"),
            patch.object(dev, "containers", return_value=[legacy]),
            patch.object(
                dev, "require_owner", side_effect=WorkflowError("project belongs to legacy feature")
            ),
            patch.object(dev, "current", return_value=["0029"]),
            contextlib.redirect_stdout(output),
        ):
            with self.assertRaisesRegex(WorkflowError, "legacy feature"):
                dev.status()
        self.assertIn("SOURCE MISMATCH", output.getvalue())
        self.assertIn(f"db running source: {self.feature}", output.getvalue())
        self.assertIn("db: healthy", output.getvalue())
        self.assertIn("Database current: 0029", output.getvalue())

    def dev_fixture(self, *, foreign: bool = True, legacy: bool = False) -> list[dict[str, object]]:
        owner = str(self.feature if foreign else self.primary)
        mounts = {
            "db": [("/var/lib/postgresql", "postgres_data")],
            "backend": [("/var/lib/florabase/attachments", "attachment_data")],
            "frontend": [("/app/node_modules", "frontend_node_modules")],
        }
        containers: list[dict[str, object]] = []
        for service in ("db", "backend", "frontend"):
            labels = {
                "com.docker.compose.project": "florabase",
                "com.docker.compose.service": service,
                "com.docker.compose.project.working_dir": owner,
                "com.docker.compose.project.config_files": f"{owner}/compose.yaml,{owner}/compose.dev.yaml",
                "com.docker.compose.container-number": "1",
                "com.docker.compose.oneoff": "False",
                "com.docker.compose.config-hash": "fixture",
            }
            if not legacy:
                labels["io.florabase.role"] = "dev"
                labels["io.florabase.source"] = owner
            container_mounts = [
                {"Destination": target, "Name": f"florabase_{key}", "Type": "volume"}
                for target, key in mounts[service]
            ]
            settings = []
            if service == "backend":
                container_mounts.append(
                    {"Destination": "/app/src", "Source": f"{owner}/backend/src", "Type": "bind"}
                )
                root = "/tmp/florabase-attachments" if legacy else "/var/lib/florabase/attachments"
                settings = [
                    "FLORABASE_ENVIRONMENT=development",
                    "FLORABASE_COOKIE_MODE=loopback-development",
                    f"FLORABASE_ATTACHMENT_STORAGE_ROOT={root}",
                ]
            if service == "frontend":
                container_mounts.append(
                    {"Destination": "/app", "Source": f"{owner}/frontend", "Type": "bind"}
                )
            containers.append(
                {
                    "Id": f"{service}-id",
                    "Name": f"florabase-{service}-1",
                    "Config": {"Labels": labels, "Env": settings},
                    "State": {"Running": True, "Paused": False},
                    "Mounts": container_mounts,
                    "NetworkSettings": {"Networks": {"florabase_internal": {}}},
                }
            )
        return containers

    @staticmethod
    def volume_details() -> str:
        return json.dumps(
            [
                {
                    "Name": f"florabase_{key}",
                    "Labels": {
                        "com.docker.compose.project": "florabase",
                        "com.docker.compose.volume": key,
                    },
                }
                for key in ("postgres_data", "attachment_data", "frontend_node_modules")
            ]
        )

    def test_primary_and_foreign_dev_stop_retain_containers_and_every_volume(self) -> None:
        dev = Environment(self.repo, "dev")
        for foreign in (False, True):
            with (
                self.subTest(foreign=foreign),
                patch.object(dev, "containers", return_value=self.dev_fixture(foreign=foreign)),
                patch.object(dev, "compose") as compose,
                patch("workflow_environment.run", return_value=self.volume_details()) as command,
                contextlib.redirect_stdout(io.StringIO()),
            ):
                dev.stop()
                compose.assert_not_called()  # No dependence on old or current Compose/.env files.
                self.assertEqual(
                    [call.args[0] for call in command.call_args_list if call.args[0][1] == "stop"],
                    [
                        ["docker", "stop", f"{service}-id"]
                        for service in ("frontend", "backend", "db")
                    ],
                )
                self.assertFalse(
                    any(
                        "rm" in call.args[0] or "--volumes" in call.args[0]
                        for call in command.call_args_list
                    )
                )

    def test_foreign_status_prints_exact_recovery_command_and_expected_source(self) -> None:
        dev = Environment(self.repo, "dev")
        output = io.StringIO()
        with (
            patch.object(dev, "validate"),
            patch.object(dev, "containers", return_value=self.dev_fixture()),
            patch.object(dev, "current", return_value=["0029"]),
            contextlib.redirect_stdout(output),
        ):
            with self.assertRaisesRegex(WorkflowError, "make dev-stop.*make dev-up"):
                dev.status()
        self.assertIn(f"Source: {self.primary}", output.getvalue())
        self.assertIn(f"backend running source: {self.feature}", output.getvalue())
        self.assertIn("SOURCE MISMATCH", output.getvalue())

    def test_stopped_status_never_reports_retained_health_as_running(self) -> None:
        dev = Environment(self.repo, "dev")
        containers = self.dev_fixture(foreign=False)
        for container in containers:
            container["State"].update(
                {"Running": False, "Status": "exited", "Health": {"Status": "healthy"}}
            )
        output = io.StringIO()
        with (
            patch.object(dev, "containers", return_value=containers),
            patch.object(dev, "validate"),
            patch.object(dev, "current") as current,
            contextlib.redirect_stdout(output),
        ):
            dev.status()
        self.assertIn("frontend: exited", output.getvalue())
        self.assertIn("frontend retained source:", output.getvalue())
        self.assertNotIn("frontend: healthy", output.getvalue())
        self.assertIn("Database current: unavailable", output.getvalue())
        current.assert_not_called()

    def test_media_copy_is_idempotent_and_rejects_symlinks_without_writes(self) -> None:
        source, existing = [Path(self.temporary.name) / name for name in ("legacy", "volume")]
        (source / "nested").mkdir(parents=True)
        existing.mkdir()
        (source / "nested/blob").write_bytes(b"media")
        (existing / "other").write_bytes(b"keep")
        preserve_media(source, existing)
        preserve_media(source, existing)
        self.assertEqual((existing / "nested/blob").read_bytes(), b"media")
        self.assertEqual((existing / "other").read_bytes(), b"keep")
        (source / "bad-link").symlink_to("nested/blob")
        (source / "not-yet-copied").write_bytes(b"new")
        with self.assertRaisesRegex(WorkflowError, "unsupported legacy DEV media"):
            preserve_media(source, existing)
        self.assertFalse((existing / "not-yet-copied").exists())

    def test_legacy_stop_preserves_tmpfs_before_killing_frozen_backend(self) -> None:
        dev = Environment(self.repo, "dev")
        persistent = Path(self.temporary.name) / "media-volume"
        persistent.mkdir()
        (persistent / "already-durable").write_bytes(b"existing")
        source = Path(self.temporary.name) / "tmpfs"
        source.mkdir()
        (source / "legacy-file").write_bytes(b"temporary")
        calls: list[list[str]] = []

        def command(args: list[str], **_kwargs: object) -> str:
            calls.append(args)
            if args[1:3] == ["volume", "inspect"]:
                return self.volume_details()
            if args[1] == "run":
                self.assertIn("container:backend-id", args)
                self.assertIn("type=volume,src=florabase_attachment_data,dst=/state", args)
                self.assertIn("none", args)
                self.assertNotIn("--privileged", args)
                preserve_media(source, persistent)
            return ""

        with (
            patch.object(dev, "containers", return_value=self.dev_fixture(legacy=True)),
            patch("workflow_environment.run", side_effect=command),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            dev.stop()
        self.assertEqual((persistent / "legacy-file").read_bytes(), b"temporary")
        self.assertEqual((persistent / "already-durable").read_bytes(), b"existing")
        pause = calls.index(["docker", "pause", "backend-id"])
        kill = calls.index(["docker", "kill", "--signal", "KILL", "backend-id"])
        self.assertLess(pause, kill)
        self.assertTrue(all(pause < i < kill for i, call in enumerate(calls) if call[1] == "run"))
        self.assertNotIn(["docker", "unpause", "backend-id"], calls)
        self.assertNotIn(["docker", "stop", "backend-id"], calls)

    def test_media_conflicts_and_copy_failures_leave_legacy_backend_alive(self) -> None:
        dev = Environment(self.repo, "dev")
        with (
            patch.object(dev, "containers", return_value=self.dev_fixture(legacy=True)),
            patch(
                "workflow_environment.run",
                side_effect=[self.volume_details(), "", WorkflowError("copy failed"), ""],
            ) as command,
        ):
            with self.assertRaisesRegex(WorkflowError, "copy failed"):
                dev.stop()
        self.assertEqual(command.call_args.args[0], ["docker", "unpause", "backend-id"])
        self.assertFalse(
            any("kill" in call.args[0] or "stop" in call.args[0] for call in command.call_args_list)
        )
        source, existing = [Path(self.temporary.name) / name for name in ("source", "existing")]
        for directory in (source, existing):
            directory.mkdir()
        (source / "new").write_bytes(b"new")
        (source / "conflict").write_bytes(b"temporary")
        (existing / "conflict").write_bytes(b"durable")
        with self.assertRaisesRegex(WorkflowError, "media conflict"):
            preserve_media(source, existing)
        self.assertEqual([path.name for path in existing.iterdir()], ["conflict"])
        self.assertEqual((existing / "conflict").read_bytes(), b"durable")

    def test_primary_restart_accepts_only_validated_stopped_foreign_dev(self) -> None:
        dev = Environment(self.repo, "dev")
        containers = self.dev_fixture()
        with (
            patch.object(dev, "containers", return_value=containers),
            patch("workflow_environment.run", return_value=self.volume_details()),
        ):
            with self.assertRaisesRegex(WorkflowError, "make dev-stop"):
                dev.require_owner(allow_stopped_dev=True)
            for container in containers:
                container["State"]["Running"] = False
            with contextlib.redirect_stdout(io.StringIO()):
                dev.require_owner(allow_stopped_dev=True)
            with self.assertRaisesRegex(WorkflowError, "belongs to"):
                dev.require_owner()  # Raw compose cannot acquire foreign containers.

    def test_dev_ahead_refuses_before_dependency_or_application_startup(self) -> None:
        dev = Environment(self.repo, "dev")
        with (
            patch.object(dev, "validate"),
            patch.object(dev, "require_owner"),
            patch.object(dev, "require_durable_legacy_media"),
            patch.object(dev, "containers", return_value=[]),
            patch.object(dev, "current", return_value=["0030"]),
            patch.object(dev, "compose") as compose,
        ):
            with self.assertRaisesRegex(WorkflowError, "AHEAD OF OR INCOMPATIBLE"):
                dev.up()
        self.assertEqual(
            [call.args for call in compose.call_args_list],
            [
                ("build",),
                ("up", "-d", "--wait", "--wait-timeout", "120", "db"),
            ],
        )

    def test_preserved_foreign_db_is_checked_without_rebinding_its_container(self) -> None:
        dev = Environment(self.repo, "dev")
        containers = self.dev_fixture()
        for container in containers:
            container["State"]["Running"] = False
        with (
            patch.object(dev, "validate"),
            patch.object(dev, "require_durable_legacy_media"),
            patch.object(dev, "containers", return_value=containers),
            patch("workflow_environment.run", return_value=self.volume_details()),
            patch.object(dev, "current", return_value=["0030"]),
            patch.object(dev, "compose") as compose,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            with self.assertRaisesRegex(WorkflowError, "AHEAD OF OR INCOMPATIBLE"):
                dev.up()
        self.assertEqual(
            [call.args for call in compose.call_args_list],
            [
                ("build",),
                ("start", "--wait", "--wait-timeout", "120", "db"),
            ],
        )

    def test_dev_volume_with_only_the_previous_postgres_major_is_refused(self) -> None:
        shutil.copy(ROOT / "compose.dev.yaml", self.primary / "compose.dev.yaml")
        dev = Environment(self.repo, "dev")
        for volume_exists, answer, refused in (
            (True, "OLD_MAJOR\n", True),
            (True, "OK\n", False),
            (False, "", False),
        ):
            inspected = subprocess.CompletedProcess([], 0 if volume_exists else 1, "", "")
            with (
                self.subTest(volume_exists=volume_exists, answer=answer),
                patch("workflow_environment.subprocess.run", return_value=inspected),
                patch("workflow_environment.run", return_value=answer) as probe,
            ):
                if refused:
                    with self.assertRaisesRegex(WorkflowError, "make dev-postgres-upgrade"):
                        REQUIRE_DEV_POSTGRES_MAJOR(dev)
                else:
                    REQUIRE_DEV_POSTGRES_MAJOR(dev)
                self.assertEqual(probe.call_count, int(volume_exists))
                if volume_exists:
                    self.assertIn(
                        f"{dev.project}_postgres_data:/pgdata:ro", probe.call_args.args[0]
                    )

    def test_wrong_ambiguous_or_non_dev_metadata_refuses_before_any_stop(self) -> None:
        dev = Environment(self.repo, "dev")
        invalid = []
        for label, value in (
            ("com.docker.compose.project", "florabase-prod"),
            ("io.florabase.role", "review"),
            ("com.docker.compose.oneoff", "True"),
            ("com.docker.compose.project.working_dir", "relative/path"),
            ("com.docker.compose.service", "unknown"),
        ):
            containers = self.dev_fixture()
            containers[0]["Config"]["Labels"][label] = value
            invalid.append(containers)
        invalid.append(self.dev_fixture() + [copy.deepcopy(self.dev_fixture()[0])])
        for containers in invalid:
            with (
                self.subTest(containers=containers),
                patch.object(dev, "containers", return_value=containers),
                patch("workflow_environment.run") as command,
            ):
                with self.assertRaisesRegex(WorkflowError, "identity.*refused"):
                    dev.stop()
                command.assert_not_called()
        with (
            patch.object(dev, "containers", return_value=self.dev_fixture()),
            patch(
                "workflow_environment.run",
                return_value=self.volume_details().replace('"florabase"', '"florabase-preview"'),
            ) as command,
        ):
            with self.assertRaisesRegex(WorkflowError, "volume ownership"):
                dev.stop()
            self.assertEqual(command.call_count, 1)

    def test_dev_url_cannot_migrate_an_external_database(self) -> None:
        dev = Environment(self.repo, "dev")
        config = {
            "name": dev.project,
            "services": {
                "db": {"environment": {"POSTGRES_DB": "dev", "POSTGRES_USER": "dev"}},
                "backend": {
                    "build": {"context": str(self.primary / "backend")},
                    "environment": {
                        "FLORABASE_DATABASE_URL": "postgresql+psycopg://dev:unused@external-db:5432/dev"
                    },
                },
                "frontend": {
                    "build": {"context": str(self.primary / "frontend")},
                    "ports": [{"published": "5173"}],
                },
            },
        }
        with patch.object(dev, "compose", return_value=json.dumps(config)):
            with self.assertRaisesRegex(WorkflowError, "external or mismatched database"):
                dev.validate()

    def test_raw_cli_cannot_override_project_or_bypass_review_removal_confirmation(self) -> None:
        for role, command, message in (
            (
                "quality",
                ["--project-name", "florabase-prod", "down"],
                "project/files/config are fixed",
            ),
            ("review", ["down", "--volumes"], "exact project confirmation"),
            ("dev", ["down", "--volumes"], "raw DEV lifecycle cleanup is refused"),
            ("dev", ["stop"], "make dev-stop"),
        ):
            result = subprocess.run(
                [
                    "python3",
                    str(ROOT / "scripts/workflow_environment.py"),
                    role,
                    "compose",
                    "--",
                    *command,
                ],
                cwd=self.feature,
                check=False,
                capture_output=True,
                text=True,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(message, result.stderr)


class ComposeStackTests(unittest.TestCase):
    """WF-09: two tracked Compose files; every workflow stack is derived at run time."""

    def test_repository_tracks_exactly_two_compose_files(self) -> None:
        tracked = execute(["git", "-C", str(ROOT), "ls-files"], capture=True).splitlines()
        compose = sorted(
            name
            for name in tracked
            if Path(name).name.startswith("compose") and name.endswith(".yaml")
        )
        self.assertEqual(compose, ["compose.dev.yaml", "compose.yaml"])

    def test_files_follow_the_tree_layout(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root, state = Path(temporary), Path(temporary) / "state"
            (root / "scripts").mkdir()
            (root / "scripts/compose_stacks.py").write_text(
                (ROOT / "scripts/compose_stacks.py")
                .read_text()
                .replace(
                    'VITEST_MAX_WORKERS: "${VITEST_MAX_WORKERS:-3}"', 'VITEST_MAX_WORKERS: "2"'
                )
            )
            # Another tree's own definitions pair with its compose.dev.yaml.
            quality = compose_stacks.files(root, "quality", state)[1].read_text()
            self.assertIn('VITEST_MAX_WORKERS: "2"', quality)
            (root / "scripts/compose_stacks.py").write_bytes(
                (ROOT / "scripts/compose_stacks.py").read_bytes()
            )
            files = compose_stacks.files(root, "uat-instance", state)
            self.assertEqual(files[0], root / "compose.dev.yaml")
            self.assertEqual(
                [path.name for path in files[1:]],
                ["compose.review.yaml", "compose.uat.yaml", "compose.uat-instance.yaml"],
            )
            self.assertTrue(all(path.is_relative_to(state) for path in files[1:]))
            # Content-addressed and idempotent: the same text always yields the same file.
            self.assertEqual(compose_stacks.files(root, "uat-instance", state), files)
            for path in files[1:]:
                stack = path.name.removeprefix("compose.").removesuffix(".yaml")
                self.assertEqual(path.read_text(), compose_stacks.OVERRIDES[stack])
            (root / "scripts/compose_stacks.py").unlink()
            (root / "compose.yaml").touch()
            self.assertEqual(compose_stacks.files(root, "prod", state), [root / "compose.yaml"])
            (root / "compose.runtime.yaml").touch()
            self.assertEqual(
                compose_stacks.files(root, "review", state),
                [
                    root / name
                    for name in ("compose.runtime.yaml", "compose.dev.yaml", "compose.review.yaml")
                ],
            )

    def test_every_stack_has_an_override_and_legacy_names(self) -> None:
        self.assertEqual(set(compose_stacks.STACKS), set(compose_stacks.LEGACY))
        used = {name for names in compose_stacks.STACKS.values() for name in names}
        self.assertEqual(used | {"integration"}, set(compose_stacks.OVERRIDES))

    @unittest.skipUnless(shutil.which("docker"), "Docker CLI is not available")
    def test_production_stack_is_the_source_built_runtime(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            files = compose_stacks.files(ROOT, "prod", Path(temporary))
            rendered = execute(
                [
                    "docker",
                    "compose",
                    "--env-file",
                    str(ROOT / ".env.example"),
                    "--project-directory",
                    str(ROOT),
                    *[part for path in files for part in ("--file", str(path))],
                    "config",
                    "--format",
                    "json",
                ],
                capture=True,
            )
        model = json.loads(rendered)
        services = model["services"]
        self.assertEqual(set(services), {"db", "backend", "frontend"})
        for name in ("backend", "frontend"):
            self.assertEqual(services[name]["build"]["target"], "runtime")
            self.assertNotIn("user", services[name])
            self.assertFalse(
                [m for m in services[name].get("volumes", []) if m["type"] == "bind"], name
            )
        self.assertEqual(services["backend"]["environment"]["FLORABASE_ENVIRONMENT"], "production")
        self.assertEqual(services["backend"]["environment"]["FLORABASE_COOKIE_MODE"], "secure")
        self.assertNotIn("ports", services["db"])
        self.assertNotIn("ports", services["backend"])
        self.assertEqual(services["frontend"]["ports"][0]["target"], 8080)
        self.assertEqual(set(model["volumes"]), {"postgres_data", "attachment_data"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
