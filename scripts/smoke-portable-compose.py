#!/usr/bin/env python3
"""Exercise the deployable compose.yaml on fresh, isolated bind-mounted stacks."""

from __future__ import annotations

import argparse
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
from contextlib import ExitStack, suppress
from http.client import HTTPMessage
from pathlib import Path

from smoke_beta_runtime_client import Client, png, response_object
from workflow_resources import Disposable

ORIGIN = "https://portable.example.invalid"
OWNER = "portable-owner"
ARTIFACTS = ("python", "/app/scripts/attachment_artifacts.py")
REVISION_SQL = "SELECT version_num FROM alembic_version"
SERVICES = ("db", "backend", "frontend")
CONTAINER_NAMES = {
    "db": "florabase-db",
    "backend": "florabase-backend",
    "frontend": "florabase-frontend",
}
SERVICE_UIDS = {"db": b"70", "backend": b"10001", "frontend": b"101"}
LATEST_IMAGES = {
    "db": "ghcr.io/alessandrorossato/florabase-postgres:latest",
    "backend": "ghcr.io/alessandrorossato/florabase-backend:latest",
    "frontend": "ghcr.io/alessandrorossato/florabase-frontend:latest",
}
MARKER = "/bind/data/state/installation.env"
UPGRADE_FAILED = "/bind/data/state/upgrade-failed.env"
FOLDER_SETUP = (
    "mkdir -p /bind/data/postgres /bind/data/media /bind/data/state /bind/backup/pre-upgrade && "
    "chmod a+rx /bind/data && chmod a+x /bind/backup && "
    "chown 70:70 /bind/data/postgres && chmod 0700 /bind/data/postgres && "
    "chown 10001:10001 /bind/data/media /bind/data/state /bind/backup/pre-upgrade && "
    "chmod 0700 /bind/data/media /bind/backup/pre-upgrade && chmod 0755 /bind/data/state"
)
SMOKE_REVISION_1 = "29991230_9998"
SMOKE_REVISION = "29991231_9999"
SMOKE_MIGRATION_1 = '''"""Smoke-only first upgrade step; must roll back when step 2 fails."""

from alembic import op

revision = "{revision}"
down_revision = "{head}"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE TABLE smoke_upgrade_step1 (id integer)")


def downgrade() -> None:
    op.execute("DROP TABLE smoke_upgrade_step1")
'''
SMOKE_MIGRATION = '''"""Smoke-only second upgrade step; fails while the sentinel table exists."""

from alembic import op

revision = "{revision}"
down_revision = "{parent}"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE TABLE smoke_upgrade (id integer)")


def downgrade() -> None:
    op.execute("DROP TABLE smoke_upgrade")
'''
# Published v0.1.0-beta.18 images by exact digest (docs/release/evidence/beta-18-publication.md).
BETA18_REVISION = "20261224_0066"
BETA18_IMAGES = {
    "db": (
        "ghcr.io/alessandrorossato/florabase-postgres"
        "@sha256:eb10d824ea196683c17b6c6771d1a270ca57183d2ec8d905c41f01515a8a1b1f"
    ),
    "backend": (
        "ghcr.io/alessandrorossato/florabase-backend"
        "@sha256:ec47141a191e713aada064850cfa54915d83f4405d4876e79eb40aaf96c4ae87"
    ),
    "frontend": (
        "ghcr.io/alessandrorossato/florabase-frontend"
        "@sha256:2fa7e2aa3a3ee68d207cbeed6bb9b26d1b402a3e6d769b1933fbe7da885239b2"
    ),
}


