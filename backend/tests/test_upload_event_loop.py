"""A slow upload must not block the event loop: /health still answers while an image validates."""

import asyncio
import io
import time
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock

import httpx
import pytest

from florabase.attachments.api import get_attachment_storage
from florabase.attachments.storage import AttachmentStorage
from florabase.auth.dependencies import require_csrf
from florabase.db.session import get_database_session
from florabase.main import app

SLOW_VALIDATION_SECONDS = 1.0


def test_health_answers_while_upload_validates(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    def slow_validate(_self: AttachmentStorage, _stream: Any, claimed: str) -> str:
        time.sleep(SLOW_VALIDATION_SECONDS)  # stands in for Pillow verify/load of a large photo
        return claimed

    def stamp(row: Any) -> None:
        row.created_at = datetime.now(UTC)

    def database() -> Iterator[MagicMock]:
        session = MagicMock()
        session.add.side_effect = stamp
        yield session

    monkeypatch.setattr(AttachmentStorage, "_validate_image", slow_validate)
    app.dependency_overrides[require_csrf] = lambda: MagicMock(owner=True)
    app.dependency_overrides[get_database_session] = database
    app.dependency_overrides[get_attachment_storage] = lambda: AttachmentStorage(tmp_path)

    async def exercise() -> tuple[int, int, float, float]:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            started = time.monotonic()

            async def upload() -> tuple[int, float]:
                response = await client.post(
                    "/api/v1/attachments",
                    files={"file": ("leaf.png", io.BytesIO(b"\x89PNG\r\n\x1a\n"), "image/png")},
                )
                return response.status_code, time.monotonic() - started

            async def health() -> tuple[int, float]:
                await asyncio.sleep(0.2)  # let the upload reach validation first
                response = await client.get("/api/v1/health")
                return response.status_code, time.monotonic() - started

            (upload_status, upload_done), (health_status, health_done) = await asyncio.gather(
                upload(), health()
            )
            return upload_status, health_status, upload_done, health_done

    try:
        upload_status, health_status, upload_done, health_done = asyncio.run(exercise())
    finally:
        for dependency in (require_csrf, get_database_session, get_attachment_storage):
            app.dependency_overrides.pop(dependency, None)

    assert upload_status == 201
    assert health_status == 200
    assert health_done < SLOW_VALIDATION_SECONDS / 2
    assert upload_done >= SLOW_VALIDATION_SECONDS
