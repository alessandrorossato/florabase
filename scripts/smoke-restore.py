#!/usr/bin/env python3
"""Run scripts/restore.sh for real on a disposable production-target stack, including failures."""

from __future__ import annotations

import argparse
import io
import json
import os
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import time
import uuid
from pathlib import Path

from smoke_lifecycle import SmokeLifecycle
from workflow_environment import Environment, Repository

ROOT = Path(__file__).resolve().parent.parent
PARTS = ("failures", "mismatch", "recovery")
DATABASE = "smoke_restore"
KEY = "objects/ab/" + "a" * 32
# Stands in for workflow_environment.py beside the copied restore.sh: only the disposable project.
SHIM = """import json, os, sys
command = json.loads(open({prefix!r}).read()) + sys.argv[sys.argv.index("--") + 1 :]
failing = os.environ.get("SMOKE_FAIL")
if failing and failing in " ".join(command):
    sys.exit("synthetic failure: " + failing)
os.execvp(command[0], command)
"""
SEED = """
import hashlib, sys
from sqlalchemy import delete, text
from sqlalchemy.orm import Session
from florabase.attachments.model import Attachment
from florabase.core.config import get_settings
from florabase.attachments.storage import AttachmentStorage
from florabase.db.session import get_engine
content, key = sys.argv[1].encode(), sys.argv[2]
path = AttachmentStorage.from_settings(get_settings()).root / key
path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
path.write_bytes(content)
with Session(get_engine()) as database:
    database.execute(delete(Attachment))
    database.add(Attachment(storage_key=key, original_filename=sys.argv[1] + ".png",
        media_type="image/png", byte_size=len(content),
        sha256=hashlib.sha256(content).hexdigest()))
    database.commit()
"""
STATE = """
from sqlalchemy import select
from sqlalchemy.orm import Session
from florabase.attachments.model import Attachment
from florabase.core.config import get_settings
from florabase.attachments.storage import AttachmentStorage
from florabase.db.session import get_engine
with Session(get_engine()) as database:
    row = database.scalars(select(Attachment)).one()
path = AttachmentStorage.from_settings(get_settings()).active_path(row.storage_key, row.byte_size)
print(row.original_filename + "|" + path.read_text())
"""