def require(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def run(
    command: list[str], env: dict[str, str] | None = None, data: bytes | None = None
) -> subprocess.CompletedProcess[bytes]:
    with subprocess.Popen(
        command,
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        start_new_session=True,
    ) as process:
        try:
            stdout, stderr = process.communicate(data, timeout=300)
        except BaseException:
            with suppress(ProcessLookupError):
                os.killpg(process.pid, signal.SIGKILL)
            process.communicate()
            raise
    return subprocess.CompletedProcess(command, process.returncode, stdout, stderr)


class Stack:
    def __init__(
        self,
        root: Path,
        compose: Path,
        prefix: str,
        images: dict[str, str],
    ) -> None:
        self.root = root
        self.compose_file = compose
        self.override_file = root / "smoke-override.yaml"
        self.images = dict(images)
        self.helper_image = images["backend"]
        self.project = f"{prefix}-{root.name}"
        root.mkdir(mode=0o700)
        for directory in ("data", "backup"):
            (root / directory).mkdir(mode=0o700)
        self.data_dir = root / "data"
        self.backup_dir = root / "backup"
        self.db_password = secrets.token_hex(24) + "@:%"
        self.origin = ORIGIN
        self.tz = "Europe/Rome"
        self.owner_login: str | None = None
        self.owner_password: str | None = None
        self.env = {
            key: value
            for key, value in os.environ.items()
            if not key.startswith(("COMPOSE_", "FLORABASE_"))
        }

    def write_override(self) -> None:
        backend_env = [
            f"TZ={self.tz}",
            f"FLORABASE_DB_PASSWORD={self.db_password}",
            f"FLORABASE_CANONICAL_ORIGIN={self.origin}",
        ]
        if self.owner_login is not None:
            backend_env.append(f"FLORABASE_OWNER_LOGIN={self.owner_login}")
        if self.owner_password is not None:
            backend_env.append(f"FLORABASE_OWNER_PASSWORD={self.owner_password}")
        db_env = [f"TZ={self.tz}", f"FLORABASE_DB_PASSWORD={self.db_password}"]
        frontend_env = [f"TZ={self.tz}"]
        lines = [
            "services:",
            "  db:",
            f"    image: {json.dumps(self.images['db'])}",
            "    container_name: !reset null",
            "    environment: !override",
            *(f"      - {json.dumps(item)}" for item in db_env),
            "    volumes: !override",
            f"      - {json.dumps(f'{self.data_dir}:/var/lib/postgresql')}",
            "  backend:",
            f"    image: {json.dumps(self.images['backend'])}",
            "    container_name: !reset null",
            "    environment: !override",
            *(f"      - {json.dumps(item)}" for item in backend_env),
            "    volumes: !override",
            f"      - {json.dumps(f'{self.data_dir}:/var/lib/florabase/data')}",
            f"      - {json.dumps(f'{self.backup_dir}:/var/lib/florabase/backup')}",
            "  frontend:",
            f"    image: {json.dumps(self.images['frontend'])}",
            "    container_name: !reset null",
            "    environment: !override",
            *(f"      - {json.dumps(item)}" for item in frontend_env),
            "    ports: !override",
            '      - "127.0.0.1:0:8080"',
            "",
        ]
        self.override_file.write_text("\n".join(lines))

    def setup_folders(self) -> None:
        self.owner(FOLDER_SETUP)

    def command(self, *, with_override: bool = True) -> list[str]:
        cmd = [
            "docker",
            "compose",
            "--env-file",
            "/dev/null",
            "--project-name",
            self.project,
            "--file",
            str(self.compose_file),
        ]
        if with_override:
            self.write_override()
            cmd.extend(["--file", str(self.override_file)])
        return cmd

    def owner(self, command: str) -> None:
        """Run a root shell over the stack's folders, standing in for the operator's host."""
        result = run(
            [
                "docker",
                "run",
                "--rm",
                "--label",
                f"com.docker.compose.project={self.project}",
                "--network",
                "none",
                "--user",
                "0",
                "--entrypoint",
                "sh",
                "--mount",
                f"type=bind,src={self.root},dst=/bind",
                self.helper_image,
                "-ec",
                command,
            ],
        )
        require(result.returncode == 0, f"{self.project}: host folder operation failed")

    def compose(
        self,
        *args: str,
        data: bytes | None = None,
        failure: str | None = None,
        check: str | None = None,
        secret: bytes | None = None,
        with_override: bool = True,
    ) -> bytes:
        result = run([*self.command(with_override=with_override), *args], env=self.env, data=data)
        operation = f"{self.project}: {check or 'compose ' + args[0]}"
        if secret is not None:
            require(
                secret not in result.stdout and secret not in result.stderr,
                f"{operation}: password in output",
            )
        if failure is not None:
            require(
                0 < result.returncode < 125 and failure.encode() in result.stderr,
                f"{operation}: expected refusal containing {failure!r} (exit {result.returncode})",
            )
        else:
            # Do not echo command arguments or output, which can carry credentials or dump bytes.
            require(result.returncode == 0, f"{operation} failed (exit {result.returncode})")
        return result.stdout

    def deploy(self) -> None:
        """The whole operator procedure: one docker compose up -d."""
        self.compose("up", "-d", "--wait", "--wait-timeout", "180", check="docker compose up -d")

    def refuse(self, service: str, message: str, operation: str) -> None:
        result = run([*self.command(), "up", "-d", "--wait", "--wait-timeout", "180"], env=self.env)
        require(result.returncode != 0, f"{self.project}: {operation} was not refused")
        logs = self.compose("logs", "--no-color", service)
        if message.encode() not in logs:
            state = self.compose("ps", "--all", "--format", "{{.Service}} {{.State}} {{.Status}}")
            sys.stderr.buffer.write((result.stderr or b"")[-4000:] + state + logs[-4000:])
        require(message.encode() in logs, f"{self.project}: {operation}: expected {message!r}")
        self.compose("stop")

    def backend(
        self,
        *args: str,
        data: bytes | None = None,
        failure: str | None = None,
        check: str | None = None,
        secret: bytes | None = None,
    ) -> bytes:
        return self.compose(
            "run",
            "--rm",
            "--no-deps",
            "-T",
            "backend",
            *args,
            data=data,
            failure=failure,
            check=check,
            secret=secret,
        )

    def sql(self, statement: str) -> bytes:
        return self.compose(
            "exec",
            "-T",
            "db",
            "sh",
            "-ec",
            'export PGPASSWORD="$FLORABASE_DB_PASSWORD"; exec psql -XAt -v ON_ERROR_STOP=1 '
            '-U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"',
            "sh",
            statement,
            check="PostgreSQL query",
        ).strip()

    def client(self) -> Client:
        address = self.compose("port", "frontend", "8080").strip()
        match = re.fullmatch(rb"127\.0\.0\.1:([0-9]{1,5})", address)
        if match is None or not 0 < int(match[1]) <= 65535:
            raise RuntimeError("frontend: missing valid loopback port")
        return Client(f"http://{address.decode()}", ORIGIN)

    def login(self, password: str) -> Client:
        client = self.client()
        ready = response_object(client.request("/api/v1/ready")[0], "readiness")
        require(ready.get("status") == "ok", "readiness: missing or incorrect status")
        client.login(OWNER, password)
        require_owner_session(client)
        return client

    def dumps(self) -> list[str]:
        listing = run(
            [
                "docker",
                "run",
                "--rm",
                "--network",
                "none",
                "--user",
                "0",
                "--entrypoint",
                "ls",
                "--mount",
                f"type=bind,src={self.root},dst=/bind,readonly",
                self.helper_image,
                "-A",
                "/bind/backup/pre-upgrade",
            ]
        )
        require(listing.returncode == 0, f"{self.project}: could not list pre-upgrade backups")
        return sorted(listing.stdout.decode().split())

    def close(self) -> None:
        self.compose("down", "--remove-orphans")
        self.owner("rm -rf /bind/data /bind/backup")
        self.assert_no_resources()

    def assert_no_resources(self) -> None:
        label = f"label=com.docker.compose.project={self.project}"
        for kind, options in (("container", ["--all"]), ("network", []), ("volume", [])):
            result = run(["docker", kind, "ls", "--quiet", "--filter", label, *options])
            if result.returncode or result.stdout:
                raise RuntimeError(f"{self.project}: could not confirm zero {kind} resources")


def require_owner_session(client: Client) -> None:
    session = response_object(client.request("/api/v1/auth/session")[0], "owner session")
    require(
        session.get("owner") is True and session.get("login_name") == OWNER,
        "owner session: incorrect owner",
    )
    require(session.get("canonical_origin") == ORIGIN, "owner session: incorrect canonical origin")


def require_no_secret(stack: Stack, values: tuple[str, ...], operation: str) -> None:
    logs = stack.compose("logs", "--no-color", *SERVICES)
    require(all(value.encode() not in logs for value in values), f"{operation}: secret in logs")


def exercise_credentials(stack: Stack, password: str) -> str:
    first = stack.login(password)
    other = stack.login(password)
    changed_password = secrets.token_hex(24)
    reset_password = secrets.token_hex(24)
    path = "/api/v1/auth/password"
    payload = json.dumps({"current_password": password, "new_password": changed_password})
    data, headers = first.request(path, "POST", payload.encode(), "application/json")
    old_cookie = first.cookie
    old_csrf = first.csrf
    first.accept_session(data, headers, "password change")
    require(
        first.cookie != old_cookie and first.csrf != old_csrf,
        "password change: session credentials did not rotate",
    )
    require_owner_session(first)
    other.request("/api/v1/auth/session", expected=401)

    query_canary = "auth-query-" + secrets.token_hex(12)
    first.request(path + "?check=" + query_canary, "POST", b"{}", "application/json", 400)
    first.json("/api/v1/auth/login", "POST", {"login_name": OWNER, "password": password}, 401)
    stack.login(changed_password)
    credential_values = (
        query_canary,
        password,
        changed_password,
        old_csrf,
        other.csrf,
        first.csrf,
        *(cookie.partition("=")[2] for cookie in (old_cookie, other.cookie, first.cookie)),
    )
    for service in ("frontend", "backend"):
        logs = stack.compose("logs", "--no-color", service)
        require(
            all(value.encode() not in logs for value in credential_values),
            f"{service}: sensitive value in credential logs",
        )
        require(
            logs.count(path.encode()) >= 2,
            f"{service}: credential access log evidence is incomplete",
        )

    stack.compose("stop", "frontend", "backend")
    result = stack.backend(
        "python",
        "-m",
        "florabase.auth.reset_password",
        OWNER,
        "--password-json-stdin",
        data=json.dumps(reset_password).encode(),
        check="offline password reset",
        secret=reset_password.encode(),
    )
    require(b"reset committed" in result, "offline password reset: missing commit confirmation")
    stack.deploy()
    restarted = stack.client()
    restarted.cookie = first.cookie
    restarted.request("/api/v1/auth/session", expected=401)
    restarted.json(
        "/api/v1/auth/login", "POST", {"login_name": OWNER, "password": changed_password}, 401
    )
    stack.login(reset_password)
    return reset_password


def require_response_header(
    path: str, headers: HTTPMessage, name: str, expected: str | None
) -> None:
    values = headers.get_all(name, [])
    expected_values = [] if expected is None else [expected]
    if values != expected_values:
        raise RuntimeError(f"GET {path}: expected {name} {expected_values!r}")


def require_bundled_headers(path: str, headers: HTTPMessage) -> None:
    security_headers = {
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": (
            "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; "
            "img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; "
            "manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; "
            "form-action 'self'; frame-ancestors 'none'"
        ),
    }
    for name, value in security_headers.items():
        require_response_header(path, headers, name, value)


