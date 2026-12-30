#!/usr/bin/env python3
"""DEMO-002 photo pack: downloads the credited showcase photos from Wikimedia Commons.

One photo at a time, resuming where it stopped. Wikimedia limits automated downloads, so a run can
take a while: the declared waiting time is always respected. Standard library only.
"""

from __future__ import annotations

import argparse
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path

import showcase_plan as plan

# Wikimedia's policy asks automated clients for a name and a public contact.
USER_AGENT = "FlorabaseShowcase/1.0 (+https://florabase.eu)"
PAUSE_SECONDS = 2
DEFAULT_WAIT_SECONDS = 30
LONGEST_WAIT_SECONDS = 600
ATTEMPTS = 8
MAX_BYTES = 10 * 1024 * 1024  # The whole pack of 131 photos is about 50 MB.
JPEG_START, JPEG_END = b"\xff\xd8\xff", b"\xff\xd9"


def download(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=60) as response:
        body: bytes = response.read(MAX_BYTES + 1)
    if len(body) > MAX_BYTES:
        raise ValueError(f"the answer is larger than {MAX_BYTES // 1024 // 1024} MiB")
    return body


def fetch(
    url: str,
    *,
    get: Callable[[str], bytes] = download,
    sleep: Callable[[float], None] = time.sleep,
) -> bytes:
    """The photo's bytes, waiting as long as the server asks when it limits requests."""
    for attempt in range(ATTEMPTS):
        try:
            body = get(url)
        except urllib.error.HTTPError as error:
            if error.code not in {429, 503} or attempt == ATTEMPTS - 1:
                raise
            asked = error.headers.get("Retry-After", "")
            wait = int(asked) if asked.isdigit() else DEFAULT_WAIT_SECONDS
            # Repeated refusals back off further than the server asks.
            sleep(min(max(wait, DEFAULT_WAIT_SECONDS) * (attempt + 1), LONGEST_WAIT_SECONDS))
            continue
        if not body.startswith(JPEG_START) or JPEG_END not in body[-64:]:
            raise ValueError("the answer is not a complete JPEG")
        return body
    raise AssertionError("unreachable")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("directory", type=Path, help="pack directory, outside the repository")
    args = parser.parse_args()
    photos = plan.load_photos()
    args.directory.mkdir(parents=True, exist_ok=True)
    failed = 0
    for number, photo in enumerate(photos, start=1):
        target = args.directory / f"{photo['id']}.jpg"
        if target.is_file():
            continue
        try:
            body = fetch(photo["image_url"])
        except (OSError, ValueError) as error:
            failed += 1
            print(f"{number}/{len(photos)} {photo['id']}: {error}", file=sys.stderr, flush=True)
            continue
        partial = target.with_suffix(".part")
        partial.write_bytes(body)
        partial.replace(target)
        print(f"{number}/{len(photos)} {photo['id']}: {len(body) // 1024} KiB", flush=True)
        time.sleep(PAUSE_SECONDS)
    (args.directory / "CREDITS.md").write_text(
        plan.credits_page(photos, plan.load_articles()), encoding="utf-8"
    )
    if failed:
        print(f"{failed} photos missing; run the same command again", file=sys.stderr)
    else:
        print(f"Photo pack complete: {len(photos)} photos in {args.directory}")
    return bool(failed)


if __name__ == "__main__":
    raise SystemExit(main())
