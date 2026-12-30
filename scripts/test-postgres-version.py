#!/usr/bin/env python3
"""Verify one PostgreSQL server version source for DEV/disposable stacks and production alignment."""

from __future__ import annotations

import os
import re
import runpy
import stat
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(ROOT / "scripts"))

import compose_stacks  # noqa: E402

# Historical records, archives and evidence that intentionally preserve past PostgreSQL versions.
EXCLUDED_PREFIXES: tuple[str, ...] = (
    "docs/archive/",
    "docs/security/",
    "docs/release/evidence/",
    "docs/performance/",
    "docs/decisions/",
)
EXCLUDED_FILES: frozenset[str] = frozenset(
    {
        "CHANGELOG.md",
        "docs/progress.md",
        "scripts/test-postgres-version.py",
    }
)
# Deliberately invented test values and intentional PG 18.7 converter/beta.17 references
# (path -> exact allowed matches).
EXCLUDED_TEST_VALUES: dict[str, frozenset[str]] = {
    "docs/operate/installation.md": frozenset({"florabase-postgres:18.7-alpine3.24-florabase.10"}),
    "postgres/Dockerfile": frozenset({"postgres:18.7-alpine3.25"}),
    "release/inputs.json": frozenset({"postgres:18.7-alpine3.25"}),
    "release/manifest.schema.json": frozenset({"postgres:18"}),
    "scripts/smoke-postgres-18-to-19.py": frozenset(
        {
            "florabase-postgres:18.7-alpine3.24-florabase.10",
            "/var/lib/postgresql/postgres/18/docker",
        }
    ),
    "scripts/test-beta-images.py": frozenset({"florabase-postgres:18.6-alpine-florabase.1"}),
}
# Files that must derive the DEV PostgreSQL image/major from compose.dev.yaml rather than hardcode.
DERIVED_CONSUMERS: frozenset[str] = frozenset(
    {
        "scripts/compose_stacks.py",
        "scripts/dev_golden.py",
        "scripts/perf/measure.py",
        "scripts/perf/test_measure.py",
        "scripts/smoke-workflow-cleanup.py",
        "scripts/test-stage-evidence.py",
        "backend/tests/integration/test_database.py",
    }
)

PROD_FROM_RE = re.compile(
    r"^FROM\s+docker\.io/library/postgres:(?P<tag>(?P<major>[1-9][0-9]*)(?:\.[0-9]+)*(?:-[A-Za-z0-9._-]+)?)"
    r"(?:@sha256:[a-f0-9]{64})?\s*$",
    re.MULTILINE,
)
PROD_PGDATA_RE = re.compile(
    r"^ENV\s+PGDATA=/var/lib/postgresql/postgres/(?P<major>[1-9][0-9]*)/docker\b",
    re.MULTILINE,
)
POSTGRES_IMAGE_RE = re.compile(
    r"(?<![A-Za-z0-9_@-])(?P<prefix>florabase-)?postgres:"
    r"(?P<tag>(?P<major>[1-9][0-9]?)(?:\.[0-9]+)*(?:-[A-Za-z0-9._-]+)?)"
    r"(?P<regex_dot>\\{1,2}\.)?(?![A-Za-z0-9._-])"
)
PGDATA_MAJOR_RE = re.compile(
    r"(?:/var/lib/postgresql(?:/postgres)?|\{PG_MOUNT\})/(?P<major>[1-9][0-9]?)/docker\b"
)
# Named tuples keep exception handlers valid on host Python 3.12 in CI under Ruff's Python 3.14 target.
READ_ERRORS = (UnicodeDecodeError, OSError)
VALIDATION_ERRORS = (OSError, ValueError)


def production_postgres_major(root: Path) -> tuple[int, str]:
    """Return (major, tag) from postgres/Dockerfile FROM and verify its PGDATA major matches."""
    dockerfile = root / "postgres/Dockerfile"
    text = dockerfile.read_text(encoding="utf-8")
    matches = list(PROD_FROM_RE.finditer(text))
    if len(matches) != 1:
        raise ValueError(f"expected one postgres FROM line in {dockerfile}, found {len(matches)}")
    prod_major = int(matches[0].group("major"))
    prod_tag = matches[0].group("tag")
    pgdata_matches = list(PROD_PGDATA_RE.finditer(text))
    if len(pgdata_matches) != 1:
        raise ValueError(f"expected one PGDATA major in {dockerfile}, found {len(pgdata_matches)}")
    pgdata_major = int(pgdata_matches[0].group("major"))
    if pgdata_major != prod_major:
        raise ValueError(f"{dockerfile} FROM major ({prod_major}) != PGDATA major ({pgdata_major})")
    return prod_major, prod_tag