def exercise_bundled_headers(client: Client) -> None:
    for path, status, cache in (
        ("/", 200, "no-cache"),
        ("/spa-fallback-probe", 200, "no-cache"),
        ("/index.html", 200, "no-cache"),
        ("/appearance.js", 200, "no-cache"),
        ("/runtime-config.js", 200, "no-store"),
        ("/release.json", 200, "no-store"),
        ("/sw.js", 200, "no-cache, no-store, must-revalidate"),
        ("/manifest.webmanifest", 200, "no-cache"),
        ("/offline.html", 200, "no-cache"),
        ("/offline.css", 200, "no-cache"),
        ("/offline.js", 200, "no-cache"),
        ("/icons/florabase-192.png", 200, "public, max-age=86400"),
        ("/favicon.ico", 200, "public, max-age=86400"),
        ("/icons/missing-eng02-icon.png", 404, None),
        ("/healthz", 200, None),
        ("/api/v1/ready", 200, None),
        ("/api/v1/media-assets", 401, None),
        ("/api/v1/missing-eng02-route", 404, None),
        ("/api/v1/auth/session", 401, None),
    ):
        _, headers = client.request(path, expected=status)
        require_bundled_headers(path, headers)
        if not path.startswith("/api/"):
            require_response_header(path, headers, "Cache-Control", cache)


