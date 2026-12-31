#!/usr/bin/env python3
"""Full lifecycle exercise on uniquely isolated Compose resources, including interrupted cutover."""

from __future__ import annotations

import json
import shutil
import socket
import sys
import tempfile
import time
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import showcase_plan
from compose_stacks import dev_postgres_image
from dev_golden import (
    CONVERSION_FILE,
    DevGolden,
    local_docker,
    parse_completion_record,
    read_conversion_file,
    recorded_snapshot_provenance,
    require,
)
from dev_golden_snapshot import ARTIFACTS, command, originals_identity, sha256
from smoke_lifecycle import SmokeLifecycle, operator_snapshot
from workflow_environment import Environment, Repository, WorkflowError, run
from workflow_resources import docker, full_capacity_exclusive

FIXTURE_OWNER = "smoke-owner"
FIXTURE_PASSWORD = "dev-golden-isolated-smoke-password"
ROTATED_PASSWORD = "dev-golden-rotated-fixture-password"


def ports() -> dict[str, int]:
    with socket.socket() as db, socket.socket() as backend, socket.socket() as frontend:
        sockets = {"db": db, "backend": backend, "frontend": frontend}
        for listener in sockets.values():
            listener.bind(("127.0.0.1", 0))
        return {name: int(listener.getsockname()[1]) for name, listener in sockets.items()}


class FixtureEnvironment(Environment):
    def __init__(self, repository: Repository, project: str, published: dict[str, int]) -> None:
        super().__init__(repository, "dev")
        self.project = project
        self.published = published
        self.env_source = Path("/dev/null")

    def environment(self) -> dict[str, str]:
        return super().environment() | {
            "POSTGRES_DB": "florabase",
            "POSTGRES_USER": "florabase",
            "POSTGRES_PASSWORD": FIXTURE_PASSWORD,
            "FLORABASE_DATABASE_URL": f"postgresql+psycopg://florabase:{FIXTURE_PASSWORD}@db:5432/florabase",
            "POSTGRES_PORT": str(self.published["db"]),
            "BACKEND_PORT": str(self.published["backend"]),
            "FRONTEND_PORT": str(self.published["frontend"]),
            "FLORABASE_CORS_ORIGINS": "[]",
            "FLORABASE_REFERENCES_SETUP": "off",
        }


class InterruptedDev(DevGolden):
    def media(self, action: str, *, token: str, **kwargs: Any) -> bytes:
        if action == "restore-media":
            raise KeyboardInterrupt("simulated interruption between PostgreSQL and media restores")
        return super().media(action, token=token, **kwargs)


def login(origin: str, password: str = FIXTURE_PASSWORD) -> str:
    request = Request(
        origin + "/api/v1/auth/login",
        data=json.dumps({"login_name": FIXTURE_OWNER, "password": password}).encode(),
        headers={"Origin": origin, "Content-Type": "application/json"},
    )
    with urlopen(request, timeout=10) as response:
        cookie: str | None = response.headers.get("Set-Cookie")
        if response.status != 200 or not cookie:
            raise AssertionError("DEV login failed")
        return cookie.split(";", 1)[0]


def rotate_fixture_password(target: DevGolden) -> None:
    command(
        [
            "docker",
            "exec",
            "-i",
            target.service("backend"),
            "python",
            "-c",
            "import sys; from sqlalchemy import update; from sqlalchemy.orm import Session; "
            "from florabase.auth.model import User; from florabase.auth.security import password_hasher; "
            "from florabase.db.session import get_engine; s=Session(get_engine()); "
            "s.execute(update(User).values(password_hash=password_hasher().hash(sys.stdin.read()))); "
            "s.commit()",
        ],
        data=ROTATED_PASSWORD.encode(),
    )


def require_session_revoked(origin: str, cookie: str) -> None:
    request = Request(origin + "/api/v1/auth/session", headers={"Cookie": cookie})
    try:
        with urlopen(request, timeout=10):
            raise AssertionError("archived session survived restoration")
    except HTTPError as error:
        require(error.code == 401, f"expected revoked session, received {error.code}")


CONVERSION_DIRECTORY = "/var/lib/postgresql/upgrade-18-to-19"
CONVERSION_PATH = f"{CONVERSION_DIRECTORY}/completed.env"


