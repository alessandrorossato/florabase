"""A burst of requests must wait for a connection without locking the worker threads up."""

import asyncio
from collections.abc import Iterator
from pathlib import Path
from typing import Annotated
from unittest.mock import patch

import httpx
import pytest
from fastapi import Depends, FastAPI
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session
from sqlalchemy.pool import QueuePool

from florabase.db.session import (
    POOL_MAX_OVERFLOW,
    POOL_SIZE,
    get_database_session,
)

# More than the 40 worker threads plus the 15 pooled connections, so both run out.
BURST = 120
POOL_TIMEOUT_SECONDS = 2


@pytest.fixture
def pooled_engine(tmp_path: Path) -> Iterator[Engine]:
    engine = create_engine(
        f"sqlite:///{tmp_path / 'burst.sqlite'}",
        poolclass=QueuePool,
        pool_size=POOL_SIZE,
        max_overflow=POOL_MAX_OVERFLOW,
        pool_timeout=POOL_TIMEOUT_SECONDS,
        connect_args={"check_same_thread": False},
    )
    try:
        yield engine
    finally:
        engine.dispose()


def _burst_app() -> FastAPI:
    app = FastAPI()

    def actor(database: Annotated[Session, Depends(get_database_session, scope="function")]) -> int:
        one: int = database.execute(text("SELECT 1")).scalar_one()
        return one

    @app.get("/list")
    def read_list(
        user: Annotated[int, Depends(actor)],
        database: Annotated[Session, Depends(get_database_session, scope="function")],
    ) -> int:
        one: int = database.execute(text("SELECT 1")).scalar_one()
        return user + one

    @app.get("/second-connection")
    def second_connection(
        _user: Annotated[int, Depends(actor)],
        database: Annotated[Session, Depends(get_database_session, scope="function")],
    ) -> int:
        with Session(database.get_bind()) as side:
            one: int = side.execute(text("SELECT 1")).scalar_one()
        return one

    @app.get("/fail")
    def fail(_user: Annotated[int, Depends(actor)]) -> int:
        raise RuntimeError("endpoint failed")

    return app


def _burst(app: FastAPI, path: str) -> list[int]:
    async def exercise() -> list[int]:
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            responses = await asyncio.gather(*(client.get(path) for _ in range(BURST)))
        return [response.status_code for response in responses]

    return asyncio.run(exercise())


def test_burst_of_requests_never_exhausts_the_pool(pooled_engine: Engine) -> None:
    with patch("florabase.db.session.get_engine", return_value=pooled_engine):
        assert set(_burst(_burst_app(), "/list")) == {200}
    pool = pooled_engine.pool
    assert isinstance(pool, QueuePool)
    assert pool.checkedout() == 0


def test_failed_requests_give_their_turn_back(pooled_engine: Engine) -> None:
    app = _burst_app()
    with patch("florabase.db.session.get_engine", return_value=pooled_engine):
        assert set(_burst(app, "/fail")) == {500}
        assert set(_burst(app, "/list")) == {200}


def test_requests_needing_a_second_connection_progress_beside_background_work(
    pooled_engine: Engine,
) -> None:
    """Two exports, the enrichment worker and a taxonomy refresh hold a connection throughout."""
    background = [pooled_engine.connect() for _ in range(4)]
    try:
        with patch("florabase.db.session.get_engine", return_value=pooled_engine):
            assert set(_burst(_burst_app(), "/second-connection")) == {200}
    finally:
        for connection in background:
            connection.close()