def exercise_authenticated_thumbnail(client: Client, path: str) -> None:
    _, headers = client.request(path)
    require_bundled_headers(path, headers)
    require_response_header(
        path, headers, "Cache-Control", "private, max-age=86400, must-revalidate"
    )


def require_services(stack: Stack, images: dict[str, str]) -> None:
    config = response_object(
        stack.compose("config", "--format", "json", with_override=False), "Compose configuration"
    )
    services = config.get("services")
    if not isinstance(services, dict) or set(services) != set(SERVICES):
        raise RuntimeError("Compose configuration: expected db, backend, frontend")
    networks = config.get("networks")
    require(
        isinstance(networks, dict) and set(networks) == {"default"},
        "Compose configuration: expected default network only (no custom networks)",
    )
    for name in SERVICES:
        service = services[name]
        require(
            isinstance(service, dict)
            and service.get("image") == LATEST_IMAGES[name]
            and service.get("container_name") == CONTAINER_NAMES[name]
            and service.get("user") is None,
            f"Compose configuration: incorrect {name} image, container_name or user",
        )
    overridden = response_object(
        stack.compose("config", "--format", "json", with_override=True), "Override configuration"
    )
    overridden_services = overridden.get("services")
    require(isinstance(overridden_services, dict), "Override configuration: missing services")
    for name in SERVICES:
        service = overridden_services[name]
        require(
            isinstance(service, dict) and service.get("image") == images[name],
            f"Override configuration: incorrect {name} image",
        )


def require_private_exposure(stack: Stack) -> None:
    """Prove only frontend publishes a port (bound to 127.0.0.1) and db/backend publish none."""
    for service in SERVICES:
        cid = stack.compose("ps", "-q", service).decode().strip()
        require(bool(cid), f"{service}: missing running container ID")
        raw = run(["docker", "inspect", "--format", "{{json .NetworkSettings.Ports}}", cid])
        require(raw.returncode == 0, f"{service}: docker inspect failed")
        ports = response_object(raw.stdout, f"{service} ports")
        published = [
            binding
            for bindings in ports.values()
            if isinstance(bindings, list)
            for binding in bindings
            if isinstance(binding, dict)
        ]
        if service == "frontend":
            require(
                bool(published) and all(b.get("HostIp") == "127.0.0.1" for b in published),
                f"frontend: expected loopback-only port publication, got {published!r}",
            )
        else:
            require(not published, f"{service}: unexpectedly published ports {published!r}")


def require_revision(stack: Stack, revision: bytes, operation: str) -> None:
    require(stack.sql(REVISION_SQL) == revision, f"{operation}: unexpected database revision")


def require_media(stack: Stack, password: str, path: str, original: bytes, operation: str) -> None:
    require(
        stack.login(password).request(path)[0] == original, f"{operation}: original media differs"
    )


