#!/usr/bin/env python3
"""Offline unit tests for scripts/arm64-images.py and .github/workflows/arm64-images.yml."""

from __future__ import annotations

import importlib.util
import io
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from workflow_resources import Owner  # noqa: E402


def _load_arm64_module() -> Any:
    path = SCRIPTS_DIR / "arm64-images.py"
    spec = importlib.util.spec_from_file_location("arm64_images", path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules["arm64_images"] = module
    spec.loader.exec_module(module)
    return module


arm64_images = _load_arm64_module()


class FakeClient:
    def __init__(self) -> None:
        self.logged_in = False
        self.suppliers: dict[str, dict[str, Any]] = {}
        self.uploads: dict[str, bytes] = {}
        self.links: list[tuple[str, str]] = []

    def request(
        self,
        path: str,
        method: str = "GET",
        body: bytes | None = None,
        content_type: str | None = None,
        expected: int = 200,
    ) -> tuple[bytes, dict[str, str]]:
        if path == "/api/v1/ready":
            return json.dumps({"status": "ok"}).encode(), {}
        if path == "/api/v1/auth/session":
            return json.dumps({"owner": True, "login_name": "arm64-smoke-owner"}).encode(), {}
        if path == "/api/v1/media-assets/asset-1/thumbnail":
            return b"RIFFfakewebp", {}
        if path == "/api/v1/attachments/asset-1/content":
            return self.uploads["asset-1"], {}
        raise AssertionError(f"unexpected request: {method} {path}")

    def login(self, login: str, password: str) -> None:
        assert login == "arm64-smoke-owner"
        assert password
        self.logged_in = True

    def json(self, path: str, method: str = "GET", payload: Any = None, expected: int = 200) -> Any:
        if path == "/api/v1/suppliers" and method == "POST":
            record = {"id": "sup-1", **payload}
            self.suppliers["sup-1"] = record
            return record
        if path == "/api/v1/suppliers/sup-1" and method == "GET":
            return self.suppliers["sup-1"]
        if path == "/api/v1/collection-records/supplier/sup-1/media-links" and method == "POST":
            self.links.append(("sup-1", payload["media_asset_id"]))
            return {"ok": True}
        raise AssertionError(f"unexpected json call: {method} {path}")

    def upload(self, content: bytes, name: str) -> dict[str, Any]:
        self.uploads["asset-1"] = content
        return {
            "id": "asset-1",
            "title": name,
            "content_url": "/api/v1/attachments/asset-1/content",
            "thumbnail_url": "/api/v1/media-assets/asset-1/thumbnail",
        }


class Arm64ImagesTests(unittest.TestCase):
    def test_require_native_platform_accepts_native_arm64(self) -> None:
        result = arm64_images.require_native_platform(
            "linux/arm64",
            runner=lambda cmd, env: "linux/arm64",
            host_platform="linux/arm64",
        )
        self.assertEqual(result, "linux/arm64")

    def test_require_native_platform_refuses_emulated_host(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "emulation is not evidence"):
            arm64_images.require_native_platform(
                "linux/arm64",
                runner=lambda cmd, env: "linux/arm64",
                host_platform="linux/amd64",
            )

    def test_require_native_platform_refuses_mismatched_docker_server(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "Docker server required"):
            arm64_images.require_native_platform(
                "linux/arm64",
                runner=lambda cmd, env: "linux/amd64",
                host_platform="linux/arm64",
            )

    def test_parse_expected_platform_refuses_unknown(self) -> None:
        with self.assertRaises(ValueError):
            arm64_images.parse_expected_platform("darwin/arm64")

    def test_normalize_host_platform_maps_aarch64_and_x86_64(self) -> None:
        self.assertEqual(arm64_images.normalize_host_platform("Linux", "aarch64"), "linux/arm64")
        self.assertEqual(arm64_images.normalize_host_platform("Linux", "x86_64"), "linux/amd64")

    def test_inspect_built_image_checks_architecture_and_size(self) -> None:
        payload = json.dumps([{"Os": "linux", "Architecture": "arm64", "Size": 104857600}])
        info = arm64_images.inspect_built_image(
            "backend", "proj-backend", "linux/arm64", runner=lambda cmd, env: payload
        )
        self.assertEqual(info.platform, "linux/arm64")
        self.assertEqual(info.size_bytes, 104857600)

        wrong = json.dumps([{"Os": "linux", "Architecture": "amd64", "Size": 104857600}])
        with self.assertRaisesRegex(RuntimeError, "built image platform"):
            arm64_images.inspect_built_image(
                "backend", "proj-backend", "linux/arm64", runner=lambda cmd, env: wrong
            )

    def test_build_image_command_handles_postgres_and_runtime_targets(self) -> None:
        labels = {"com.docker.compose.project": "p1", "io.florabase.workflow.owner": "o1"}
        pg_cmd = arm64_images.build_image_command(
            context=Path("/repo/postgres"),
            tag="p1-db",
            expected_platform="linux/arm64",
            target=None,
            version="0.1.0-beta.15",
            revision="a" * 40,
            labels=labels,
        )
        self.assertNotIn("--target", pg_cmd)
        self.assertIn("linux/arm64", pg_cmd)
        self.assertIn("io.florabase.workflow.owner=o1", pg_cmd)

        be_cmd = arm64_images.build_image_command(
            context=Path("/repo/backend"),
            tag="p1-backend",
            expected_platform="linux/arm64",
            target="runtime",
            version="0.1.0-beta.15",
            revision="a" * 40,
            labels=labels,
        )
        self.assertIn("--target", be_cmd)
        self.assertIn("runtime", be_cmd)
        self.assertIn("VERSION=0.1.0-beta.15", be_cmd)

    def test_render_compose_override_sets_owner_and_labels(self) -> None:
        override = arm64_images.render_compose_override(
            images={"db": "p-db", "backend": "p-backend", "frontend": "p-frontend"},
            data_dir=Path("/tmp/work/data"),
            backup_dir=Path("/tmp/work/backup"),
            db_password="secret-db-password",
            origin="https://arm64-smoke.invalid",
            labels={"com.docker.compose.project": "p", "io.florabase.workflow.owner": "o1"},
            owner_login="arm64-smoke-owner",
            owner_password="secret-owner-password",
        )
        self.assertIn("FLORABASE_REFERENCES_SETUP=off", override)
        self.assertIn("FLORABASE_OWNER_LOGIN=arm64-smoke-owner", override)
        self.assertIn("io.florabase.workflow.owner", override)
        self.assertNotIn("com.docker.compose.project", override)
        self.assertIn('"127.0.0.1:0:8080"', override)

    def test_parse_loopback_port_and_clean_env(self) -> None:
        self.assertEqual(
            arm64_images.parse_loopback_port("127.0.0.1:32768\n"), "http://127.0.0.1:32768"
        )
        with self.assertRaises(RuntimeError):
            arm64_images.parse_loopback_port("0.0.0.0:8080")
        cleaned = arm64_images.clean_compose_env(
            {"PATH": "/usr/bin", "COMPOSE_PROJECT_NAME": "x", "FLORABASE_DB_PASSWORD": "y"}
        )
        self.assertEqual(cleaned, {"PATH": "/usr/bin"})

    def test_exercise_runtime_and_verify_persisted(self) -> None:
        client = FakeClient()
        created = arm64_images.exercise_runtime(
            client,
            owner_login="arm64-smoke-owner",
            owner_password="test-password-1234",
        )
        self.assertEqual(created["supplier_id"], "sup-1")
        self.assertEqual(client.links, [("sup-1", "asset-1")])
        arm64_images.verify_persisted(
            client,
            owner_login="arm64-smoke-owner",
            owner_password="test-password-1234",
            expected=created,
        )

    def test_collect_idle_memory_and_format_summary(self) -> None:
        responses = {
            ("docker", "compose", "ps", "-q", "db"): "cid-db-1234",
            ("docker", "compose", "ps", "-q", "backend"): "cid-be-5678",
            ("docker", "compose", "ps", "-q", "frontend"): "cid-fe-9012",
        }

        def fake_runner(cmd: list[str], env: Any) -> str:
            key = tuple(cmd)
            if key in responses:
                return responses[key]
            if cmd[:2] == ["docker", "stats"]:
                return "\n".join(
                    [
                        "cid-db-1234\tp-db-1\t42.5MiB / 15.6GiB\t0.27%",
                        "cid-be-5678\tp-backend-1\t68.0MiB / 15.6GiB\t0.43%",
                        "cid-fe-9012\tp-frontend-1\t6.2MiB / 15.6GiB\t0.04%",
                    ]
                )
            raise AssertionError(f"unexpected cmd: {cmd}")

        samples = arm64_images.collect_idle_memory(["docker", "compose"], {}, runner=fake_runner)
        self.assertEqual([s.service for s in samples], ["db", "backend", "frontend"])
        images = {
            svc: arm64_images.ImageInfo(svc, f"p-{svc}", "linux/arm64", 10 * 1024 * 1024)
            for svc in ("db", "backend", "frontend")
        }
        summary = arm64_images.format_summary("linux/arm64", images, samples)
        self.assertIn("ARM64_IMAGES_SMOKE_PASSED platform=linux/arm64", summary)
        self.assertIn("42.5MiB / 15.6GiB", summary)

    def test_failure_diagnostics_order_and_original_error(self) -> None:
        events: list[str] = []
        stream = io.StringIO()
        db_pw = "super-secret-db-password"
        owner_pw = "super-secret-owner-password"

        def fake_runner(cmd: list[str], env: Any) -> str:
            if cmd[:2] == ["docker", "run"]:
                events.append("rm-data" if "rm -rf" in cmd[-1] else "folder-setup")
                return ""
            if cmd[-5:] == ["up", "-d", "--wait", "--wait-timeout", "180"]:
                events.append("up")
                raise RuntimeError("backend container unhealthy")
            if cmd[-2:] == ["ps", "-a"]:
                events.append("diag-ps")
                return "proj-backend-1   exited (1)"
            if cmd[-4:] == ["logs", "--no-color", "--tail", "100"]:
                events.append("diag-logs")
                return "backend-1 | startup error"
            if cmd[-2:] == ["down", "--remove-orphans"]:
                events.append("down")
                return ""
            raise AssertionError(f"unexpected cmd: {cmd}")

        with tempfile.TemporaryDirectory() as temporary:
            work_root = Path(temporary)
            data_dir = work_root / "data"
            backup_dir = work_root / "backup"
            data_dir.mkdir()
            backup_dir.mkdir()
            owner = Owner.disposable("workflow-smoke", work_root)

            with self.assertRaisesRegex(RuntimeError, "backend container unhealthy"):
                arm64_images.execute_stack_smoke(
                    compose_cmd=["docker", "compose", "--project-name", owner.project],
                    override_file=work_root / "compose.override.yaml",
                    work_root=work_root,
                    data_dir=data_dir,
                    backup_dir=backup_dir,
                    image_tags={"db": "p-db", "backend": "p-backend", "frontend": "p-frontend"},
                    owner=owner,
                    env={"PATH": "/usr/bin"},
                    db_password=db_pw,
                    owner_password=owner_pw,
                    runner=fake_runner,
                    diag_stream=stream,
                )

        self.assertEqual(
            events,
            ["folder-setup", "up", "diag-ps", "diag-logs", "down", "rm-data"],
        )
        diag_text = stream.getvalue()
        self.assertIn("proj-backend-1   exited (1)", diag_text)
        self.assertIn("backend-1 | startup error", diag_text)
        self.assertNotIn(db_pw, diag_text)
        self.assertNotIn(owner_pw, diag_text)
        self.assertNotIn("compose.override.yaml", diag_text)

    def test_failure_diagnostics_error_does_not_hide_original_or_skip_teardown(self) -> None:
        events: list[str] = []
        stream = io.StringIO()

        def fake_runner(cmd: list[str], env: Any) -> str:
            if cmd[:2] == ["docker", "run"]:
                events.append("rm-data" if "rm -rf" in cmd[-1] else "folder-setup")
                return ""
            if cmd[-5:] == ["up", "-d", "--wait", "--wait-timeout", "180"]:
                events.append("up")
                raise RuntimeError("original startup failure")
            if cmd[-2:] == ["ps", "-a"]:
                events.append("diag-ps-fail")
                raise RuntimeError("ps command failed")
            if cmd[-4:] == ["logs", "--no-color", "--tail", "100"]:
                events.append("diag-logs-fail")
                raise OSError("logs command failed")
            if cmd[-2:] == ["down", "--remove-orphans"]:
                events.append("down")
                return ""
            raise AssertionError(f"unexpected cmd: {cmd}")

        with tempfile.TemporaryDirectory() as temporary:
            work_root = Path(temporary)
            data_dir = work_root / "data"
            backup_dir = work_root / "backup"
            data_dir.mkdir()
            backup_dir.mkdir()
            owner = Owner.disposable("workflow-smoke", work_root)

            with self.assertRaisesRegex(RuntimeError, "original startup failure"):
                arm64_images.execute_stack_smoke(
                    compose_cmd=["docker", "compose", "--project-name", owner.project],
                    override_file=work_root / "compose.override.yaml",
                    work_root=work_root,
                    data_dir=data_dir,
                    backup_dir=backup_dir,
                    image_tags={"db": "p-db", "backend": "p-backend", "frontend": "p-frontend"},
                    owner=owner,
                    env={"PATH": "/usr/bin"},
                    db_password="db-password",
                    owner_password="owner-password",
                    runner=fake_runner,
                    diag_stream=stream,
                )

        self.assertEqual(
            events,
            ["folder-setup", "up", "diag-ps-fail", "diag-logs-fail", "down", "rm-data"],
        )
        diag_text = stream.getvalue()
        self.assertIn("ps command failed", diag_text)
        self.assertIn("logs command failed", diag_text)

    def test_workflow_contract_is_informational_and_read_only(self) -> None:
        workflow = (ROOT / ".github/workflows/arm64-images.yml").read_text(encoding="utf-8")
        self.assertIn("runs-on: ubuntu-24.04-arm", workflow)
        self.assertIn("schedule:", workflow)
        self.assertIn("workflow_dispatch:", workflow)
        self.assertIn("pull_request:", workflow)
        self.assertIn("paths:", workflow)
        self.assertIn('"scripts/workflow_resources.py"', workflow)
        self.assertIn("contents: read", workflow)
        self.assertNotIn("write", workflow)
        self.assertNotIn("secrets.", workflow)
        self.assertNotIn("docker/login-action", workflow)
        self.assertNotIn("push", workflow.lower())

        uses = re.findall(r"uses:\s+([^\s#]+)", workflow)
        self.assertTrue(uses)
        for action in uses:
            self.assertRegex(action, r"@[0-9a-f]{40}$")

        # Informational only: neither ci.yml nor beta-images.yml may depend on it.
        for other in ("ci.yml", "beta-images.yml"):
            text = (ROOT / ".github/workflows" / other).read_text(encoding="utf-8")
            self.assertNotIn("arm64-images", text)


if __name__ == "__main__":
    unittest.main()