def convert_fixture(env: FixtureEnvironment, root: Path) -> None:
    # Bootstrap the actual schema on PG18, then run the same converter as DEV.
    compose = env.source / "compose.dev.yaml"
    original = compose.read_text()
    inputs = json.loads((env.source / "release" / "inputs.json").read_text())
    pg18 = inputs["postgresql"]["converter"]["reference"].removeprefix("docker.io/library/")
    compose.write_text(original.replace(dev_postgres_image(env.source), pg18))
    env.upgrade_state()
    env.compose("down")
    compose.write_text(original)
    env_file = root / "fixture.env"
    env_file.write_text(
        "".join(
            f"{key}={env.environment()[key]}\n"
            for key in ("POSTGRES_DB", "POSTGRES_USER", "POSTGRES_PASSWORD")
        )
    )
    command(
        [
            sys.executable,
            str(Path.cwd() / "scripts" / "dev-postgres-upgrade.py"),
            "--disposable-project",
            env.project,
            "--env-file",
            str(env_file),
            "--backup-dir",
            str(root / "upgrade-backups"),
        ]
    )
    env.up()
    print("PASS disposable PG18 to PG19 conversion", flush=True)


def write_completion_record(target: DevGolden, payload: bytes) -> None:
    command(
        [
            "docker",
            "exec",
            "-i",
            "-u",
            "postgres",
            target.service("db"),
            "sh",
            "-ec",
            f"mkdir -p {CONVERSION_DIRECTORY} && chmod 700 {CONVERSION_DIRECTORY} && "
            f"umask 077 && cat > {CONVERSION_PATH} && chmod 600 {CONVERSION_PATH}",
        ],
        data=payload,
    )


def remove_completion_record(target: DevGolden) -> None:
    command(
        [
            "docker",
            "exec",
            "-u",
            "postgres",
            target.service("db"),
            "rm",
            "-f",
            CONVERSION_PATH,
        ]
    )


def admin_sql(target: DevGolden, statement: str) -> None:
    target.database(
        target.service("db"),
        "psql",
        "-X",
        "-d",
        "postgres",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        statement,
    )


def set_converted_setting(target: DevGolden, origin: str | None) -> None:
    if origin is None:
        admin_sql(target, "ALTER DATABASE florabase RESET florabase.converted_from")
    else:
        admin_sql(
            target,
            f"ALTER DATABASE florabase SET florabase.converted_from = '{origin}'",
        )


def expect_require_current_refused(target: DevGolden, label: str, expected_fragment: str) -> None:
    try:
        target.require_current()
    except WorkflowError as error:
        require(
            expected_fragment in str(error),
            f"{label} refused with unexpected error: {error}",
        )
    else:
        raise AssertionError(f"{label} was accepted")


def fixture_source(repository: Repository, source: Path) -> None:
    for name in (
        ".gitignore",
        "compose.dev.yaml",
    ):
        shutil.copy2(repository.source / name, source / name)
    (source / "release").mkdir()
    shutil.copy2(repository.source / "release" / "inputs.json", source / "release" / "inputs.json")
    for name in ("backend", "frontend", "scripts"):
        shutil.copytree(
            repository.source / name,
            source / name,
            ignore=shutil.ignore_patterns(
                "__pycache__",
                "*.pyc",
                ".env",
                ".venv",
                ".source-cache",
                ".coverage",
                ".mypy_cache",
                ".pytest_cache",
                ".ruff_cache",
                "node_modules",
                "dist",
                "coverage",
                "*.tsbuildinfo",
            ),
        )
    run(["git", "-C", str(source), "init", "--initial-branch=main"], capture=True)
    run(["git", "-C", str(source), "add", "."], capture=True)
    commit(source, "Fixture main")


def commit(source: Path, message: str) -> None:
    run(
        [
            "git",
            "-C",
            str(source),
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture",
            "commit",
            "-am",
            message,
        ],
        capture=True,
    )


def bootstrap(target: DevGolden) -> None:
    target.validate()
    command(
        [
            "docker",
            "exec",
            "-i",
            target.service("backend"),
            "python",
            "-c",
            "import json,sys; from sqlalchemy.orm import Session; "
            "from florabase.auth.service import bootstrap_owner; "
            "from florabase.db.session import get_engine; "
            "s=Session(get_engine()); bootstrap_owner(s, *json.load(sys.stdin)); s.commit()",
        ],
        data=json.dumps([FIXTURE_OWNER, FIXTURE_PASSWORD]).encode(),
    )


def fixture_shell(target: DevGolden, script: str) -> bytes:
    return command(["docker", "exec", "-u", "postgres", target.service("db"), "sh", "-ec", script])