def build_upgrade_image(backend_image: str, head: str, tag: str, work: Path) -> None:
    """A test-only image two migrations ahead that declares this release head as its floor."""
    work.mkdir()
    (work / f"{SMOKE_REVISION_1}_smoke_upgrade_step1.py").write_text(
        SMOKE_MIGRATION_1.format(revision=SMOKE_REVISION_1, head=head)
    )
    (work / f"{SMOKE_REVISION}_smoke_upgrade.py").write_text(
        SMOKE_MIGRATION.format(revision=SMOKE_REVISION, parent=SMOKE_REVISION_1)
    )
    (work / "release-upgrade-from.json").write_text(
        json.dumps(
            {
                "version": "0.1.0-beta.19",
                "alembic_head": head,
                "oldest_supported": {"version": "0.1.0-beta.18", "alembic_head": head},
            }
        )
        + "\n"
    )
    (work / "Dockerfile").write_text(
        f"FROM {backend_image}\n"
        # The release pipeline runs under umask 077; the image user must still read all files.
        f"COPY --chmod=0644 {SMOKE_REVISION_1}_smoke_upgrade_step1.py /app/alembic/versions/\n"
        f"COPY --chmod=0644 {SMOKE_REVISION}_smoke_upgrade.py /app/alembic/versions/\n"
        "COPY --chmod=0644 release-upgrade-from.json /app/alembic/release-upgrade-from.json\n"
    )
    result = run(["docker", "build", "--quiet", "--pull=false", "--tag", tag, str(work)])
    require(result.returncode == 0, "smoke upgrade image build failed")


def refusals_before_any_data(probe: Stack) -> None:
    """Data-directory, placeholder-password and ownership guards on a folder with no real data."""
    # Auto-created missing data folder (short bind syntax) is refused by db entrypoint.
    saved_data = probe.data_dir
    probe.data_dir = probe.root / "absent-data"
    probe.refuse("db", "docs/installation.md", "auto-created missing data folder")
    probe.compose("down", "--remove-orphans")
    probe.owner("rm -rf /bind/absent-data")
    probe.data_dir = saved_data

    # Placeholder password 'change-me' is refused in both db and backend.
    saved_password = probe.db_password
    probe.db_password = "change-me"
    probe.refuse("db", "placeholder 'change-me'", "placeholder db password in db")
    probe.compose("down", "--remove-orphans")
    probe.backend(
        "python",
        "-m",
        "florabase.db.release_schema",
        "deploy",
        failure="placeholder 'change-me'",
        check="placeholder db password in backend",
    )
    probe.db_password = saved_password

    # Wrong ownership or mode on data/postgres refuses before PostgreSQL starts.
    probe.owner("chown 0:0 /bind/data/postgres")
    probe.refuse("db", "docs/installation.md", "wrong ownership on data/postgres")
    probe.owner("chown 70:70 /bind/data/postgres && chmod 0755 /bind/data/postgres")
    probe.refuse("db", "docs/installation.md", "wrong mode on data/postgres")
    probe.owner("chmod 0700 /bind/data/postgres")

    probe.owner("echo stray > /bind/data/stray")
    probe.refuse("db", "no installation marker", "non-empty folder without marker")
    probe.owner("rm /bind/data/stray")

    marker = (
        "FLORABASE_INSTALLATION_ID=ab12\\nFLORABASE_PG_MAJOR={major}\\nFLORABASE_PG_SYSTEM_ID=1\\n"
    )
    probe.owner(f"printf '{marker.format(major=19)}' > {MARKER}")
    probe.refuse("db", "database folder is missing or empty", "marker without database")
    probe.owner(f"printf '{marker.format(major=17)}' > {MARKER}")
    probe.refuse("db", "uses PostgreSQL 17", "marker with another PostgreSQL major")
    probe.owner(f"rm -f {MARKER}")

    # Wrong ownership on backup/pre-upgrade refuses in backend before schema initialization.
    probe.owner("chown 0:0 /bind/backup/pre-upgrade")
    probe.refuse("backend", "docs/operate/installation.md", "wrong ownership on backup/pre-upgrade")
    probe.owner("chown 10001:10001 /bind/backup/pre-upgrade && chmod 0700 /bind/backup/pre-upgrade")

    # Nesting and same-folder refusals via mountinfo + stat in backend deploy step.
    saved_backup = probe.backup_dir
    probe.backup_dir = probe.root
    probe.refuse(
        "backend", "the data folder is inside the backup folder", "data folder inside backup folder"
    )
    probe.compose("down", "--remove-orphans")
    probe.backup_dir = probe.data_dir
    probe.refuse(
        "backend", "the data and backup folders are the same", "same data and backup folder"
    )
    probe.compose("down", "--remove-orphans")
    probe.backup_dir = saved_backup

    # Non-empty media/ without a marker refuses before schema init.
    probe.owner("touch /bind/data/media/stray && chown 10001:10001 /bind/data/media/stray")
    probe.refuse("backend", "no installation marker", "non-empty media without marker")
    probe.compose("down", "--remove-orphans")
    probe.owner("rm -rf /bind/data/media/stray /bind/data/postgres/* /bind/data/state/*")


