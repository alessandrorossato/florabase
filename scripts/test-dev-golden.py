#!/usr/bin/env python3
"""Fast DEV Golden command and ownership regressions. No Docker writes."""

import json
import os
import subprocess
import tempfile
import unittest
from contextlib import nullcontext
from pathlib import Path
from typing import Any
from unittest.mock import Mock, patch

import dev_golden as golden
import workflow_environment as workflow
from dev_golden_snapshot import ARTIFACTS, checksums, sha256
from workflow_environment import WorkflowError


class DevGoldenTests(unittest.TestCase):
    def test_exact_confirmation_precedes_docker(self) -> None:
        for action, token, recovery in (
            ("init", "replace-florabase-dev", "0"),
            ("reset", "initialize-florabase-dev", "0"),
            ("reset", "replace-florabase-dev", "1"),
        ):
            with (
                self.subTest(action=action, recovery=recovery),
                patch("sys.argv", ["dev_golden.py", action]),
                patch.dict(os.environ, {"CONFIRM_DEV_GOLDEN": token, "RECOVER": recovery}),
                patch.object(golden, "local_docker") as docker,
            ):
                self.assertEqual(golden.main(), 1)
                docker.assert_not_called()

    def test_linked_checkout_refused(self) -> None:
        repository = Mock(source=Path("/feature"), primary=Path("/main"))
        with (
            patch("sys.argv", ["dev_golden.py", "status"]),
            patch.object(golden, "local_docker"),
            patch.object(golden, "Repository", return_value=repository),
            patch.object(golden, "Environment") as environment,
        ):
            self.assertEqual(golden.main(), 1)
            environment.assert_not_called()

    def test_pending_recovery_can_run_after_tracking_ref_moves(self) -> None:
        repository = Mock(source=Path("/main"), primary=Path("/main"))
        repository.git.side_effect = lambda *args: {
            ("branch", "--show-current"): "main",
            ("status", "--porcelain"): "",
            ("rev-parse", "HEAD"): "journal-source",
            ("rev-parse", "origin/main"): "new-source",
        }[args]
        with tempfile.TemporaryDirectory() as directory:
            pending = Path(directory) / "pending.json"
            pending.touch()
            with (
                patch("sys.argv", ["dev_golden.py", "reset"]),
                patch.dict(
                    os.environ,
                    {
                        "CONFIRM_DEV_GOLDEN": "recover-florabase-dev",
                        "RECOVER": "1",
                        "BACKUP": "",
                    },
                ),
                patch.object(golden, "local_docker"),
                patch.object(golden, "Repository", return_value=repository),
                patch.object(
                    golden, "Environment", return_value=Mock(project=workflow.DEV_PROJECT)
                ),
                patch.object(golden, "dev_golden_pending", return_value=pending),
                patch.object(golden, "machine_lock", side_effect=lambda *_: nullcontext()),
                # Real slots would fail this test while two FULL gates run on the machine.
                patch.object(golden, "full_capacity", side_effect=lambda *_: nullcontext()),
                patch.object(golden, "DevGolden") as target,
            ):
                self.assertEqual(golden.main(), 0)
                target.return_value.recover.assert_called_once_with()

    def test_pending_recovery_blocks_normal_dev_writers(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            pending = Path(directory) / "pending.json"
            pending.touch()
            with (
                patch("sys.argv", ["workflow_environment.py", "dev", "up"]),
                patch.object(workflow, "Repository"),
                patch.object(
                    workflow, "Environment", return_value=Mock(project=workflow.DEV_PROJECT)
                ),
                patch.object(workflow, "dev_golden_pending", return_value=pending),
                patch.object(workflow, "machine_lock", return_value=nullcontext()),
                patch.object(workflow, "dispatch") as dispatch,
            ):
                self.assertEqual(workflow.main(), 1)
                dispatch.assert_not_called()

    def test_only_workstation_docker_socket(self) -> None:
        for host in (
            "tcp://localhost:2375",
            "ssh://nas",
            "unix:///tmp/alternate-docker.sock",
        ):
            with (
                self.subTest(host=host),
                patch.dict(os.environ, {"DOCKER_HOST": host, "DOCKER_CONTEXT": ""}),
                self.assertRaises(WorkflowError),
            ):
                golden.local_docker()

    def test_only_exact_loopback_publication(self) -> None:
        for address, published, accepted in (
            ("0.0.0.0", "5173", False),
            ("127.0.0.1", "15183", False),
            ("127.0.0.1", "5173", True),
        ):
            self.assertEqual(
                golden.exact_port(
                    {
                        "HostConfig": {
                            "PortBindings": {
                                "5173/tcp": [{"HostIp": address, "HostPort": published}]
                            },
                        },
                    },
                    5173,
                ),
                accepted,
            )

    def test_invalid_optional_inputs_precede_docker(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            real_dir = root / "photos"
            real_dir.mkdir()
            real_file = root / "gbif.json"
            real_file.write_text("{}", encoding="utf-8")
            dir_link = root / "photos-link"
            dir_link.symlink_to(real_dir)
            file_link = root / "gbif-link.json"
            file_link.symlink_to(real_file)
            colon_dir = root / "bad:dir"
            colon_dir.mkdir()

            for env_key, bad_value in (
                ("PHOTOS", "relative/photos"),
                ("PHOTOS", "/nonexistent/florabase-photos-dir"),
                ("PHOTOS", str(dir_link)),
                ("PHOTOS", str(colon_dir)),
                ("GBIF_PACK", "relative/gbif.json"),
                ("GBIF_PACK", "/nonexistent/florabase-gbif.json"),
                ("GBIF_PACK", str(file_link)),
                ("GBIF_PACK", "/tmp/bad:file.json"),
            ):
                with (
                    self.subTest(env_key=env_key, bad_value=bad_value),
                    patch("sys.argv", ["dev_golden.py", "init"]),
                    patch.dict(
                        os.environ,
                        {"CONFIRM_DEV_GOLDEN": "initialize-florabase-dev", env_key: bad_value},
                    ),
                    patch.object(golden, "local_docker") as docker,
                ):
                    self.assertEqual(golden.main(), 1)
                    docker.assert_not_called()

            # Valid paths parse cleanly for init/reset, and are refused for recover/verify.
            with patch.dict(
                os.environ, {"PHOTOS": str(real_dir), "GBIF_PACK": str(real_file)}, clear=False
            ):
                self.assertEqual(
                    golden.optional_inputs("init"),
                    (real_dir.resolve(), real_file.resolve()),
                )
                for action in ("recover", "verify", "status"):
                    with self.assertRaises(WorkflowError):
                        golden.optional_inputs(action)

    def test_conversion_origin_and_completion_record(self) -> None:
        valid = (
            b"OLD_MAJOR=18\n"
            b"OLD_SYSTEM_ID=1234567890123456789\n"
            b"OLD_CHECKPOINT=0/12345678\n"
            b"NEW_MAJOR=19\n"
            b"NEW_SYSTEM_ID=9876543210987654321\n"
            b"DUMP_FILE=florabase-pg18-20261231T000000Z-9876543210987654321.dump\n"
            b"CONVERTED_AT=2026-12-31T00:00:00Z\n"
        )
        self.assertEqual(
            golden.parse_conversion_origin("18:1234567890123456789"),
            "18:1234567890123456789",
        )
        record = golden.parse_completion_record(valid)
        self.assertEqual(record["OLD_SYSTEM_ID"], "1234567890123456789")
        self.assertEqual(record["NEW_MAJOR"], "19")

        for value in (
            "19:123",
            "18:0",
            "18:0123",
            "18:",
            "18:abc",
            "18:123456789012345678901",
            None,
            18,
        ):
            with self.subTest(origin=value), self.assertRaises(WorkflowError):
                golden.parse_conversion_origin(value)

        self.assertEqual(
            golden.parse_completion_record(valid.replace(b"-9876543210987654321.dump", b".dump"))[
                "NEW_MAJOR"
            ],
            "19",
        )
        bad_records = (
            valid.replace(b"-9876543210987654321.dump", b"-888.dump"),
            valid.replace(b"20261231T000000Z", b"x"),
            valid.replace(b"20261231T000000Z", b"20260229T000000Z"),
            valid.replace(b"20261231T000000Z", b"20261231T000001Z"),
            valid.replace(b"0/12345678", b"FFFFFFFFF/FFFFFFFFF"),
            valid.replace(b"0/12345678", b"0/123456789"),
            valid.replace(b"OLD_MAJOR=18", b"OLD_MAJOR=17"),
            valid.replace(b"NEW_MAJOR=19", b"NEW_MAJOR=20"),
            valid.replace(b"OLD_CHECKPOINT=0/12345678", b"OLD_CHECKPOINT=bad"),
            valid.replace(
                b"CONVERTED_AT=2026-12-31T00:00:00Z", b"CONVERTED_AT=2026-13-31T00:00:00Z"
            ),
            valid.replace(b"DUMP_FILE=", b"DUMP_FILE=../"),
            valid.replace(
                b"NEW_SYSTEM_ID=9876543210987654321", b"NEW_SYSTEM_ID=1234567890123456789"
            ),
            valid.replace(
                b"OLD_SYSTEM_ID=1234567890123456789", b"OLD_SYSTEM_ID=01234567890123456789"
            ),
            valid + b"EXTRA=value\n",
            valid + b"OLD_MAJOR=18\n",
            valid.replace(b"\n", b"\r\n"),
            valid.rstrip(b"\n"),
            valid + b"\xff",
        )
        for raw in bad_records:
            with self.subTest(raw=raw[:40]), self.assertRaises(WorkflowError):
                golden.parse_completion_record(raw)

    def test_pg_settings_allow_only_one_verified_conversion_row(self) -> None:
        def row(database: str, role: str, config: list[str]) -> str:
            return json.dumps([{"database": database, "role": role, "config": config}])

        self.assertIsNone(golden.validate_pg_settings("[]"))
        self.assertEqual(
            golden.validate_pg_settings(
                row("florabase", "", ["florabase.converted_from=18:1234567890123456789"])
            ),
            "18:1234567890123456789",
        )
        bad = (
            row("florabase", "florabase", ["florabase.converted_from=18:1234567890123456789"]),
            row("florabase", "", ["work_mem=4MB"]),
            row(
                "florabase",
                "",
                [
                    "florabase.converted_from=18:1234567890123456789",
                    "work_mem=4MB",
                ],
            ),
            row("postgres", "", ["florabase.converted_from=18:1234567890123456789"]),
            row("florabase", "", ["florabase.converted_from=19:1234567890123456789"]),
            row("florabase", "", ["florabase.converted_from=18:0123"]),
            json.dumps(
                [
                    {
                        "database": "florabase",
                        "role": "",
                        "config": ["florabase.converted_from=18:1"],
                    },
                    {
                        "database": "florabase",
                        "role": "",
                        "config": ["florabase.converted_from=18:2"],
                    },
                ]
            ),
            "not-json",
            '[{"database":"postgres","database":"florabase","role":"","config":["florabase.converted_from=18:1"]}]',
            json.dumps({"database": "florabase"}),
        )
        for raw in bad:
            with self.subTest(raw=raw[:50]), self.assertRaises(WorkflowError):
                golden.validate_pg_settings(raw)

    def test_conversion_file_and_backup_manifest_validation(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / golden.CONVERSION_FILE
            path.write_text(json.dumps({"version": 1, "converted_from": None}), encoding="utf-8")
            self.assertIsNone(golden.read_conversion_file(path))
            path.write_text(
                json.dumps({"version": 1, "converted_from": "18:1234567890123456789"}),
                encoding="utf-8",
            )
            self.assertEqual(golden.read_conversion_file(path), "18:1234567890123456789")
            checksum = sha256(path)
            self.assertEqual(
                golden.recorded_snapshot_provenance(
                    root,
                    {"conversion": "18:1234567890123456789", "conversion_sha256": checksum},
                ),
                ("18:1234567890123456789", False),
            )
            resource = root / "legacy"
            resource.mkdir()
            self.assertEqual(
                golden.recorded_snapshot_provenance(resource, {}),
                (None, True),
            )
            (resource / golden.CONVERSION_FILE).write_text("{}", encoding="utf-8")
            with self.assertRaises(WorkflowError):
                golden.recorded_snapshot_provenance(resource, {})
            for recorded in (
                {"conversion": "18:1234567890123456789"},
                {"conversion_sha256": checksum},
                {"conversion": "18:1234567890123456789", "conversion_sha256": "0" * 64},
            ):
                with self.subTest(recorded=recorded), self.assertRaises(WorkflowError):
                    golden.recorded_snapshot_provenance(root, recorded)
            for invalid in (
                {"version": 2, "converted_from": None},
                {"version": True, "converted_from": None},
                {"version": 1, "converted_from": "19:123"},
                {"version": 1, "converted_from": None, "extra": 1},
                {"version": 1},
            ):
                path.write_text(json.dumps(invalid), encoding="utf-8")
                with self.subTest(invalid=invalid), self.assertRaises(WorkflowError):
                    golden.read_conversion_file(path)
            path.write_text("not-json", encoding="utf-8")
            with self.assertRaises(WorkflowError):
                golden.read_conversion_file(path)
            path.unlink()
            link = root / "link.json"
            link.symlink_to(root / "missing.json")
            with self.assertRaises(WorkflowError):
                golden.read_conversion_file(link)

    def test_duplicate_keys_at_all_levels(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / golden.CONVERSION_FILE
            for raw in (
                '{"version":1,"converted_from":"18:123","converted_from":null}',
                '{"backup":{"collection.dump":"a","collection.dump":"b"}}',
                '{"resources":{"postgres_data":{"Name":"a","Name":"b"}}}',
                '{"phase":"replace","phase":"start"}',
            ):
                path.write_text(raw)
                with self.subTest(raw=raw), self.assertRaisesRegex(WorkflowError, "Duplicate"):
                    golden.read_metadata(path)
            path.write_text('{"version":1,"converted_from":"18:123","converted_from":null}')
            with self.assertRaisesRegex(WorkflowError, "Duplicate"):
                golden.read_conversion_file(path)

    def test_recovery_checks_all_phases_before_restart_or_restore(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            target: Any = object.__new__(golden.DevGolden)
            target.env = Mock(project="synthetic", source=root)
            target.env.repo.git.return_value = "b" * 40
            target.head = "schema"
            target.resources = {"network": "fixture"}
            target.pending = root / "pending.json"
            target.env.dev_containers.return_value = {
                name: {"Id": "c" * 64, "Image": "test", "State": {"Running": True}}
                for name in golden.REQUIRED_SERVICES
            }
            target.helpers = Mock(return_value={})
            target.validate = Mock()
            target.remove_helpers = Mock()
            target.revision = Mock(return_value=target.head)
            target.read_provenance = Mock(return_value="18:1")
            target.restore = Mock()
            token = "a" * 32
            operation = root / token
            operation.mkdir()
            journal = {
                "token": token,
                "source": str(root),
                "project": target.project,
                "head": target.head,
                "source_sha": "b" * 40,
                "resources": target.resources,
                "system_id": "2",
                "conversion": "18:1",
                "phase": "preflight",
                "containers": {name: "c" * 64 for name in golden.REQUIRED_SERVICES},
            }

            def refused(record: dict[str, Any]) -> None:
                target.pending.write_text(json.dumps(record))
                saved = target.pending.read_bytes()
                with self.assertRaises(WorkflowError):
                    target.recover()
                self.assertEqual(target.pending.read_bytes(), saved)
                target.env.compose.assert_not_called()
                target.restore.assert_not_called()

            refused({**journal, "phase": "start"})
            refused({**journal, "conversion": "18:3"})
            refused({**journal, "conversion_sha256": "bad"})
            refused({key: value for key, value in journal.items() if key != "conversion"})
            target.pending.write_text(json.dumps(journal))
            target.recover()
            target.env.compose.assert_called_once()
            target.env.compose.reset_mock()
            backup = operation / "before"
            backup.mkdir()
            for name in ARTIFACTS:
                (backup / name).write_bytes(b"")
            metadata = backup / golden.CONVERSION_FILE
            metadata.write_text('{"version":1,"converted_from":"18:1"}')
            manifest = operation / "before.json"
            journal.update(backup=checksums(backup), conversion_sha256=sha256(metadata))
            for phase in ("preflight", "replace", "start"):
                with self.subTest(phase=phase):
                    record = {**journal, "phase": phase}
                    manifest.write_text(json.dumps({**journal, "conversion": None}))
                    refused(record)
                    manifest.write_text(json.dumps(journal))
                    refused({**record, "conversion_sha256": "bad"})
                    refused({**record, "backup": {}})
                    refused({key: value for key, value in record.items() if key != "system_id"})
                    refused({key: value for key, value in record.items() if key != "conversion"})
                    refused({**record, "conversion": "18:3"})
                    refused({**record, "system_id": "3"})
                    manifest.write_text(json.dumps({**journal, "backup": {}}))
                    refused(record)
                    manifest.write_text(json.dumps(journal))
                    (backup / ARTIFACTS[0]).write_bytes(b"tampered")
                    refused(record)
                    (backup / ARTIFACTS[0]).write_bytes(b"")
            target.read_provenance.return_value = "18:3"
            refused({**journal, "phase": "start"})
            target.read_provenance.return_value = "18:1"
            target.pending.write_text(json.dumps({**journal, "phase": "start"}))
            target.recover()
            target.env.compose.assert_called_once()

    def test_replacement_between_drop_and_create_uses_maintenance_database(self) -> None:
        target = object.__new__(golden.DevGolden)
        with (
            patch.object(target, "system_id", return_value="2"),
            patch.object(target, "cluster_provenance", return_value="18:1"),
            patch.object(target, "scalar", side_effect=["[]", "0"]) as scalar,
        ):
            self.assertEqual(target.read_provenance("fixture", "2", replacing=True), "18:1")
            self.assertEqual(scalar.call_count, 2)
            for call in scalar.call_args_list:
                self.assertEqual(call.kwargs["database"], "postgres")
            scalar.side_effect = ["[]"]
            with self.assertRaises(WorkflowError):
                target.read_provenance("fixture", "2")
            scalar.side_effect = [
                '[{"database":"florabase","role":"","config":["florabase.converted_from=18:3"]}]'
            ]
            with self.assertRaises(WorkflowError):
                target.read_provenance("fixture", "2", replacing=True)

    def test_source_control_must_match_clean_shutdown(self) -> None:
        target = object.__new__(golden.DevGolden)
        target.env = Mock(source=Path.cwd(), project="synthetic")
        record = {"OLD_SYSTEM_ID": "123", "OLD_CHECKPOINT": "0/ABC"}
        control = (
            b"pg_control version number: 1800\nDatabase system identifier: 123\n"
            b"Database cluster state: shut down\nLatest checkpoint location: 0/ABC\n"
        )
        with patch.object(subprocess, "run") as run:
            run.return_value = Mock(stdout=control, stderr=b"", returncode=0)
            target.verify_source(record)
            self.assertIn("--network", run.call_args.args[0])
            self.assertIn("--read-only", run.call_args.args[0])
            for bad in (
                control.replace(b"123", b"456"),
                control.replace(b"ABC", b"DEF"),
                control.replace(b"shut down", b"in production"),
                b"",
            ):
                run.return_value.stdout = bad
                with self.assertRaises(WorkflowError):
                    target.verify_source(record)
            run.return_value.stdout = control
            run.return_value.stderr = b"warning"
            with self.assertRaises(WorkflowError):
                target.verify_source(record)

    def test_foreign_volume_or_network_use_refused(self) -> None:
        for kind in ("network", "volume"):
            with (
                self.subTest(kind=kind),
                patch.object(golden, "docker", return_value="owned\nforeign"),
                self.assertRaisesRegex(WorkflowError, f"Foreign container uses DEV {kind}"),
            ):
                golden.DevGolden.require_users(kind, "dev", {"owned"})


if __name__ == "__main__":
    unittest.main()
