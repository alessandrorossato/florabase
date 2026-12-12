"""Supervised low-priority worker that provisions one pinned reference index atomically."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import signal
import sys
from contextlib import suppress
from dataclasses import dataclass
from pathlib import Path
from types import FrameType
from typing import Literal

from florabase.core.reference_index import DEFAULT_DOWNLOAD_MAX_SECONDS
from florabase.native_range_enrichment import snapshot as wcvp_snapshot
from florabase.native_range_enrichment.source import read_legacy_v1_metadata
from florabase.reference_setup.lock import (
    STAGING_PREFIX,
    DiskUsageFn,
    check_free_space,
    cleanup_stale_staging,
    reference_setup_lock,
    sync_directory,
    sync_file,
)
from florabase.reference_setup.state import (
    WCVP_V16_DIRNAME,
    WCVP_V16_FILENAME,
    WFO_FILENAME,
    ReferenceIndexKey,
    ReferenceSetupFailureReason,
    classify_failure,
    is_index_ready,
    managed_wcvp_v16_path,
    managed_wfo_path,
    required_free_bytes,
)
from florabase.taxonomy import snapshot as wfo_snapshot


@dataclass(frozen=True)
class ProvisionOutcome:
    status: Literal["ready", "failed"]
    reason: ReferenceSetupFailureReason | None = None


def worker_staging_dir(state_dir: Path, key: ReferenceIndexKey) -> Path:
    """Fixed per-index staging dir, known before start so the runner can point TMPDIR at it."""
    return state_dir / f"{STAGING_PREFIX}{key}"


def _write_seal_file(index_path: Path) -> Path:
    with index_path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    seal_path = index_path.with_suffix(".sha256")
    with seal_path.open("w", encoding="ascii") as handle:
        handle.write(digest + "\n")
        handle.flush()
        os.fsync(handle.fileno())
    seal_path.chmod(0o600)
    return seal_path


def _provision_wfo_staged(state_dir: Path, staging_dir: Path, max_seconds: float) -> None:
    staged_index = staging_dir / WFO_FILENAME
    wfo_snapshot.download(staged_index, staging_dir=staging_dir, max_seconds=max_seconds)
    staged_seal = staged_index.with_suffix(".sha256")
    if not is_index_ready("wfo", staged_index, require_seal=True):
        raise ValueError("Built WFO index failed verification")
    sync_file(staged_seal)
    sync_file(staged_index)
    final_index = managed_wfo_path(state_dir)
    final_seal = final_index.with_suffix(".sha256")
    os.replace(staged_seal, final_seal)
    os.replace(staged_index, final_index)
    sync_directory(state_dir)


def _provision_wcvp_v16_staged(state_dir: Path, staging_dir: Path, max_seconds: float) -> None:
    # Preserve retrieved_at when upgrading a legacy v1 index of the exact same release so
    # existing confirmed WcvpLink rows remain valid without re-confirming.
    legacy_metadata = read_legacy_v1_metadata(managed_wcvp_v16_path(state_dir), "16")
    staged_bundle = staging_dir / WCVP_V16_DIRNAME
    staged_bundle.mkdir(mode=0o700)
    staged_index = staged_bundle / WCVP_V16_FILENAME
    wcvp_snapshot.download(
        staged_index,
        "16",
        staging_dir=staging_dir,
        max_seconds=max_seconds,
        retrieved_at=legacy_metadata.retrieved_at if legacy_metadata is not None else None,
    )
    # publish_index leaves a per-destination .lock file; drop it before publishing the bundle.
    (staged_bundle / f"{WCVP_V16_FILENAME}.lock").unlink(missing_ok=True)
    _write_seal_file(staged_index)
    sync_file(staged_index)
    sync_directory(staged_bundle)
    if not is_index_ready("wcvp_v16", staged_index, require_seal=True):
        raise ValueError("Built WCVP v16 index failed verification")
    final_bundle = state_dir / WCVP_V16_DIRNAME
    if final_bundle.is_symlink():
        final_bundle.unlink()
    elif final_bundle.exists():
        # Caller already verified no valid sealed index exists here; move invalid residue into
        # staging so it is deleted automatically after atomic rename of the verified bundle.
        final_bundle.rename(staging_dir / "replaced-invalid")
    staged_bundle.rename(final_bundle)
    sync_directory(state_dir)


def provision_index(
    key: ReferenceIndexKey,
    state_dir: Path,
    *,
    max_seconds: float = DEFAULT_DOWNLOAD_MAX_SECONDS,
    disk_usage: DiskUsageFn = shutil.disk_usage,
    required_bytes: int | None = None,
) -> ProvisionOutcome:
    """Download, verify, build, seal, and atomically publish one managed reference index."""
    final_path = managed_wfo_path(state_dir) if key == "wfo" else managed_wcvp_v16_path(state_dir)
    needed = required_free_bytes(key) if required_bytes is None else required_bytes
    try:
        with reference_setup_lock(state_dir):
            cleanup_stale_staging(state_dir)
            if is_index_ready(key, final_path, require_seal=True):
                return ProvisionOutcome(status="ready")
            check_free_space(state_dir, needed, disk_usage=disk_usage)
            # cleanup_stale_staging (under the lock) already removed any leftover of this dir.
            staging_dir = worker_staging_dir(state_dir, key)
            staging_dir.mkdir(mode=0o700)
            try:
                if key == "wfo":
                    _provision_wfo_staged(state_dir, staging_dir, max_seconds)
                else:
                    _provision_wcvp_v16_staged(state_dir, staging_dir, max_seconds)
            finally:
                shutil.rmtree(staging_dir, ignore_errors=True)
            if not is_index_ready(key, final_path, require_seal=True):
                return ProvisionOutcome(status="failed", reason="build")
            return ProvisionOutcome(status="ready")
    except SystemExit:
        raise
    except BaseException as error:
        return ProvisionOutcome(status="failed", reason=classify_failure(error))


def _lower_priority() -> None:
    with suppress(OSError):
        os.nice(10)


def _handle_sigterm(_signum: int, _frame: FrameType | None) -> None:
    raise SystemExit(143)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", choices=("wfo", "wcvp_v16"), required=True)
    parser.add_argument("--state-dir", type=Path, required=True)
    parser.add_argument(
        "--max-seconds",
        type=float,
        default=DEFAULT_DOWNLOAD_MAX_SECONDS,
    )
    args = parser.parse_args(argv)
    signal.signal(signal.SIGTERM, _handle_sigterm)
    _lower_priority()
    outcome = provision_index(args.index, args.state_dir, max_seconds=args.max_seconds)
    payload: dict[str, str] = {"status": outcome.status}
    if outcome.reason is not None:
        payload["reason"] = outcome.reason
    sys.stdout.write(json.dumps(payload) + "\n")
    sys.stdout.flush()
    return 0 if outcome.status == "ready" else 1


if __name__ == "__main__":
    raise SystemExit(main())
