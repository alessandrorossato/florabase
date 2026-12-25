#!/usr/bin/env python3
"""Verify the tracked PG 18 -> 19 accepted Alembic revisions against current head and upgrade-from."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(ROOT / "scripts"))

import disposable_workflow  # noqa: E402

ACCEPTED_FILE = ROOT / "postgres/upgrade-18-to-19-accepted-revisions.env"
UPGRADE_FROM_FILE = ROOT / "backend/alembic/release-upgrade-from.json"
VERSIONS_DIR = ROOT / "backend/alembic/versions"


def parse_accepted_file(path: Path = ACCEPTED_FILE) -> tuple[str, list[str]]:
    values: dict[str, str] = {}
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        key, sep, value = line.partition("=")
        if not sep or key in values:
            raise ValueError(f"malformed line in {path}: {raw!r}")
        values[key.strip()] = value.strip()
    minimum = values.get("MINIMUM_RELEASE", "")
    revisions = values.get("ACCEPTED_REVISIONS", "").split()
    if not minimum or not revisions:
        raise ValueError(f"{path} must define MINIMUM_RELEASE and ACCEPTED_REVISIONS")
    return minimum, revisions


def _beta_number(version: str) -> int | None:
    if version.startswith("0.1.0-beta."):
        tail = version.removeprefix("0.1.0-beta.")
        if tail.isdigit():
            return int(tail)
    return None


UPGRADE_SCRIPT = ROOT / "postgres/florabase-postgres-upgrade-18-to-19.sh"


class PostgresUpgradeRevisionsTests(unittest.TestCase):
    def test_upgrade_script_never_passes_pgpassword_via_env_args(self) -> None:
        text = UPGRADE_SCRIPT.read_text(encoding="utf-8")
        self.assertNotIn(
            "env PGPASSWORD=",
            text,
            "PGPASSWORD must be passed in environment, never as an argument to env",
        )

    def test_accepted_revisions_match_current_head_and_upgrade_from(self) -> None:
        minimum, revisions = parse_accepted_file()
        self.assertTrue(minimum.startswith("v"), minimum)

        sources = [(str(p), p.read_text(encoding="utf-8")) for p in sorted(VERSIONS_DIR.glob("*.py"))]
        head = disposable_workflow.migration_head(sources)
        known_files = {p.name for p in VERSIONS_DIR.glob("*.py")}

        self.assertIn(head, revisions, f"current Alembic head {head} must be accepted for PG 18->19")
        for rev in revisions:
            self.assertTrue(
                any(name.startswith(rev) for name in known_files),
                f"accepted revision {rev!r} does not exist under {VERSIONS_DIR}",
            )

        upgrade_from = json.loads(UPGRADE_FROM_FILE.read_text(encoding="utf-8"))
        from_version = str(upgrade_from["version"])
        from_head = str(upgrade_from["alembic_head"])
        beta_num = _beta_number(from_version)
        # Installations older than beta.17 must upgrade to beta.17 first.
        if beta_num is None or beta_num >= 17:
            self.assertIn(
                from_head,
                revisions,
                f"release-upgrade-from.json head {from_head} ({from_version}) must be accepted",
            )


if __name__ == "__main__":
    unittest.main(verbosity=2)
