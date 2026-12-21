#!/usr/bin/env python3
"""No-daemon ownership, retirement, runner failure and signal cleanup regressions."""

from __future__ import annotations

import contextlib
import copy
import io
import json
import os
import signal
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from disposable_workflow import execute, safe_suites
from workflow_resources import (
    Disposable,
    FileLock,
    Owner,
    ResourceError,
    Resources,
    full_capacity,
    full_capacity_exclusive,
    full_slots,
    machine_lock,
)

ROOT = Path(__file__).resolve().parent.parent


class FakeDocker:
    def __init__(self) -> None:
        self.objects: dict[str, list[dict]] = {
            kind: [] for kind in ("containers", "networks", "volumes", "images")
        }
        self.foreign_users: dict[str, set[str]] = {}
        self.fail_remove = False
        self.removed: list[str] = []

    def add(self, owner: Owner, kind: str, name: str) -> None:
        labels = owner.labels()
        item = {"Id": name, "Name": name, "Labels": labels}
        if kind in {"containers", "images"}:
            item["Config"] = {"Labels": labels}
            item.pop("Labels")
        if kind == "images":
            item["RepoTags"] = [owner.project + "-tests:latest"]
        self.objects[kind].append(item)

    def __call__(self, *args: str) -> str:
        kind = {
            "ps": "containers",
            "inspect": "containers",
            "rm": "containers",
            "network": "networks",
            "volume": "volumes",
            "image": "images",
        }[args[0]]
        if "--filter" in args:
            condition = args[args.index("--filter") + 1]
            if condition.startswith("label="):
                key, value = condition.removeprefix("label=").split("=", 1)
                return "\n".join(
                    str(item["Name"])
                    for item in self.objects[kind]
                    if Resources.labels(item, kind).get(key) == value
                )
            _, value = condition.split("=", 1)
            return "\n".join(self.foreign_users.get(value, set()))
        if args == ("ps", "-aq", "--no-trunc"):
            return "\n".join(str(i["Id"]) for i in self.objects["containers"])
        if "inspect" in args:
            wanted = args[args.index("inspect") + 1 :]
            return json.dumps(
                [
                    item
                    for item in self.objects[kind]
                    if item["Id"] in wanted or item["Name"] in wanted
                ]
            )
        if "rm" in args:
            if self.fail_remove:
                raise ResourceError("synthetic removal failure")
            identifier = args[-1]
            self.removed.append(identifier)
            self.objects[kind] = [item for item in self.objects[kind] if item["Id"] != identifier]
            return ""
        raise AssertionError(args)


class ResourceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.locks = tempfile.TemporaryDirectory()
        self.addCleanup(self.locks.cleanup)
        env = patch.dict(os.environ, {"FLORABASE_LOCK_DIR": self.locks.name})
        env.start()
        self.addCleanup(env.stop)
        self.owner = Owner.disposable("integration", ROOT)
        self.other = Owner.disposable("integration", ROOT)
        self.fake = FakeDocker()

    def populate(self, owner: Owner | None = None) -> None:
        owner = owner or self.owner
        for kind in self.fake.objects:
            self.fake.add(owner, kind, owner.project + "-" + kind)

    def test_expected_inventory_change_refuses_before_removal(self) -> None:
        self.populate()
        resources = Resources(self.owner, self.fake)
        expected = resources.inventory()
        self.fake.add(self.owner, "volumes", "late-volume")
        with self.assertRaisesRegex(ResourceError, "inventory changed"):
            resources.clean(expected=expected)
        self.assertFalse(self.fake.removed)

    def test_completion_marker_only_for_normal_body_with_failed_cleanup(self) -> None:
        lifetime = Disposable(self.owner, self.fake)
        with self.assertRaises(ResourceError):
            with lifetime:
                self.populate()
                self.fake.fail_remove = True
        self.assertEqual(json.loads(lifetime.marker().read_text()), self.owner.labels())
        self.assertFalse(self.fake.removed)
        self.fake.fail_remove = False
        Resources(self.owner, self.fake).clean()
        lifetime.marker().unlink()
        with self.assertRaisesRegex(RuntimeError, "body failed"):
            with Disposable(self.other, self.fake):
                raise RuntimeError("body failed")
        self.assertFalse(Disposable(self.other, self.fake).marker().exists())

    def test_shutdown_timeout_refuses_cleanup_and_allows_exact_recovery(self) -> None:
        with self.assertRaises(ResourceError):
            with Disposable(self.owner, self.fake) as lifetime:
                self.populate()
                with (
                    patch("workflow_resources.subprocess.Popen") as factory,
                    patch("workflow_resources.os.killpg"),
                ):
                    child = factory.return_value
                    child.pid = 12345
                    child.communicate.side_effect = [
                        SystemExit(143),
                        subprocess.TimeoutExpired("compose", 30),
                        ("", ""),
                    ]
                    lifetime.run(["owned-compose-fixture"])
        self.assertFalse(self.fake.removed)
        Resources(self.owner, self.fake).clean()
        Resources(self.owner, self.fake).clean()
        self.assertFalse(any(self.fake.objects.values()))

    def test_realistic_short_listing_cannot_hide_live_uninspectable_container(self) -> None:
        full = "a" * 64
        self.fake.add(self.owner, "containers", full)
        original = self.fake.__call__

        def realistic(*args: str) -> str:
            if args[0] == "ps":
                return full if "--no-trunc" in args else full[:12]
            if args[0] == "inspect":
                raise ResourceError("metadata unavailable for live container")
            return original(*args)

        with self.assertRaises(ResourceError):
            Resources(self.owner, realistic).clean()
        self.assertFalse(self.fake.removed)

    def test_disappearing_container_does_not_strand_network_or_media(self) -> None:
        self.populate()
        original = self.fake.__call__

        def raced(*args: str) -> str:
            if args[0] == "inspect":
                self.fake.objects["containers"] = []
                raise ResourceError("container vanished")
            return original(*args)

        resources = Resources(self.owner, raced)
        resources.clean()
        resources.clean()
        self.assertFalse(any(self.fake.objects.values()))

    def test_inspect_failure_with_live_container_refuses(self) -> None:
        self.populate()
        original = self.fake.__call__

        def failed(*args: str) -> str:
            if args[0] == "inspect":
                raise ResourceError("daemon error")
            return original(*args)

        with self.assertRaises(ResourceError):
            Resources(self.owner, failed).clean()
        self.assertEqual(self.fake.removed, [])

    def test_recovery_accepts_missing_source_only_with_exact_labels(self) -> None:
        owner = Owner.disposable("workflow-smoke", Path("/tmp/removed-source-fixture"))
        self.populate(owner)
        wrong = Owner(owner.project, owner.role, "/tmp/forged", owner.identity)
        with self.assertRaises(ResourceError):
            Resources(wrong, self.fake).clean()
        self.assertFalse(self.fake.removed)
        Resources(owner, self.fake).clean()
        self.assertFalse(any(self.fake.objects.values()))

    def test_exact_project_cleans_stale_network_volume_orphans_and_images(self) -> None:
        self.populate()
        self.populate(self.other)
        other = copy.deepcopy(
            {
                k: [
                    v
                    for v in values
                    if Resources.labels(v, k)["io.florabase.workflow.owner"] == self.other.identity
                ]
                for k, values in self.fake.objects.items()
            }
        )
        Resources(self.owner, self.fake).clean()
        self.assertEqual(self.fake.objects, other)
        Resources(self.owner, self.fake).clean()  # already clean, idempotent
        self.assertEqual(len(self.fake.removed), 4)

    def test_partial_creation_is_cleaned(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "creation failed"):
            with Disposable(self.owner, self.fake):
                self.fake.add(self.owner, "networks", "partial-network")
                self.fake.add(self.owner, "volumes", "partial-volume")
                raise RuntimeError("creation failed")
        self.assertTrue(all(not values for values in self.fake.objects.values()))

    def test_success_failure_and_caught_interruptions_cleanup(self) -> None:
        for failure in (None, RuntimeError("tests failed"), SystemExit(130), SystemExit(143)):
            with self.subTest(failure=failure):
                self.fake = FakeDocker()
                if failure:
                    with self.assertRaises(type(failure)):
                        with Disposable(self.owner, self.fake):
                            self.populate()
                            raise failure
                else:
                    with Disposable(self.owner, self.fake):
                        self.populate()
                self.assertTrue(all(not values for values in self.fake.objects.values()))
        for number in (signal.SIGINT, signal.SIGTERM):
            with self.assertRaises(SystemExit) as error:
                Disposable.interrupt(number, None)
            self.assertEqual(error.exception.code, 128 + number)

    def test_actual_caught_int_term_unwind_and_restore_handlers(self) -> None:
        for number in (signal.SIGINT, signal.SIGTERM):
            original = signal.getsignal(number)
            self.fake = FakeDocker()
            with self.assertRaises(SystemExit) as error:
                with Disposable(self.owner, self.fake):
                    self.populate()
                    os.kill(os.getpid(), number)
            self.assertEqual(error.exception.code, 128 + number)
            self.assertEqual(signal.getsignal(number), original)
            self.assertTrue(all(not value for value in self.fake.objects.values()))

    def test_unknown_ownership_fails_before_any_removal(self) -> None:
        self.populate()
        self.fake.objects["volumes"][0]["Labels"].pop("io.florabase.workflow.owner")
        with self.assertRaisesRegex(ResourceError, "ownership unproved"):
            Resources(self.owner, self.fake).clean()
        self.assertEqual(self.fake.removed, [])

    def test_foreign_volume_or_network_user_fails_before_mutation(self) -> None:
        for kind in ("volumes", "networks"):
            with self.subTest(kind=kind):
                self.fake = FakeDocker()
                self.populate()
                self.fake.foreign_users[self.fake.objects[kind][0]["Name"]] = {"foreign-container"}
                with self.assertRaisesRegex(ResourceError, "foreign container"):
                    Resources(self.owner, self.fake).clean()
                self.assertEqual(self.fake.removed, [])

    def test_shared_image_is_retained(self) -> None:
        self.populate()
        image = self.fake.objects["images"][0]
        image["RepoTags"].append("persistent-frontend:latest")
        Resources(self.owner, self.fake).clean()
        self.assertEqual(self.fake.objects["images"], [image])

    def test_cleanup_failure_does_not_report_gate_success(self) -> None:
        with self.assertRaisesRegex(ResourceError, "removal failure"):
            with Disposable(self.owner, self.fake):
                self.populate()
                self.fake.fail_remove = True

    def test_persistent_roles_and_invalid_or_another_quality_identity_refuse(self) -> None:
        for role in ("dev", "review", "uat", "prod", "preview", "unknown"):
            with self.assertRaises(ResourceError):
                Resources(Owner("florabase", role, str(ROOT), "test"), self.fake)
        owner = Owner.quality(ROOT, Path("/tmp/worktree-A"))
        wrong = Owner(owner.project, owner.role, owner.source, "/tmp/worktree-B")
        with self.assertRaises(ResourceError):
            Resources(wrong, self.fake)

    def test_legacy_quality_requires_exact_metadata_project_and_known_compose_keys(self) -> None:
        owner = Owner.quality(ROOT, Path("/tmp/quality-metadata"))
        self.fake.add(owner, "volumes", owner.project + "_frontend_node_modules")
        item = self.fake.objects["volumes"][0]
        item["Labels"] = {
            "com.docker.compose.project": owner.project,
            "com.docker.compose.volume": "frontend_node_modules",
        }
        Resources(owner, self.fake).clean()
        self.assertEqual(self.fake.objects["volumes"], [])
        self.fake.add(owner, "volumes", owner.project + "_unrecognized")
        self.fake.objects["volumes"][0]["Labels"] = {
            "com.docker.compose.project": owner.project,
            "com.docker.compose.volume": "unrecognized",
        }
        with self.assertRaises(ResourceError):
            Resources(owner, self.fake).clean()

    def test_recovery_refuses_changed_source(self) -> None:
        self.populate()
        changed = Owner(
            self.owner.project, self.owner.role, "/tmp/other-worktree", self.owner.identity
        )
        with self.assertRaises(ResourceError):
            Resources(changed, self.fake).clean()

    def test_runner_integration_migration_success_and_failure_retire(self) -> None:
        # Commands are real runner orchestration; Docker metadata/removal alone is simulated.
        for role in ("integration", "feature-migration"):
            for failure in (False, True):
                with self.subTest(role=role, failure=failure):
                    self.fake = FakeDocker()

                    def context(owner: Owner) -> Disposable:
                        self.owner = owner
                        return Disposable(owner, self.fake)

                    def command(
                        *args: object, failure: bool = failure, **kwargs: object
                    ) -> subprocess.CompletedProcess[str]:
                        self.populate()
                        if failure:
                            raise subprocess.CalledProcessError(7, ["synthetic-tests"])
                        return subprocess.CompletedProcess(
                            [], 0, 'MIGRATION_SCHEMA_VERIFIED ["0001", "0002", "0001", "0002"]\n'
                        )

                    with (
                        patch("disposable_workflow.Disposable", side_effect=context),
                        patch("disposable_workflow.subprocess.run", side_effect=command),
                        patch(
                            "disposable_workflow.expected_migration_evidence",
                            return_value={
                                "cycle_executed": True,
                                "result": "passed",
                                "verified_revisions": ["0001", "0002", "0001", "0002"],
                                "cleanup_verified": True,
                            },
                        ),
                    ):
                        if failure:
                            with self.assertRaises(subprocess.CalledProcessError):
                                execute(role, base="base")
                        else:
                            execute(role, base="base")
                    self.assertTrue(all(not v for v in self.fake.objects.values()))

    def test_migration_success_report_requires_schema_evidence_and_cleanup(self) -> None:
        evidence = {
            "cycle_executed": True,
            "result": "passed",
            "verified_revisions": ["0001"] * 4,
            "cleanup_verified": True,
        }
        for fail_cleanup in (False, True):
            with self.subTest(fail_cleanup=fail_cleanup):
                self.fake = FakeDocker()

                def context(owner: Owner) -> Disposable:
                    self.owner = owner
                    return Disposable(owner, self.fake)

                def command(
                    *args: object, fail_cleanup: bool = fail_cleanup, **kwargs: object
                ) -> subprocess.CompletedProcess[str]:
                    self.populate()
                    self.fake.fail_remove = fail_cleanup
                    output = (
                        'MIGRATION_SCHEMA_VERIFIED ["0001", "0001", "0001", "0001"]\n'
                        if fail_cleanup
                        else "migration skipped\n"
                    )
                    return subprocess.CompletedProcess([], 0, output)

                output = io.StringIO()
                with (
                    patch("disposable_workflow.Disposable", side_effect=context),
                    patch("disposable_workflow.subprocess.run", side_effect=command),
                    patch("disposable_workflow.expected_migration_evidence", return_value=evidence),
                    contextlib.redirect_stdout(output),
                    self.assertRaises(ResourceError),
                ):
                    execute("feature-migration", base="base")
                self.assertNotIn("MIGRATION_CYCLE_PASSED", output.getvalue())
                if not fail_cleanup:
                    self.assertTrue(all(not v for v in self.fake.objects.values()))

    def test_integration_selection_refuses_options_escape_and_missing_files(self) -> None:
        for path in (
            "--disable-security",
            "../../data",
            "backend/tests/test_schedule.py",
            "backend/tests/integration/no.py",
            "backend/tests/integration/conftest.py",
        ):
            with self.assertRaises(ResourceError):
                safe_suites([path], ROOT)
        self.assertEqual(
            safe_suites(["backend/tests/integration/test_schedule.py"], ROOT),
            ["tests/integration/test_schedule.py"],
        )
        with tempfile.TemporaryDirectory() as temporary:
            temp_root = Path(temporary)
            owned_dir = temp_root / "backend/tests/integration/taxonomy"
            owned_dir.mkdir(parents=True)
            owned_test = owned_dir / "test_probe.py"
            owned_test.write_text("def test_ok():\n    pass\n", encoding="utf-8")
            helper = owned_dir / "conftest.py"
            helper.write_text("", encoding="utf-8")
            self.assertEqual(
                safe_suites(["backend/tests/integration/taxonomy/test_probe.py"], temp_root),
                ["tests/integration/taxonomy/test_probe.py"],
            )
            with self.assertRaises(ResourceError):
                safe_suites(["backend/tests/integration/taxonomy/conftest.py"], temp_root)