def verify_beta7_layout_upgrade(beta7: Stack, head: str, images: dict[str, str]) -> None:
    """Prove an existing beta.7 folder layout upgrades by replacing compose.yaml only."""
    password = secrets.token_hex(24)
    beta7.owner_login = OWNER
    beta7.owner_password = password
    # Beta.7 installations had no postgres/installation.pending, cluster at postgres/18/docker,
    # state/installation.env, media/ (10001:10001 0700), backup/pre-upgrade/ (10001:10001 0700),
    # and postgresql.conf initialized under UTC. Exercise fresh init, upload media, strip any
    # transient file, force postgresql.conf timezone = 'UTC' like beta.7, then redeploy as beta.8.
    beta7.deploy()
    original = png(11, 22, 33)
    asset = beta7.login(password).upload(original, "beta7-upgrade")
    path = str(asset["content_url"])
    beta7.owner_login = None
    beta7.owner_password = None
    beta7.compose("down", "--remove-orphans")
    beta7.owner(
        "chmod 0701 /bind/data /bind/backup && "
        "rm -f /bind/data/postgres/installation.pending /bind/data/state/installation.pending && "
        "sed -i \"s/^timezone = .*/timezone = 'UTC'/\" /bind/data/postgres/19/docker/postgresql.conf"
    )
    # Redeploying the minimal compose.yaml on the unchanged beta.7 folders succeeds with 0 dumps.
    require_services(beta7, images)
    beta7.deploy()
    require_revision(beta7, head.encode(), "beta.7 upgrade")
    require(beta7.dumps() == [], "beta.7 upgrade at same head wrote an unexpected backup")
    require_media(beta7, password, path, original, "beta.7 upgrade")


def verify_beta18_multi_release_upgrade(
    root: Path,
    compose: Path,
    prefix: str,
    images: dict[str, str],
    head: str,
    cleanup: ExitStack,
) -> None:
    """Upgrade a published v0.1.0-beta.18 installation directly to the candidate (skipping beta.19)."""
    platform_result = run(["docker", "version", "--format", "{{.Server.Os}}/{{.Server.Arch}}"])
    require(platform_result.returncode == 0, "could not query native Docker platform")
    platform = platform_result.stdout.decode().strip()
    if platform != "linux/amd64":
        print(
            f"Skipping published v0.1.0-beta.18 -> candidate upgrade smoke on {platform}: "
            "published v0.1.0-beta.18 images exist for linux/amd64 only.",
            flush=True,
        )
        return
    for name, ref in BETA18_IMAGES.items():
        pulled = run(["docker", "pull", "--quiet", ref])
        require(
            pulled.returncode == 0,
            f"failed to pull published v0.1.0-beta.18 {name} image {ref}",
        )
    beta18 = Stack(root / "beta18", compose, prefix, BETA18_IMAGES)
    beta18.setup_folders()
    beta18.assert_no_resources()
    cleanup.callback(beta18.close)
    print(f"Disposable project {beta18.project}, folders under {beta18.root}", flush=True)
    password = secrets.token_hex(24)
    beta18.owner_login = OWNER
    beta18.owner_password = password
    beta18.deploy()
    require_revision(beta18, BETA18_REVISION.encode(), "published beta.18 init")
    original = png(31, 41, 59)
    asset = beta18.login(password).upload(original, "beta18-multi-upgrade")
    path = str(asset["content_url"])
    beta18.owner_login = None
    beta18.owner_password = None
    beta18.compose("stop")
    beta18.images = dict(images)
    beta18.deploy()
    require_revision(beta18, head.encode(), "published beta.18 -> candidate upgrade")
    if head != BETA18_REVISION:
        dumps = beta18.dumps()
        require(
            len(dumps) == 1 and dumps[0].startswith(f"florabase-{BETA18_REVISION}-to-{head}-"),
            f"published beta.18 -> candidate upgrade: unexpected dumps {dumps!r}",
        )
    require_media(beta18, password, path, original, "published beta.18 -> candidate upgrade")