def require(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError("restore smoke: " + message)


class Smoke:
    def __init__(self, env: Environment, folder: Path) -> None:
        self.env = env
        self.folder = folder
        self.backups = folder / "backups"
        scripts = folder / "scripts"
        scripts.mkdir()
        for name in ("restore.sh", "backup.sh"):
            shutil.copy2(ROOT / "scripts" / name, scripts / name)
        prefix = folder / "command.json"
        prefix.write_text(json.dumps(env.command()))
        (scripts / "workflow_environment.py").write_text(SHIM.format(prefix=str(prefix)))

    def script(self, name: str, **variables: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [str(self.folder / "scripts" / name)],
            cwd=self.folder,
            env={**self.env.environment(), **variables},
            text=True,
            capture_output=True,
        )

    def restore(self, dump: Path, **variables: str) -> subprocess.CompletedProcess[str]:
        return self.script("restore.sh", **self.restore_variables(dump), **variables)

    @staticmethod
    def restore_variables(dump: Path) -> dict[str, str]:
        return {
            "FILE": str(dump),
            "ATTACHMENTS_FILE": str(dump.with_name(dump.stem + ".attachments.tar")),
            "CONFIRM_REPLACE": "yes",
            "CONFIRM_DATABASE": DATABASE,
        }

    def interrupt(self, dump: Path, step: str) -> int:
        """Restore, and press Ctrl-C when this step starts."""
        process = subprocess.Popen(
            [str(self.folder / "scripts/restore.sh")],
            cwd=self.folder,
            env={**self.env.environment(), **self.restore_variables(dump)},
            text=True,
            stdout=subprocess.PIPE,
            start_new_session=True,
        )
        pressed = False
        for line in process.stdout or ():
            if line.startswith(step):
                time.sleep(0.5)  # Let the step's first command start.
                os.killpg(process.pid, signal.SIGINT)
                pressed = True
        require(pressed, "restore never reached: " + step)
        return process.wait()

    def python(self, code: str, *arguments: str) -> str:
        output: str = self.env.compose(
            *("run", "--rm", "--no-deps", "-T", "backend", "python", "-c", code, *arguments),
            capture=True,
        )
        return output.strip()

    def seed(self, content: str) -> None:
        self.python(SEED, content, KEY)

    def state(self) -> str:
        return self.python(STATE)

    def databases(self) -> list[str]:
        sql = "SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY 1"
        output: str = self.env.compose(
            *("exec", "-T", "db", "psql", "-U", DATABASE, "-d", "template1", "-Atc", sql),
            capture=True,
        )
        return output.split()

    def backend_runs(self) -> bool:
        return bool(
            self.env.compose("ps", "--status", "running", "-q", "backend", capture=True).strip()
        )

    def safety_copies(self) -> list[Path]:
        return sorted(self.backups.glob("before-restore-*"))

    def unchanged(self, label: str, *, running: bool = True) -> None:
        require(self.state() == "current.png|current", label + " changed the current data")
        require(
            self.databases() == ["postgres", DATABASE],
            label + " left databases: " + str(self.databases()),
        )
        require(self.backend_runs() == running, label + " left the backend in the wrong state")
        print("PASS", label, flush=True)


def with_name(folder: Path, name: str, dump: bytes, media: bytes) -> Path:
    folder.mkdir()
    (folder / f"{name}.attachments.tar").write_bytes(media)
    path = folder / f"{name}.dump"
    path.write_bytes(dump)
    return path


def exercise(smoke: Smoke, part: str) -> None:
    env = smoke.env
    env.compose("up", "-d", "--wait", "db")
    env.compose("run", "--rm", "--no-deps", "backend", "alembic", "upgrade", "head")
    smoke.seed("backup")
    env.compose("up", "-d", "--no-deps", "backend")
    result = smoke.script("backup.sh")
    require(result.returncode == 0, "backup failed: " + result.stderr)
    good = next(smoke.backups.glob("*.dump"))
    dump = good.read_bytes()
    media = good.with_name(good.name.replace(".dump", ".attachments.tar")).read_bytes()
    smoke.seed("current")
    smoke.unchanged("fixture")

    if part == "failures":
        failures(smoke, good, media)
    elif part == "mismatch":
        mismatch(smoke, good, dump)
    else:
        recovery(smoke, good)


def unloadable_dump(env: Environment) -> bytes:
    """A readable dump whose data its own schema refuses, so only the load itself can fail."""
    env.compose("exec", "-T", "db", "createdb", "-U", DATABASE, "unloadable")
    env.compose(
        *("exec", "-T", "db", "psql", "-U", DATABASE, "-d", "unloadable", "-qc"),
        "CREATE FUNCTION allowed(integer) RETURNS boolean LANGUAGE sql AS 'SELECT true';"
        "CREATE TABLE refused (id integer CHECK (allowed(id))); INSERT INTO refused VALUES (1);"
        "CREATE OR REPLACE FUNCTION allowed(integer) RETURNS boolean LANGUAGE sql"
        " AS 'SELECT false';",
    )
    result = subprocess.run(
        env.command("exec", "-T", "db", "pg_dump", "-U", DATABASE, "-Fc", "unloadable"),
        env=env.environment(),
        check=True,
        capture_output=True,
    ).stdout
    env.compose("exec", "-T", "db", "dropdb", "-U", DATABASE, "unloadable")
    return result


def failures(smoke: Smoke, good: Path, media: bytes) -> None:
    env = smoke.env
    broken = with_name(smoke.folder / "broken", good.stem, unloadable_dump(env), media)
    result = smoke.restore(broken)
    require(result.returncode != 0, "an unloadable dump was accepted")
    require("violates check constraint" in result.stderr, "wrong failure: " + result.stderr)
    require("as they were before" in result.stderr, "no reassurance: " + result.stderr)
    require(not smoke.safety_copies(), "a failed load made a safety copy")
    smoke.unchanged("unloadable dump")

    for label, failing in (
        ("failed safety copy", "attachment_artifacts.py archive"),
        ("failed photo restore", "attachment_artifacts.py restore"),
    ):
        # The photo restore is also what puts photos back, so that failure must be reported.
        result = smoke.restore(good, SMOKE_FAIL=failing)
        require(result.returncode != 0, label + " was accepted")
        if failing.endswith("archive"):
            require(not smoke.safety_copies(), label + " left a partial copy")
            smoke.unchanged(label)
        else:
            require("The backend stays stopped" in result.stderr, result.stderr)
            require(not smoke.backend_runs(), "backend runs on uncertain data")
            require(smoke.state() == "current.png|current", label + " lost the current data")
            leftover = [name for name in smoke.databases() if "_restore_new_" in name]
            require(len(leftover) == 1, "expected one unfinished copy")
            env.compose("exec", "-T", "db", "dropdb", "-U", DATABASE, leftover[0])
            print("PASS", label, flush=True)


def mismatch(smoke: Smoke, good: Path, dump: bytes) -> None:
    env = smoke.env
    # Valid archive, wrong content: detected only after both replacements.
    wrong = io.BytesIO()
    with tarfile.open(fileobj=wrong, mode="w") as archive:
        member = tarfile.TarInfo(KEY)
        member.size = 6
        archive.addfile(member, io.BytesIO(b"wrong!"))
    mismatched = with_name(smoke.folder / "mismatched", good.stem, dump, wrong.getvalue())
    result = smoke.restore(mismatched)
    require(result.returncode != 0, "mismatched photos were accepted")
    require("SHA-256 does not match" in result.stderr, result.stderr)
    smoke.unchanged("mismatched photos")

    env.compose("stop", "backend")
    result = smoke.restore(mismatched)
    require(result.returncode != 0, "mismatched photos were accepted")
    smoke.unchanged("mismatched photos, backend already stopped", running=False)


def recovery(smoke: Smoke, good: Path) -> None:
    env = smoke.env
    require(smoke.interrupt(good, "Copying") != 0, "an interrupted restore reported success")
    require(not smoke.safety_copies(), "an interruption left a partial safety copy")
    smoke.unchanged("interruption before the replacement")

    require(smoke.interrupt(good, "Replacing") == 0, "restore stopped during the replacement")
    require(smoke.state() == "backup.png|backup", "restore did not replace the data")
    require(smoke.databases() == ["postgres", DATABASE], "restore left databases")
    require(smoke.backend_runs(), "restore did not start the backend")
    print("PASS restore", flush=True)

    copy = next(smoke.safety_copies()[-1].glob("*.dump"))
    require(copy.parent.stat().st_mode & 0o077 == 0, "the safety copy is open to other users")
    result = smoke.restore(copy)
    require(result.returncode == 0, "the safety copy did not restore: " + result.stderr)
    smoke.unchanged("restore of the safety copy")

    # A database already lost to an earlier failure needs the explicit opt-out.
    env.compose("exec", "-T", "db", "dropdb", "--force", "-U", DATABASE, DATABASE)
    result = smoke.restore(good)
    require(result.returncode != 0 and "SAFETY_COPY=no" in result.stderr, result.stderr)
    require(smoke.databases() == ["postgres"], "refusal left databases")
    result = smoke.restore(good, SAFETY_COPY="no")
    require(result.returncode == 0, "restore without a database failed: " + result.stderr)
    require(smoke.state() == "backup.png|backup", "restore without a database lost data")
    print("PASS missing database", flush=True)


def run_part(part: str) -> None:
    env = Environment(Repository(ROOT), "prod")
    env.project = "florabase-restore-smoke-" + uuid.uuid4().hex[:12]
    with tempfile.TemporaryDirectory(prefix="florabase-restore-smoke-") as temporary:
        folder = Path(temporary)
        env.env_source = folder / "smoke.env"
        password = uuid.uuid4().hex
        settings = {
            "POSTGRES_DB": DATABASE,
            "POSTGRES_USER": DATABASE,
            "POSTGRES_PASSWORD": password,
            "FLORABASE_DATABASE_URL": f"postgresql+psycopg://{DATABASE}:{password}@db:5432/{DATABASE}",
            "FLORABASE_CANONICAL_ORIGIN": "https://restore.example.invalid",
        }
        env.env_source.write_text("".join(f"{key}={value}\n" for key, value in settings.items()))
        os.environ.update(settings)
        with SmokeLifecycle(env):
            exercise(Smoke(env, folder), part)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--part", choices=PARTS)
    part = parser.parse_args().part
    if part:
        run_part(part)
        return
    # Each part has its own disposable stack, so they run side by side.
    running = [subprocess.Popen([sys.executable, __file__, "--part", name]) for name in PARTS]
    if any([process.wait() for process in running]):
        raise SystemExit("restore smoke failed")
    print("RESTORE_SMOKE_PASSED", flush=True)


if __name__ == "__main__":
    main()