def check_layout(target: DevGolden) -> None:
    for path in ("18/docker", "upgrade-18-to-19", "19/docker.partial", "19/docker.superseded"):
        item = f"/var/lib/postgresql/{path}"
        # The official image creates the parent of PGDATA as root.
        command(["docker", "exec", "-u", "0", target.service("db"), "mkdir", "-p", item])
        expect_require_current_refused(target, path, "incomplete or untrusted")
        command(["docker", "exec", "-u", "0", target.service("db"), "rmdir", item])
    command(["docker", "exec", "-u", "0", target.service("db"), "rmdir", "/var/lib/postgresql/18"])
    require(target.require_current() is None, "pristine classification failed")
    print("PASS residual and incomplete layouts refused", flush=True)


def check_conversion_artifacts(target: DevGolden, raw: bytes) -> None:
    record = parse_completion_record(raw)
    name = record["DUMP_FILE"]
    dump = f"{CONVERSION_DIRECTORY}/{name}"
    saved = f"{dump}.saved"
    fixture_shell(target, f"mv {dump} {saved}")
    expect_require_current_refused(target, "missing dump", "dump is missing")
    fixture_shell(target, f"umask 077; printf invalid > {dump}")
    expect_require_current_refused(target, "corrupt dump", "dump is missing")
    fixture_shell(target, f"pg_dump -U florabase -Fc -f {dump} florabase; chmod 600 {dump}")
    expect_require_current_refused(target, "substituted PG19 dump", "dump differs")
    fixture_shell(target, f"mv {saved} {dump}")
    suffix = f"-{record['NEW_SYSTEM_ID']}.dump"
    alternate = dump.replace(".dump", suffix)
    fixture_shell(target, f"cp -p {dump} {alternate}")
    write_completion_record(target, raw.replace(b".dump", suffix.encode()))
    require(
        target.require_current() == f"18:{record['OLD_SYSTEM_ID']}", "collision filename refused"
    )
    fixture_shell(target, f"rm {alternate}")
    write_completion_record(target, raw.replace(record["OLD_CHECKPOINT"].encode(), b"0/1"))
    expect_require_current_refused(target, "stale checkpoint", "checkpoint differs")
    write_completion_record(target, raw.replace(record["OLD_SYSTEM_ID"].encode(), b"123"))
    expect_require_current_refused(target, "wrong source", "checkpoint differs")
    write_completion_record(target, raw)
    fixture_shell(target, f"touch {CONVERSION_DIRECTORY}/in-progress.dump.partial")
    expect_require_current_refused(target, "partial dump", "incomplete or untrusted")
    fixture_shell(target, f"rm {CONVERSION_DIRECTORY}/in-progress.dump.partial")
    print("PASS dump names, source identity, checkpoint and dump controls", flush=True)


def interrupt_after(target: DevGolden, point: str, action: Callable[[], None]) -> None:
    database = target.database

    def stop(container: str, program: str, *args: str, **kwargs: Any) -> bytes:
        result = database(container, program, *args, **kwargs)
        if program == point:
            raise KeyboardInterrupt
        return result

    with patch.object(target, "database", stop):
        try:
            action()
        except KeyboardInterrupt:
            require(json.loads(target.pending.read_text())["phase"] == "replace", "missing journal")
            print(f"PASS interruption after {point}", flush=True)
        else:
            raise AssertionError(f"interruption after {point} did not trigger")


def check_recovery_refusals(target: DevGolden, backup: Path) -> None:
    manifest = backup.parent / "before.json"
    original = manifest.read_bytes()
    record = json.loads(original)
    metadata = backup / CONVERSION_FILE
    saved = metadata.read_bytes()
    journal = target.pending.read_bytes()

    def refuse(label: str) -> None:
        with patch.object(target, "restore", side_effect=AssertionError("unexpected replacement")):
            try:
                target.recover()
            except WorkflowError:
                require(
                    target.pending.read_bytes() == journal, "refusal changed the pending journal"
                )
                print(f"PASS recovery refused {label}", flush=True)
            else:
                raise AssertionError(f"recovery accepted {label}")

    manifest.write_text(json.dumps({**record, "conversion": None}))
    refuse("contradictory manifest")
    manifest.write_bytes(original)
    metadata.write_bytes(saved + b" ")
    refuse("changed conversion checksum")
    metadata.write_bytes(saved)
    ledger = backup / ARTIFACTS[2]
    data = ledger.read_bytes()
    ledger.write_bytes(data + b" ")
    refuse("changed ledger")
    ledger.write_bytes(data)