def smoke(
    source: Stack,
    restore: Stack,
    beta7: Stack,
    images: dict[str, str],
    head: str,
    upgrade_tag: str,
) -> None:
    require_services(source, images)
    refusals_before_any_data(restore)

    # A failed first deployment is retried without emptying the folder.
    password = secrets.token_hex(24)
    source.owner_login = OWNER
    source.refuse("backend", "or neither", "owner login without password")
    weak = "w" + secrets.token_hex(4)
    source.owner_password = weak
    source.refuse("backend", "first owner refused", "owner password below policy")
    require_no_secret(source, (weak,), "refused owner password")
    source.owner_password = password
    source.deploy()
    require_revision(source, head.encode(), "first installation")
    require_no_secret(source, (password,), "first installation")
    for service, uid in SERVICE_UIDS.items():
        require(
            source.compose("exec", "-T", service, "id", "-u").strip() == uid,
            f"{service}: unexpected runtime UID",
        )
    require_private_exposure(source)
    # TZ=Europe/Rome is set on every service, yet DB and backend sessions stay pinned to UTC.
    require(source.sql("SHOW TimeZone") == b"UTC", "PostgreSQL session TimeZone is not UTC")
    backend_tz = source.backend(
        "python",
        "-c",
        "from sqlalchemy import text; from florabase.db.session import get_engine; "
        "print(get_engine().connect().execute(text('SHOW TimeZone')).scalar())",
        check="backend session timezone",
    ).strip()
    require(backend_tz == b"UTC", f"backend SQLAlchemy session TimeZone is not UTC: {backend_tz!r}")
    exercise_bundled_headers(source.client())
    source.login(password)

    # Redeploying / recreating backend at head changes nothing and never creates a second owner.
    source.compose("up", "-d", "--force-recreate", "--wait", "--wait-timeout", "180", "backend")
    logs = source.compose("logs", "--no-color", "backend")
    require(b"users already exist" in logs, "redeploy: owner variables were not ignored")
    require(source.dumps() == [], "redeploy at head wrote a backup")
    source.owner_login = None
    source.owner_password = None

    password = exercise_credentials(source, password)
    original = png(19, 37, 59)
    client = source.login(password)
    asset = client.upload(original, "portable-smoke")
    thumbnail = asset.get("thumbnail_url")
    path = asset.get("content_url")
    if not isinstance(thumbnail, str) or not re.fullmatch(
        r"/api/v1/media-assets/[0-9a-f-]{36}/thumbnail", thumbnail
    ):
        raise RuntimeError("media upload: missing or invalid thumbnail URL")
    if not isinstance(path, str) or not re.fullmatch(
        r"/api/v1/attachments/[0-9a-f-]{36}/content", path
    ):
        raise RuntimeError("media upload: missing or invalid content URL")
    exercise_authenticated_thumbnail(client, thumbnail)
    source.compose("restart")
    source.deploy()
    require_media(source, password, path, original, "service restart")

    # The cluster found must be the one the marker recorded.
    source.compose("stop")
    source.owner(f"cp {MARKER} /bind/marker && sed -i 's/_SYSTEM_ID=.*/_SYSTEM_ID=1/' {MARKER}")
    source.refuse("db", "another PostgreSQL cluster", "marker of another cluster")
    source.owner(f"mv /bind/marker {MARKER}")

    # The server guard never migrates; deploy refuses an unknown revision.
    source.deploy()
    source.compose("stop", "frontend", "backend")
    source.sql("UPDATE alembic_version SET version_num = 'foreign_revision'")
    source.backend(
        "python",
        "-m",
        "florabase.db.release_schema",
        "serve",
        failure="differs from image head",
        check="backend exact-head serve guard",
    )
    source.refuse("backend", "is not known to this image", "unknown database revision")
    source.compose("start", "db")
    source.sql(f"UPDATE alembic_version SET version_num = '{head}'")
    source.deploy()

    verified = b"Verified 1 stored attachment file(s) against database metadata"
    require(
        source.backend(*ARTIFACTS, "verify").strip() == verified,
        "media backup: expected one verified attachment",
    )
    media = source.backend(*ARTIFACTS, "archive")
    require(bool(media), "media backup: missing attachment archive")

    # Upgrades to an image two migrations ahead; fail the second migration once to prove rollback.
    original_backend = source.images["backend"]
    source.images["backend"] = upgrade_tag
    saved_backup = source.backup_dir
    # Backup inside data folder is refused by backend via mountinfo before any dump or migration.
    source.backup_dir = source.data_dir / "backup"
    source.owner(
        "mkdir -p /bind/data/backup/pre-upgrade && chown 10001:10001 /bind/data/backup/pre-upgrade"
    )
    source.refuse(
        "backend", "the backup folder is inside the data folder", "backup folder inside data folder"
    )
    source.owner("rm -rf /bind/data/backup")
    # Auto-created missing backup folder (short bind syntax) is refused before migration.
    source.backup_dir = source.root / "absent-backup"
    source.refuse("backend", "docs/operate/installation.md", "auto-created missing backup folder")
    source.compose("down", "--remove-orphans")
    source.owner("rm -rf /bind/absent-backup")
    source.backup_dir = saved_backup
    source.compose("up", "-d", "--wait", "db")
    require_revision(source, head.encode(), "refused upgrade")
    source.sql("CREATE TABLE smoke_upgrade (sentinel int)")
    source.refuse("backend", "SQLSTATE 42P07", "failed 2-step upgrade")
    failed = source.dumps()
    require(
        len(failed) == 1 and failed[0].startswith(f"florabase-{head}-to-{SMOKE_REVISION}-"),
        "failed: no dump",
    )
    # A subsequent restart while upgrade-failed.env exists refuses cleanly with ZERO new dumps.
    source.refuse("backend", "remove state/upgrade-failed.env", "failed upgrade latch on restart")
    require(source.dumps() == failed, "failed upgrade restart wrote duplicate pre-upgrade dumps")
    source.compose("start", "db")
    require_revision(source, head.encode(), "failed 2-step upgrade rollback")
    require(
        source.sql("SELECT to_regclass('public.smoke_upgrade_step1')") == b"",
        "failed 2-step upgrade did not roll back migration 1",
    )
    source.backend(
        "python",
        "-m",
        "florabase.db.release_schema",
        "serve",
        failure="differs from image head",
        check="backend after failed upgrade",
    )
    source.sql("DROP TABLE smoke_upgrade")
    source.owner(f"rm -f {UPGRADE_FAILED}")
    source.deploy()
    require_revision(source, SMOKE_REVISION.encode(), "2-step upgrade")
    require(
        source.sql("SELECT to_regclass('public.smoke_upgrade_step1')") == b"smoke_upgrade_step1",
        "2-step upgrade did not apply migration 1",
    )
    require(len(source.dumps()) == 2, "upgrade: expected a second verified dump")
    require_media(source, password, path, original, "upgrade")

    # An older image refuses the newer database, and nothing starts.
    source.images["backend"] = original_backend
    source.refuse("backend", "is not known to this image", "newer database revision")

    # Beta.7 layout -> minimal compose.yaml upgrade proof.
    verify_beta7_layout_upgrade(beta7, head, images)

    # Isolated restore of the failed attempt's dump and the media archive into a distinct project.
    restore.deploy()
    restore.compose("stop", "frontend", "backend")
    dump = run(
        [
            "docker",
            "run",
            "--rm",
            "--network",
            "none",
            "--user",
            "0",
            "--entrypoint",
            "cat",
            "--mount",
            f"type=bind,src={source.root},dst=/bind,readonly",
            source.helper_image,
            f"/bind/backup/pre-upgrade/{failed[0]}",
        ]
    ).stdout
    require(dump.startswith(b"PGDMP"), "pre-upgrade backup: missing PostgreSQL custom-format dump")
    restore.compose(
        "exec",
        "-T",
        "db",
        "sh",
        "-ec",
        'export PGPASSWORD="$FLORABASE_DB_PASSWORD"; '
        'psql -XAq -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" '
        '-c "DROP SCHEMA public CASCADE" -c "CREATE SCHEMA public"; '
        "exec pg_restore --single-transaction --exit-on-error --no-owner --no-privileges "
        '-U "$POSTGRES_USER" -d "$POSTGRES_DB"',
        data=dump,
        check="database restore",
    )
    restored = restore.backend(*ARTIFACTS, "restore", data=media, check="media restore")
    require(
        restored.strip() == b"Restored 1 attachment file(s)",
        "media restore: expected one restored attachment",
    )
    require(
        restore.backend(*ARTIFACTS, "verify").strip() == verified,
        "media restore: expected one verified attachment",
    )
    restore.deploy()
    require_revision(restore, head.encode(), "isolated restore")
    require_media(restore, password, path, original, "isolated restore")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("compose", type=Path)
    parser.add_argument("backend_image")
    parser.add_argument("--frontend-image", required=True)
    parser.add_argument("--postgres-image", required=True)
    parser.add_argument("--alembic-head", required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9_]+", args.alembic_head):
        parser.error("invalid Alembic head")
    images = {
        "db": args.postgres_image,
        "backend": args.backend_image,
        "frontend": args.frontend_image,
    }
    if any(not reference or reference.startswith("-") for reference in images.values()):
        parser.error("invalid expected image reference")
    compose = args.compose.resolve()
    text = compose.read_text()
    for image in LATEST_IMAGES.values():
        require(text.count(image) == 1, f"compose.yaml: expected one {image} reference")
    prefix = "florabase-portable-" + secrets.token_hex(6)
    root = Path(tempfile.mkdtemp(prefix=prefix + "-"))
    upgrade_tag = f"{prefix}-upgrade:smoke"
    signal.signal(signal.SIGTERM, Disposable.interrupt)
    signal.signal(signal.SIGINT, Disposable.interrupt)
    with ExitStack() as cleanup:
        cleanup.callback(shutil.rmtree, root)
        cleanup.callback(run, ["docker", "image", "rm", "--force", upgrade_tag])
        build_upgrade_image(args.backend_image, args.alembic_head, upgrade_tag, root / "image")
        stacks = []
        for name in ("source", "restore", "beta7"):
            stack = Stack(root / name, compose, prefix, images)
            stack.setup_folders()
            stack.assert_no_resources()
            cleanup.callback(stack.close)
            print(f"Disposable project {stack.project}, folders under {stack.root}", flush=True)
            stacks.append(stack)
        smoke(stacks[0], stacks[1], stacks[2], images, args.alembic_head, upgrade_tag)
        verify_beta18_multi_release_upgrade(
            root, compose, prefix, images, args.alembic_head, cleanup
        )
    print(
        "compose.yaml smoke passed (deployable :latest 3-service install, auto-created folder "
        "refusal, placeholder password refusal, ownership guards, mountinfo nesting, retry, UTC, "
        "owner, redeploy, 2-step backup/upgrade, failed-upgrade latch and rollback, newer refusal, "
        "beta.7 upgrade, published beta.18 -> candidate upgrade, isolated restore)"
    )


if __name__ == "__main__":
    main()