def list_live_files(root: Path) -> list[str]:
    """List tracked and non-ignored untracked files under root."""
    if (root / ".git").exists():
        output = subprocess.check_output(
            ["git", "-C", str(root), "ls-files", "--cached", "--others", "--exclude-standard"],
            text=True,
        )
        return sorted(set(line for line in output.splitlines() if line))
    return sorted(
        path.relative_to(root).as_posix()
        for path in root.rglob("*")
        if path.is_file() and ".git" not in path.parts
    )


def is_excluded(relpath: str) -> bool:
    return relpath in EXCLUDED_FILES or relpath.startswith(EXCLUDED_PREFIXES)


def check_repository(root: Path) -> list[str]:
    """Return a list of PostgreSQL version consistency violations under root."""
    errors: list[str] = []
    dev_image = compose_stacks.dev_postgres_image(root)
    dev_tag = dev_image.removeprefix("postgres:").split("@", 1)[0]
    dev_major = compose_stacks.dev_postgres_major(root)

    try:
        prod_major, prod_tag = production_postgres_major(root)
    except VALIDATION_ERRORS as exc:
        errors.append(str(exc))
    else:
        if dev_major != prod_major:
            errors.append(
                f"PostgreSQL major mismatch: compose.dev.yaml uses {dev_image} (major {dev_major}) "
                f"but postgres/Dockerfile uses postgres:{prod_tag} (major {prod_major})"
            )

    for relpath in list_live_files(root):
        if is_excluded(relpath):
            continue
        path = root / relpath
        if not path.is_file():
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except READ_ERRORS:
            continue
        allowed_values = EXCLUDED_TEST_VALUES.get(relpath, frozenset())
        is_consumer = relpath in DERIVED_CONSUMERS

        for lineno, line in enumerate(text.splitlines(), 1):
            for match in POSTGRES_IMAGE_RE.finditer(line):
                full_token = f"{match.group('prefix') or ''}postgres:{match.group('tag')}"
                if full_token in allowed_values:
                    continue
                if is_consumer:
                    errors.append(
                        f"{relpath}:{lineno}: derived consumer must not hardcode {full_token!r}; "
                        f"derive from compose.dev.yaml"
                    )
                    continue
                major = int(match.group("major"))
                tag = match.group("tag")
                if match.group("prefix") or match.group("regex_dot"):
                    if major != dev_major:
                        errors.append(
                            f"{relpath}:{lineno}: {full_token!r} has major {major}, "
                            f"expected {dev_major} (from compose.dev.yaml)"
                        )
                elif tag != dev_tag:
                    errors.append(
                        f"{relpath}:{lineno}: {full_token!r} does not match "
                        f"compose.dev.yaml ({dev_image!r})"
                    )

            for match in PGDATA_MAJOR_RE.finditer(line):
                if match.group(0) in allowed_values:
                    continue
                if is_consumer:
                    errors.append(
                        f"{relpath}:{lineno}: derived consumer must not hardcode PGDATA "
                        f"{match.group(0)!r}; derive from compose.dev.yaml"
                    )
                    continue
                major = int(match.group("major"))
                if major != dev_major:
                    errors.append(
                        f"{relpath}:{lineno}: PGDATA {match.group(0)!r} has major {major}, "
                        f"expected {dev_major} (from compose.dev.yaml)"
                    )

    return errors