class CapacitySlotTests(unittest.TestCase):
    """VERIFY-PARALLEL-001: counted heavy capacity shared by canonical FULL and heavy UAT work."""

    def setUp(self) -> None:
        self.locks = tempfile.TemporaryDirectory()
        self.addCleanup(self.locks.cleanup)
        env = patch.dict(os.environ, {"FLORABASE_LOCK_DIR": self.locks.name})
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("FLORABASE_FULL_SLOTS", None)
        os.environ.pop("FULL_WAIT", None)

    def test_default_two_slots_admit_two_and_refuse_third_listing_holders(self) -> None:
        self.assertEqual(full_slots(), 2)
        with full_capacity("first FULL") as first, full_capacity("second FULL") as second:
            self.assertEqual((first.index, second.index), (0, 1))
            self.assertEqual((first.others, second.others), (0, 1))
            with self.assertRaises(ResourceError) as refused:
                with full_capacity("third FULL"):
                    pass
            message = str(refused.exception)
            self.assertIn("all 2 heavy capacity slot(s) are busy", message)
            self.assertIn("first FULL", message)
            self.assertIn("second FULL", message)
            self.assertIn("FULL_WAIT=1", message)
        with full_capacity("after release") as again:
            self.assertEqual((again.index, again.others), (0, 0))
        slot = Path(self.locks.name) / "verification-full.slot-0.lock"
        self.assertEqual(slot.read_text(), "")  # Truncated after release.

    def test_one_slot_reproduces_single_full_behaviour(self) -> None:
        os.environ["FLORABASE_FULL_SLOTS"] = "1"
        with full_capacity("only FULL"):
            with self.assertRaises(ResourceError):
                with full_capacity("second FULL"):
                    pass

    def test_invalid_slot_counts_are_refused(self) -> None:
        for value in ("0", "5", "two", "-1"):
            os.environ["FLORABASE_FULL_SLOTS"] = value
            with self.assertRaises(ResourceError, msg=value):
                full_slots()

    def test_legacy_single_lock_holder_blocks_every_slot_and_vice_versa(self) -> None:
        # A checkout older than VERIFY-PARALLEL-001 still takes machine_lock("verification-full").
        with machine_lock("verification-full", "canonical FULL verification"):
            with self.assertRaises(ResourceError) as refused:
                with full_capacity("new FULL"):
                    pass
            self.assertIn("held exclusively", str(refused.exception))
            self.assertIn("canonical FULL verification", str(refused.exception))
        with full_capacity("new FULL"):
            with self.assertRaises(ResourceError):
                with machine_lock("verification-full", "canonical FULL verification"):
                    pass

    def test_exclusive_smoke_waits_for_all_slots(self) -> None:
        with full_capacity("FULL"):
            with self.assertRaises(ResourceError):
                with full_capacity_exclusive("smoke"):
                    pass
        with full_capacity_exclusive("smoke"):
            with self.assertRaises(ResourceError):
                with full_capacity("FULL"):
                    pass

    def test_wait_polls_until_a_slot_is_released(self) -> None:
        os.environ["FLORABASE_FULL_SLOTS"] = "1"
        holder = full_capacity("running FULL")
        holder.__enter__()
        sleeps: list[float] = []

        def fake_sleep(seconds: float) -> None:
            sleeps.append(seconds)
            if len(sleeps) == 3:
                holder.__exit__(None, None, None)

        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            with full_capacity("queued FULL", wait=True, sleep=fake_sleep) as queued:
                self.assertEqual(queued.index, 0)
        self.assertEqual(len(sleeps), 3)
        self.assertIn("waiting for a free slot", stderr.getvalue())
        self.assertIn("running FULL", stderr.getvalue())
        self.assertIn("capacity slot acquired", stderr.getvalue())

    def test_refusal_skips_holders_left_by_dead_processes(self) -> None:
        stale = Path(self.locks.name) / "verification-full.slot-1.lock"
        stale.write_text(json.dumps({"pid": 2**22 + 12345, "purpose": "killed long ago"}))
        os.environ["FLORABASE_FULL_SLOTS"] = "1"
        with full_capacity("live FULL"):
            with self.assertRaises(ResourceError) as refused:
                with full_capacity("blocked"):
                    pass
        self.assertIn("live FULL", str(refused.exception))
        self.assertNotIn("killed long ago", str(refused.exception))

    def test_blocking_file_lock_waits_instead_of_refusing(self) -> None:
        path = Path(self.locks.name) / "release.lock"
        program = (
            f"import sys, time; sys.path.insert(0, {str(Path(__file__).resolve().parent)!r})\n"
            "from pathlib import Path\n"
            "from workflow_resources import FileLock\n"
            f"with FileLock(Path({str(path)!r}), 'release dependency preparation'):\n"
            "    print('held', flush=True)\n"
            "    time.sleep(0.5)\n"
        )
        holder = subprocess.Popen(
            [sys.executable, "-c", program], text=True, stdout=subprocess.PIPE
        )
        assert holder.stdout
        self.addCleanup(holder.stdout.close)
        self.assertEqual(holder.stdout.readline().strip(), "held")
        with self.assertRaises(ResourceError):
            with FileLock(path, "release dependency preparation"):
                pass
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            with FileLock(path, "release dependency preparation", blocking=True):
                self.assertEqual(holder.wait(timeout=5), 0)
        holder.wait()
        self.assertIn("waiting: release dependency preparation", stderr.getvalue())

    def test_full_wait_environment_enables_waiting(self) -> None:
        os.environ["FULL_WAIT"] = "1"
        self.assertTrue(full_capacity("x").wait)
        os.environ["FULL_WAIT"] = "0"
        self.assertFalse(full_capacity("x").wait)

    def test_kernel_releases_slot_when_holder_is_killed(self) -> None:
        program = (
            f"import sys; sys.path.insert(0, {str(Path(__file__).resolve().parent)!r})\n"
            "from workflow_resources import full_capacity\n"
            "with full_capacity('killed FULL'):\n"
            "    print('held', flush=True)\n"
            "    sys.stdin.read()\n"
        )
        holder = subprocess.Popen(
            [sys.executable, "-c", program],
            env={**os.environ, "FLORABASE_FULL_SLOTS": "1"},
            text=True,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        )
        assert holder.stdout and holder.stdin
        self.addCleanup(holder.stdin.close)
        self.addCleanup(holder.stdout.close)
        self.assertEqual(holder.stdout.readline().strip(), "held")
        os.environ["FLORABASE_FULL_SLOTS"] = "1"
        with self.assertRaises(ResourceError):
            with full_capacity("blocked"):
                pass
        holder.send_signal(signal.SIGKILL)
        holder.wait()
        with full_capacity("recovered"):
            pass


if __name__ == "__main__":
    unittest.main()
