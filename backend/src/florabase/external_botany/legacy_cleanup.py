"""Safe, bounded cleanup of the retired MAPS-DISTRIBUTION-001 raster tile cache directory.

Never uses recursive deletion, never follows symlinks, never touches ``objects/`` or any sibling
path, and removes ``occurrence-cache-v1`` only if it is completely empty after unlinking known
legacy cache entries.
"""

from __future__ import annotations

import contextlib
import logging
import os
import re
from pathlib import Path

logger = logging.getLogger(__name__)

LEGACY_TILE_CACHE_DIR = "occurrence-cache-v1"
MAX_CLEANUP_ENTRIES = 10_000

_LEGACY_TILE_FILE = re.compile(r"[a-f0-9]{64}\.[a-f0-9]{32}\.\d+\.\d+\.\d+\.tile\Z")
_LEGACY_TEMP_PREFIX = ".writing-"
_LEGACY_LOCK_NAME = ".lock"


def _is_known_legacy_filename(name: str) -> bool:
    return (
        name == _LEGACY_LOCK_NAME
        or name.startswith(_LEGACY_TEMP_PREFIX)
        or bool(_LEGACY_TILE_FILE.fullmatch(name))
    )


def cleanup_legacy_tile_cache(storage_root: Path) -> int:
    """Remove known legacy PNG tile cache files under ``storage_root / occurrence-cache-v1``.

    Returns the number of unlinked files. Logs warnings and aborts without deleting if symlinks
    or unexpected entries are encountered.
    """
    if storage_root.is_symlink():
        logger.warning("Skipping legacy tile cache cleanup: storage root is a symlink")
        return 0
    cache_dir = storage_root / LEGACY_TILE_CACHE_DIR
    try:
        if cache_dir.is_symlink():
            logger.warning("Skipping legacy tile cache cleanup: %s is a symlink", cache_dir)
            return 0
        if not cache_dir.exists():
            return 0
        if not cache_dir.is_dir():
            logger.warning("Skipping legacy tile cache cleanup: %s is not a directory", cache_dir)
            return 0
    except OSError as error:
        logger.warning("Skipping legacy tile cache cleanup due to stat error: %s", error)
        return 0

    removed = 0
    unexpected = 0
    scanned = 0
    try:
        with os.scandir(cache_dir) as entries:
            for entry in entries:
                scanned += 1
                if scanned > MAX_CLEANUP_ENTRIES:
                    logger.warning(
                        "Stopped legacy tile cache cleanup after %d entries", MAX_CLEANUP_ENTRIES
                    )
                    break
                if entry.is_symlink() or not entry.is_file(follow_symlinks=False):
                    unexpected += 1
                    continue
                if not _is_known_legacy_filename(entry.name):
                    unexpected += 1
                    continue
                try:
                    os.unlink(entry.path)
                    removed += 1
                except FileNotFoundError:
                    continue
                except OSError as error:
                    logger.warning(
                        "Could not unlink legacy tile cache file %s: %s", entry.name, error
                    )
    except OSError as error:
        logger.warning("Could not scan legacy tile cache directory %s: %s", cache_dir, error)
        return removed

    if unexpected:
        logger.warning(
            "Left %s in place because %d unrecognized entry(ies) remain",
            cache_dir,
            unexpected,
        )
        return removed

    # Still non-empty (entry cap or concurrent activity): leave it for the next start.
    with contextlib.suppress(OSError):
        cache_dir.rmdir()
    return removed