class PostgresVersionTests(unittest.TestCase):
    def test_beta17_scripts_are_readable_under_restrictive_umask(self) -> None:
        smoke = runpy.run_path(str(ROOT / "scripts/smoke-postgres-18-to-19.py"))
        with tempfile.TemporaryDirectory() as temporary:
            parent = Path(temporary)
            with tarfile.open(parent / "scripts.tar", "w") as archive:
                reader = tarfile.TarInfo("scripts/fixtures/golden/reader.sh")
                reader.mode = 0o700
                archive.addfile(reader)
                for name in ("scripts/golden_dataset.py", "scripts/fixtures/golden/data.json"):
                    member = tarfile.TarInfo(name)
                    member.mode = 0o600
                    archive.addfile(member)
                link = tarfile.TarInfo("scripts/parent")
                link.type = tarfile.SYMTYPE
                link.linkname = ".."
                archive.addfile(link)

            # Supply the archive locally so shallow checkouts need no release tags.
            with patch("subprocess.run", return_value=subprocess.CompletedProcess([], 0)):
                previous = os.umask(0o077)
                try:
                    scripts = smoke["beta17_scripts"](parent)
                finally:
                    os.umask(previous)

            self.assertEqual(stat.S_IMODE(parent.stat().st_mode), 0o700)
            for directory in (scripts, scripts / "fixtures", scripts / "fixtures/golden"):
                self.assertEqual(stat.S_IMODE(directory.stat().st_mode), 0o755)
            for path in (scripts / "golden_dataset.py", scripts / "fixtures/golden/data.json"):
                self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o644)
            self.assertTrue((scripts / "parent").is_symlink())
            self.assertEqual(stat.S_IMODE((parent / reader.name).stat().st_mode), 0o744)

    def test_repository_postgres_versions_are_consistent(self) -> None:
        errors = check_repository(ROOT)
        self.assertEqual(errors, [], "\n".join(errors))

    def test_dev_postgres_helpers_derive_from_compose_dev(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "compose.dev.yaml").write_text(
                "services:\n  db:\n    image: postgres:19.2-alpine3.25\n",
                encoding="utf-8",
            )
            self.assertEqual(compose_stacks.dev_postgres_image(root), "postgres:19.2-alpine3.25")
            self.assertEqual(compose_stacks.dev_postgres_major(root), 19)
            self.assertEqual(
                compose_stacks.dev_postgres_pgdata(root), "/var/lib/postgresql/19/docker"
            )
            rendered = compose_stacks.render_integration(root)
            self.assertIn("image: postgres:19.2-alpine3.25", rendered)

    def test_check_repository_detects_stray_version_major_mismatch_and_hardcoded_consumer(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "compose.dev.yaml").write_text(
                "services:\n  db:\n    image: postgres:18.7-alpine3.24\n",
                encoding="utf-8",
            )
            (root / "postgres").mkdir()
            (root / "postgres/Dockerfile").write_text(
                "FROM docker.io/library/postgres:18.7-alpine3.24@sha256:"
                + "a" * 64
                + "\nENV PGDATA=/var/lib/postgresql/postgres/18/docker\n",
                encoding="utf-8",
            )
            (root / "docs/archive").mkdir(parents=True)
            (root / "docs/archive/old.md").write_text("postgres:16.1-alpine\n", encoding="utf-8")
            (root / "CHANGELOG.md").write_text("postgres:17.0-alpine\n", encoding="utf-8")
            self.assertEqual(check_repository(root), [])

            # Stray version in a live file fails.
            (root / "docs/operate").mkdir(parents=True)
            stray = root / "docs/operate/guide.md"
            stray.write_text("docker run postgres:18.6-alpine\n", encoding="utf-8")
            errors = check_repository(root)
            self.assertTrue(any("docs/operate/guide.md:1" in err for err in errors), errors)
            stray.unlink()

            # Hardcoded version in a derived consumer fails even when it matches 18.7.
            (root / "scripts").mkdir()
            consumer = root / "scripts/dev_golden.py"
            consumer.write_text('PGDATA = f"{PG_MOUNT}/18/docker"\n', encoding="utf-8")
            errors = check_repository(root)
            self.assertTrue(any("scripts/dev_golden.py:1" in err for err in errors), errors)
            consumer.unlink()

            # DEV vs production major mismatch fails.
            (root / "postgres/Dockerfile").write_text(
                "FROM docker.io/library/postgres:19.0-alpine3.24@sha256:"
                + "a" * 64
                + "\nENV PGDATA=/var/lib/postgresql/postgres/19/docker\n",
                encoding="utf-8",
            )
            errors = check_repository(root)
            self.assertTrue(any("PostgreSQL major mismatch" in err for err in errors), errors)


if __name__ == "__main__":
    unittest.main(verbosity=2)