def check_originals(target: DevGolden, backup: Path, root: Path) -> None:
    restored = root / "restored"
    restored.mkdir(exist_ok=True)
    archive = restored / ARTIFACTS[1]
    archive.unlink(missing_ok=True)
    target.media("archive", token=uuid.uuid4().hex, destination=archive)
    originals = originals_identity(backup)
    require(
        len(originals) == len(showcase_plan.load_photos())
        and originals_identity(restored) == originals,
        "restored original paths or hashes differ",
    )
    print(f"PASS {len(originals)} original paths and SHA-256 values", flush=True)


def smoke() -> None:
    repo = Repository(Path.cwd())
    before = operator_snapshot(repo)
    project = f"florabase-dev-golden-smoke-{uuid.uuid4().hex[:12]}"
    published = ports()
    with tempfile.TemporaryDirectory(prefix="florabase-dev-golden-smoke-") as temp:
        source = Path(temp) / "source"
        source.mkdir()
        fixture_source(repo, source)
        env = FixtureEnvironment(Repository(source), project, published)
        pending = Path(temp) / "evidence" / "pending.json"
        target = DevGolden(env, pending, ports=published)
        with SmokeLifecycle(env):
            started = time.monotonic()
            env.upgrade_state()
            env.up()
            print(f"Disposable DEV startup: {time.monotonic() - started:.1f}s", flush=True)
            bootstrap(target)
            check_layout(target)
            old_cookie = login(target.origin)
            target.status()
            target.status()

            foreign = docker(
                "run",
                "-d",
                "--network",
                "none",
                "--label",
                f"com.docker.compose.project={project}-foreign",
                "--mount",
                f"type=volume,source={target.volume('attachment_data')},target=/foreign,readonly",
                target.images["backend"],
                "sleep",
                "infinity",
            )
            try:
                try:
                    target.validate()
                except WorkflowError as error:
                    require("Foreign container uses DEV volume" in str(error), str(error))
                else:
                    raise AssertionError("foreign volume consumer accepted")
            finally:
                docker("rm", "--force", foreign)
            target.change("init")
            (initial_backup,) = list(pending.parent.glob("*/before.json"))
            login(target.origin)
            require(
                target.verify() == target.verify() == 0,
                "repeat verify changed the baseline",
            )

            database = target.service("db")
            target.scalar(
                database,
                "UPDATE plants SET label='Golden edited in DEV' WHERE id=(SELECT min(id::text)::uuid FROM plants)",
            )
            edited = "SELECT count(*) FROM plants WHERE label='Golden edited in DEV'"
            require(target.scalar(database, edited) == "1", "fixture edit missing")
            try:
                target.change("init")
            except WorkflowError as error:
                require("collection is occupied" in str(error), str(error))
            else:
                raise AssertionError("occupied DEV was initialized")
            require(
                target.scalar(database, edited) == "1",
                "refused init changed the collection",
            )

            interrupted = InterruptedDev(env, pending, ports=published)
            try:
                interrupted.change("reset")
            except KeyboardInterrupt:
                require(
                    json.loads(pending.read_text())["phase"] == "replace",
                    "recovery phase missing",
                )
            else:
                raise AssertionError("failure was not injected")
            target.recover()
            require(target.scalar(database, edited) == "1", "recovery lost pre-reset edit")
            login(target.origin)

            target.change("reset")
            require(
                target.scalar(database, edited) == "0",
                "reset retained modified collection",
            )
            login(target.origin)
            require(target.verify() == 0, "reset failed baseline verification")
            target.scalar(
                database,
                "UPDATE plants SET label='Golden edited in DEV' WHERE id=(SELECT min(id::text)::uuid FROM plants)",
            )
            env.stop_dev()
            env.compose("start", "--wait", "--wait-timeout", "180", "db", "backend", "frontend")
            require(target.scalar(database, edited) == "1", "restart lost edits")
            (source / "main-update-marker").write_text("main update\n")
            run(["git", "-C", str(source), "add", "main-update-marker"])
            commit(source, "Simulated main update")
            env.up()
            target.validate()
            require(
                target.scalar(target.service("db"), edited) == "1",
                "main update reseeded DEV",
            )
            require(target.verify() == 3, "operator edit should differ from baseline")
            rotate_fixture_password(target)
            target.restore_backup(initial_backup.parent.name)
            require(
                target.scalar(target.service("db"), "SELECT count(*) FROM plants") == "0",
                "archived pair did not restore the pre-Golden collection",
            )
            require(
                not target.media("read-ledger", token=uuid.uuid4().hex),
                "pre-Golden restore retained a ledger",
            )
            # A backup written before provenance tracking remains usable on a pristine cluster.
            legacy_pristine_id = uuid.uuid4().hex
            legacy_pristine = pending.parent / legacy_pristine_id
            shutil.copytree(initial_backup.parent, legacy_pristine)
            legacy_manifest_path = legacy_pristine / "before.json"
            legacy_manifest = json.loads(legacy_manifest_path.read_text())
            legacy_manifest["token"] = legacy_pristine_id
            legacy_manifest.pop("conversion")
            legacy_manifest.pop("conversion_sha256")
            legacy_manifest_path.write_text(json.dumps(legacy_manifest))
            (legacy_pristine / "before" / CONVERSION_FILE).unlink()
            target.restore_backup(legacy_pristine_id)
            require(target.require_current() is None, "legacy restore changed pristine provenance")
            shutil.rmtree(legacy_pristine)
            require_session_revoked(target.origin, old_cookie)
            login(target.origin, ROTATED_PASSWORD)

            print("PASS pristine lifecycle and legacy restore", flush=True)

        project = f"florabase-dev-golden-smoke-{uuid.uuid4().hex[:12]}"
        env = FixtureEnvironment(Repository(source), project, published)
        pending = Path(temp) / "converted" / "pending.json"
        target = DevGolden(env, pending, ports=published)
        with SmokeLifecycle(env):
            convert_fixture(env, Path(temp))
            bootstrap(target)
            database = target.service("db")
            system_id = target.system_id(database)
            valid_record = fixture_shell(target, f"cat {CONVERSION_PATH}")
            origin = "18:" + parse_completion_record(valid_record)["OLD_SYSTEM_ID"]
            require(target.require_current() == origin, "converted DEV provenance was not accepted")
            check_conversion_artifacts(target, valid_record)
            set_converted_setting(target, "18:0123")
            expect_require_current_refused(
                target, "malformed provenance setting", "provenance setting must be"
            )
            set_converted_setting(target, origin)

            admin_sql(target, "ALTER DATABASE florabase SET work_mem = '4MB'")
            expect_require_current_refused(
                target, "extra database setting", "unexpected or ambiguous"
            )
            admin_sql(target, "ALTER DATABASE florabase RESET work_mem")

            admin_sql(
                target,
                "ALTER ROLE florabase SET florabase.converted_from = '18:123456789'",
            )
            expect_require_current_refused(target, "role override", "role-level")
            admin_sql(target, "ALTER ROLE florabase RESET florabase.converted_from")

            write_completion_record(
                target,
                valid_record.replace(b"OLD_MAJOR=18", b"OLD_MAJOR=17"),
            )
            expect_require_current_refused(
                target, "malformed conversion record", "conversion record is malformed"
            )
            write_completion_record(target, valid_record)
            command(
                [
                    "docker",
                    "exec",
                    "-u",
                    "postgres",
                    target.service("db"),
                    "chmod",
                    "644",
                    CONVERSION_PATH,
                ]
            )
            expect_require_current_refused(
                target,
                "untrusted conversion record permissions",
                "incomplete or untrusted",
            )
            write_completion_record(target, valid_record)

            set_converted_setting(target, None)
            expect_require_current_refused(
                target,
                "converted cluster without database provenance setting",
                "requires matching DEV database provenance",
            )
            set_converted_setting(target, origin)

            write_completion_record(target, valid_record.replace(system_id.encode(), b"123"))
            expect_require_current_refused(target, "wrong cluster record", "another cluster")
            remove_completion_record(target)
            expect_require_current_refused(
                target, "missing conversion record", "incomplete or untrusted"
            )
            set_converted_setting(target, None)
            expect_require_current_refused(
                target, "both signals missing", "incomplete or untrusted"
            )
            set_converted_setting(target, origin)
            write_completion_record(target, valid_record)
            require(
                target.require_current() == origin,
                "valid converted DEV fixture was not restored",
            )

            previous_backups = {item.parent.name for item in pending.parent.glob("*/before.json")}
            photos = Path(temp) / "photos"
            photos.mkdir()
            for index, photo in enumerate(showcase_plan.load_photos()):
                jpeg = command(
                    [
                        "docker",
                        "exec",
                        target.service("backend"),
                        "python",
                        "-c",
                        "from PIL import Image; import sys; "
                        f"Image.new('RGB',(240,180),({index},42,110)).save(sys.stdout.buffer,'JPEG')",
                    ]
                )
                (photos / f"{photo['id']}.jpg").write_bytes(jpeg)
            target.change("init", photos=photos)
            require(
                target.require_current() == origin,
                "converted DEV initialization lost conversion provenance",
            )
            created_backups = {
                item.parent.name for item in pending.parent.glob("*/before.json")
            } - previous_backups
            require(len(created_backups) == 1, "converted init did not create one backup")
            converted_backup_id = created_backups.pop()
            converted_backup = pending.parent / converted_backup_id / "before"
            saved_origin = read_conversion_file(converted_backup / CONVERSION_FILE)
            recorded = json.loads((converted_backup.parent / "before.json").read_text())
            manifest_origin, legacy = recorded_snapshot_provenance(converted_backup, recorded)
            require(
                saved_origin == manifest_origin == origin and not legacy,
                "converted backup did not bind verified provenance",
            )

            # Isolate compatibility from the different physical identities of the two fixtures.
            for legacy in (False, True):
                archive = pending.parent / uuid.uuid4().hex
                shutil.copytree(converted_backup.parent, archive)
                manifest = {**recorded, "token": archive.name, "conversion": None}
                metadata = archive / "before" / CONVERSION_FILE
                if legacy:
                    metadata.unlink()
                    manifest.pop("conversion")
                    manifest.pop("conversion_sha256")
                else:
                    metadata.write_text('{"version":1,"converted_from":null}')
                    manifest["conversion_sha256"] = sha256(metadata)
                (archive / "before.json").write_text(json.dumps(manifest))
                try:
                    target.restore_backup(archive.name)
                except WorkflowError as error:
                    require(
                        "predates conversion" in str(error)
                        if legacy
                        else "conversion provenance differs" in str(error),
                        "unexpected archive refusal",
                    )
                else:
                    raise AssertionError("pristine archive accepted on converted cluster")
            print("PASS converted init, pristine and legacy archive refusals", flush=True)
            target.scalar(
                database,
                "UPDATE plants SET label='Converted edited in DEV' "
                "WHERE id=(SELECT min(id::text)::uuid FROM plants)",
            )
            converted_edit = "SELECT count(*) FROM plants WHERE label='Converted edited in DEV'"
            require(target.scalar(database, converted_edit) == "1", "converted edit missing")
            interrupt_after(target, "dropdb", lambda: target.change("reset"))
            converted_reset_backup_id = json.loads(pending.read_text())["token"]
            backup = pending.parent / converted_reset_backup_id / "before"
            check_recovery_refusals(target, backup)
            interrupt_after(target, "createdb", target.recover)
            interrupt_after(target, "pg_restore", target.recover)
            target.recover()
            login(target.origin)
            check_originals(target, backup, Path(temp))
            require(target.verify() == 3, "recovery did not preserve the edited baseline")
            target.change("reset")
            require(
                target.verify() == 0 and target.require_current() == origin,
                "converted reset failed verification",
            )
            login(target.origin)
            target.restore_backup(converted_reset_backup_id)
            require(
                target.scalar(database, converted_edit) == "1",
                "converted recovery lost pre-reset edit",
            )
            require(
                target.require_current() == origin,
                "converted recovery lost conversion provenance",
            )

            target.scalar(
                database,
                "UPDATE plants SET label='Changed after recovery' "
                "WHERE id=(SELECT min(id::text)::uuid FROM plants)",
            )
            rotate_fixture_password(target)
            target.restore_backup(converted_reset_backup_id)
            login(target.origin, ROTATED_PASSWORD)
            check_originals(target, backup, Path(temp))
            require(
                target.scalar(database, converted_edit) == "1"
                and target.scalar(
                    database,
                    "SELECT count(*) FROM plants WHERE label='Changed after recovery'",
                )
                == "0",
                "converted archived restore did not restore the verified collection",
            )
            require(
                target.require_current() == origin,
                "converted archived restore lost conversion provenance",
            )
            require(
                target.scalar(
                    database,
                    "SELECT COALESCE(current_setting('florabase.converted_from', true), '')",
                )
                == origin,
                "converted provenance is not effective in a fresh connection",
            )
            print("PASS converted recovery, reset, archived restore and rotated login", flush=True)
            require(operator_snapshot(repo) == before, "persistent environments changed")
    require(operator_snapshot(repo) == before, "cleanup changed persistent environments")
    print("DEV_GOLDEN_SMOKE_PASSED")


if __name__ == "__main__":
    local_docker()
    with full_capacity_exclusive("disposable DEV Golden lifecycle smoke"):
        smoke()
